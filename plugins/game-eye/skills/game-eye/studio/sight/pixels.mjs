import {decode} from '../../qa/images.mjs';

const maxPixels=8388608;
export function screenshot(bytes,previous){
  if(!(bytes instanceof Uint8Array)||bytes.length<33||bytes.length>32*1024*1024)throw Error('Invalid PNG size');
  const png=Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const width=png.readUInt32BE(16),height=png.readUInt32BE(20);
  if(!width||!height||width*height>maxPixels)throw Error('Unsupported PNG size');
  if(previous&&(previous.width!==width||previous.height!==height))throw Error('Frame size changed');
  // Bound chunk metadata before handing the PNG to the shared decoder.
  for(let pos=8,n=0;pos+12<=png.length;){
    if(++n>4096)throw Error('Too many PNG chunks');
    const type=png.toString('latin1',pos+4,pos+8);
    if(['tRNS','acTL','fcTL','fdAT'].includes(type))
      throw Error('Use a static RGB or RGBA screenshot with no color key');
    pos+=12+png.readUInt32BE(pos);
  }
  return decode(png);
}

function palette(targets){
  if(!Array.isArray(targets)||targets.length>32)throw Error('Use at most 32 color targets');
  const names=new Set(),paints=new Set();
  return targets.map(({label,color,tolerance=30,minArea=24})=>{
    if(typeof label!=='string'||label.length>64||!label.trim()||/[\x00-\x1f]/.test(label)||names.has(label)||
      typeof color!=='string'||!/^#[0-9a-f]{6}$/i.test(color)||paints.has(color.toLowerCase())||
      !Number.isFinite(tolerance)||tolerance<0||tolerance>255||
      !Number.isSafeInteger(minArea)||minArea<1||minArea>maxPixels)throw Error('Invalid or duplicate sight target');
    names.add(label);paints.add(color.toLowerCase());
    const rgb=parseInt(color.slice(1),16);
    return {label,r:rgb>>>16,g:(rgb>>>8)&255,b:rgb&255,tolerance,minArea};
  });
}

function classify({width,height,channels,rows},colors){
  const labels=new Uint8Array(width*height);
  let i=0,offset=0;
  for(let y=0;y<height;y++){
    offset++; // PNG scanline filter byte.
    for(let x=0;x<width;x++,i++,offset+=channels){
      if(channels===4&&rows[offset+3]<128)continue;
      const r=rows[offset],g=rows[offset+1],b=rows[offset+2];
      let min=Infinity;
      for(let k=0;k<colors.length;k++){
        const c=colors[k];
        const dr=Math.abs(c.r-r),dg=Math.abs(c.g-g),db=Math.abs(c.b-b);
        if(Math.max(dr,dg,db)>c.tolerance)continue;
        const distance=dr*dr+dg*dg+db*db;
        if(distance<min){min=distance;labels[i]=k+1}
        else if(distance===min)labels[i]=0;
      }
    }
  }
  return labels;
}

const motion=p=>p.flow?Math.hypot(p.flow.x,p.flow.y):0;
const priority=(a,b)=>motion(b)-motion(a)||b.area-a.area;

// Keep each connected visible island separate. Hidden spans have no visual evidence.
function components(now,colors,patches,previous){
  const {width,height,labels}=now;
  const queue=new Uint32Array(labels.length),result=[];
  const seen=128,marked=64,mask=63;
  const measured=new Map();
  for(const patch of patches){
    if(!patch.flow)continue;
    const i=Math.floor(patch.y)*width+Math.floor(patch.x);
    const old=i-patch.flow.y*width-patch.flow.x;
    if(labels[i]&&labels[i]===(previous.labels[old]&mask)){
      labels[i]|=marked;
      measured.set(i,patch.flow);
    }
  }
  for(let start=0;start<labels.length;start++){
    if(!labels[start]||labels[start]&seen)continue;
    const id=labels[start]&mask;
    let left=width,right=0,top=height,bottom=0,area=0,vectors;
    function enqueue(i){
      if(labels[i]&seen||(labels[i]&mask)!==id)return;
      if(labels[i]&marked)(vectors??=[]).push(measured.get(i));
      labels[i]|=seen;
      queue[area++]=i;
    }
    enqueue(start);
    for(let n=0;n<area;n++){
      const i=queue[n],x=i%width,y=Math.floor(i/width);
      left=Math.min(left,x);right=Math.max(right,x);
      top=Math.min(top,y);bottom=Math.max(bottom,y);
      if(x>0)enqueue(i-1);
      if(x+1<width)enqueue(i+1);
      if(y>0)enqueue(i-width);
      if(y+1<height)enqueue(i+width);
    }
    const {label,minArea}=colors[id-1];
    if(area<minArea||!vectors&&result.length===64&&area<=result[63].area)continue;
    const w=right-left+1,h=bottom-top+1;
    const box={label,x:left+w/2,y:top+h/2,w,h,area,
      partial:left===0||right===width-1||top===0||bottom===height-1};
    const flow=vectors&&medianFlow(vectors);
    if(flow)box.flow={x:flow.x,y:flow.y};
    result.push(box);
    result.sort(priority);
    if(result.length>64)result.pop();
  }
  return result;
}

