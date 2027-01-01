import { crc32, deflateSync, inflateSync } from 'node:zlib';

// Chromium screenshots use non-interlaced 8-bit RGB or RGBA. Reject other
// encodings and limit inflation to exactly one screen of scanlines.
const signature = Buffer.from('89504e470d0a1a0a', 'hex');

function paeth(a,b,c) {
  const p = a+b-c;
  const x = Math.abs(p-a), y = Math.abs(p-b), z = Math.abs(p-c);
  return x <= y && x <= z ? a : y <= z ? b : c;
}

export function decode(bytes) {
  const fail = () => { throw Error('Invalid or unsupported screenshot PNG'); };
  if (!bytes.subarray(0,8).equals(signature)) fail();
  let header, complete = false;
  const chunks = [];
  for (let i = 8; i+12 <= bytes.length; ) {
    const length = bytes.readUInt32BE(i);
    const name = bytes.toString('latin1',i+4,i+8);
    const end = i+8+length;
    if (end+4 > bytes.length || crc32(bytes.subarray(i+4,end)) !== bytes.readUInt32BE(end)) fail();
    const data = bytes.subarray(i+8,end);
    if (name === 'IHDR' && i === 8 && length === 13) header = data;
    if (name === 'IDAT') chunks.push(data);
    if (name === 'IEND') { complete = true; break; }
    i = end+4;
  }
  if (!complete || !header || !chunks.length) fail();
  const width = header.readUInt32BE(), height = header.readUInt32BE(4);
  const channels = header[9] === 2 ? 3 : header[9] === 6 ? 4 : 0;
  if (!width || !height || width > 4096 || height > 4096 || !channels ||
      header[8] !== 8 || header[10] || header[11] || header[12]) fail();
  const stride = 1+width*channels;
  const rows = inflateSync(Buffer.concat(chunks),{ maxOutputLength: stride*height });
  if (rows.length !== stride*height) fail();
  for (let row = 0; row < rows.length; row += stride) {
    const filter = rows[row];
    if (filter > 4) fail();
    if (!filter) continue;
    for (let p = row+1; p < row+stride; p++) {
      const a = p > row+channels ? rows[p-channels] : 0;
      const b = row ? rows[p-stride] : 0;
      const c = row && p > row+channels ? rows[p-stride-channels] : 0;
      rows[p] += filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a+b) >> 1 : paeth(a,b,c);
    }
  }
  return {width,height,channels,rows};
}

export function chunk(type,data) {
  const buffer = Buffer.alloc(12+data.length);
  buffer.writeUInt32BE(data.length);
  buffer.write(type,4);
  data.copy(buffer,8);
  buffer.writeUInt32BE(crc32(buffer.subarray(4,-4)),buffer.length-4);
  return buffer;
}

export function compareImages(before,after,tolerance=0) {
  const a = decode(before), b = decode(after);
  const { width:w, height:h } = a;
  if (w !== b.width || h !== b.height) throw Error('Screenshot dimensions changed');
  if (!Number.isInteger(tolerance) || tolerance < 0 || tolerance > 255) throw Error('Invalid tolerance');
  const out = Buffer.alloc((w*3+1)*h);
  let count=0, maxDelta=0, left=w, right=-1, top=h, bottom=-1, i=0, j=0, k=0;
  for (let y=0; y<h; y++) {
    i++; j++; k++;
    for (let x=0; x<w; x++, i+=a.channels, j+=b.channels, k+=3) {
      const diff = Math.max(Math.abs(a.rows[i]-b.rows[j]),Math.abs(a.rows[i+1]-b.rows[j+1]),
        Math.abs(a.rows[i+2]-b.rows[j+2]),
        Math.abs((a.channels === 4 ? a.rows[i+3] : 255)-(b.channels === 4 ? b.rows[j+3] : 255)));
      maxDelta = Math.max(maxDelta,diff);
      if (diff > tolerance) {
        count++;
        left=Math.min(x,left); right=Math.max(x,right); top=Math.min(y,top); bottom=y;
        out[k]=255; out[k+1]=74; out[k+2]=87;
      } else {
        const gray = (b.rows[j]+2*b.rows[j+1]+b.rows[j+2]) >> 3;
        out[k]=gray; out[k+1]=gray+6; out[k+2]=gray+12;
      }
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(w); header.writeUInt32BE(h,4); header[8]=8; header[9]=2;
  const png = Buffer.concat([signature,chunk('IHDR',header),
    chunk('IDAT',deflateSync(out,{level:3})),chunk('IEND',Buffer.alloc(0))]);
  return { png, maxDelta, changed:100*count/(w*h), bounds:count ? [left,top,right-left+1,bottom-top+1] : null };
}