function luminance({width,height,rows,channels}){
  const gray=new Uint8Array(width*height);
  for(let y=0,i=0;y<height;y++){
    for(let x=0,p=y*(1+width*channels)+1;x<width;x++,p+=channels){
      const alpha=channels===4?rows[p+3]:255;
      gray[i++]=((54*rows[p]+183*rows[p+1]+19*rows[p+2])*alpha/255)>>>8;
    }
  }
  return {width,height,gray};
}

// Sample one corner per cell so a single textured region cannot monopolize the search.
function corners({width:w,height:h,gray}){
  const points=[];
  const dx=Math.max(9,Math.ceil(w/12)),dy=Math.max(9,Math.ceil(h/8));
  for(let top=4;top<h-4;top+=dy){
    for(let left=4;left<w-4;left+=dx){
      let strongest=12,best;
      for(let y=top;y<Math.min(top+dy,h-4);y++){
        for(let x=left;x<Math.min(left+dx,w-4);x++){
          const i=y*w+x;
          const score=Math.min(Math.abs(gray[i+1]-gray[i-1]),Math.abs(gray[i+w]-gray[i-w]));
          if(score>strongest){strongest=score;best={x,y}}
        }
      }
      if(best)points.push(best);
    }
  }
  return points;
}

// Search a local 9x9 patch, with a uniqueness check for repeated textures.
function match(a,b,x,y){
  const {width:w,height:h}=a;
  let best=Infinity,second=Infinity,found;
  for(let row=Math.max(4,y-24);row<=Math.min(h-5,y+24);row++){
    for(let col=Math.max(4,x-24);col<=Math.min(w-5,x+24);col++){
      let cost=0;
      for(let j=-4;j<=4&&cost<second;j++){
        const i1=(y+j)*w+x,i2=(row+j)*w+col;
        for(let k=-4;k<=4;k++)cost+=Math.abs(a.gray[i1+k]-b.gray[i2+k]);
      }
      if(cost<best){
        second=best;
        best=cost;
        found={x:col,y:row};
      }else if(cost<second)second=cost;
    }
  }
  if(best<=81*20&&best<.8*second&&Number.isFinite(second))return found;
}

function localFlow(now,previous,point){
  if(!previous)return;
  const before=match(now,previous,point.x,point.y);
  if(!before)return;
  const after=match(previous,now,before.x,before.y);
  if(after&&after.x===point.x&&after.y===point.y)return {x:point.x-before.x,y:point.y-before.y};
}

function medianFlow(samples){
  if(!samples.length)return null;
  const median=axis=>{
    const coords=samples.map(p=>p[axis]).sort((a,b)=>a-b);
    const mid=Math.floor(coords.length/2);
    return coords.length%2?coords[mid]:(coords[mid-1]+coords[mid])/2;
  };
  return {x:median('x'),y:median('y'),samples:samples.length};
}

export function createSensor({targets=[]}={}){
  const colors=palette(targets);
  let previous;
  return {read(bytes,accept=value=>value){
    const frame=screenshot(bytes,previous);
    const now=luminance(frame);
    const patches=corners(now).map(point=>{
      const flow=localFlow(now,previous,point);
      return {label:'patch',x:point.x+.5,y:point.y+.5,w:9,h:9,area:81,...flow&&{flow}};
    });
    const flow=medianFlow(patches.filter(p=>p.flow).map(p=>p.flow));
    if(colors.length)now.labels=classify(frame,colors);
    const detections=colors.length?components(now,colors,patches,previous):patches.sort(priority);
    const result=accept({width:frame.width,height:frame.height,detections:detections.slice(0,64),flow},frame);
    previous=now;
    return result;
  }};
}
