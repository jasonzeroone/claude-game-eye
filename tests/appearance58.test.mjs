import {test} from 'node:test';
import assert from 'node:assert/strict';
import {learnAppearance,validAppearance,recognize} from '../plugins/game-eye/skills/game-eye/studio/sight/appearance.mjs';

function view(pixel,width=120,height=80) {
  const channels=4,rows=Buffer.alloc(height*(1+width*channels));
  for(let y=0;y<height;y++)for(let x=0;x<width;x++)
    rows.set(pixel(x,y)??[14,19,39,255],y*(1+width*channels)+1+channels*x);
  return {width,height,rows,channels};
}
const crop={x:24,y:26,w:12,h:16};
const original=()=>view((x,y)=>x>=18&&x<30&&y>=18&&y<34?[34,180,129,255]:null);

test('a saved example is found at a new scale, location and brightness alongside an unfamiliar object',()=>{
  const vector=JSON.parse(JSON.stringify(learnAppearance(original(),crop)));
  assert.ok(validAppearance(vector));
  const frame=view((x,y)=>{
    if(x>=59&&x<83&&y>=10&&y<42)return [48,193,140,255];
    if(x>=14&&x<30&&y>=20&&y<42)return [195,42,148,255];
  });
  const seen=recognize(frame,[{label:'quartz',vector}]);
  assert.equal(seen.length,2);
  assert.ok(seen[0].score>.7&&seen[0].score<=1);
  assert.equal(seen[0].source,'example');
  assert.equal(seen[0].label,'quartz');
  assert.deepEqual([seen[0].x,seen[0].y,seen[0].w,seen[0].h],[71,26,24,32]);
  assert.equal(seen[1].source,'unknown');
  assert.equal(seen[1].score,0);
  assert.equal(recognize(frame,[]).every(o=>o.label==='unknown'),true);
});

test('similar-color, equal-mean textures and conflicting examples do not silently exchange labels',()=>{
  const marker=(x,sign)=>x<16?[192*sign+30,148,67,255]:[222-192*sign,148,67,255];
  const sprite=(sign)=>view((x,y)=>x>=8&&x<24&&y>=8&&y<24?marker(x,sign):null);
  const box={x:16,y:16,w:16,h:16};
  const first={label:'first',vector:learnAppearance(sprite(0),box)};
  const second={label:'second',vector:learnAppearance(sprite(1),box)};
  const variant=view((x,y)=>x>=40&&x<72&&y>=16&&y<48?marker((x-40)/2+8,1):null);
  const outcome=recognize(variant,[first,second]);
  assert.equal(outcome.length,1);
  assert.equal(outcome[0].label,'second');
  assert.equal(outcome[0].w,32);
  assert.equal(recognize(variant,[first])[0].label,'unknown');
  assert.equal(recognize(variant,[second,{...second,label:'twin'}])[0].label,'unknown');
});

test('hidden RGB, invalid examples and excessive inputs fail closed, duplicate detections are suppressed',()=>{
  const empty=view((x,y)=>[40+x,115,y*2,0]);
  assert.deepEqual(recognize(empty),[]);
  assert.throws(()=>learnAppearance(empty,crop));
  assert.throws(()=>learnAppearance(original(),{...crop,y:2}));
  const vector=learnAppearance(original(),crop);
  for(const bad of [null,vector.slice(1),Array(vector.length),[...vector,12],
    vector.with(1,-1),vector.with(2,Infinity),vector.with(4,'0')]){
    assert.equal(validAppearance(bad),false);
    assert.throws(()=>recognize(original(),[{label:'visible',vector:bad}]));
  }
  assert.throws(()=>recognize(original(),Array(129).fill({label:'visible',vector})));
  const repeated=view((x,y)=>x%20<8&&y%20<10?[40,93,87,255]:null,512,320);
  assert.equal(recognize(repeated).length,48);
  const hidden=view((x,y)=>x>20&&x<35?[40,93,87,255]:[x%256,34,19,0],5000,16);
  assert.equal(recognize(hidden)[0].x,28);
  assert.equal(recognize(hidden)[0].partial,true);
});

test('a learned multicolor emblem can be located directly in dense texture with no separable contour',()=>{
  const emblem=(u,v)=>[(u*53+v*97)%231,45+((u+v)*63)%197,(v*49+u*89)%235,255];
  const wallpaper=(x,y)=>[(x*59+y*63)%243,(x*12+y*57)%246,(x*91+y*11)%241,255];
  function level(l,t,k){
    return view((x,y)=>x>=l&&x<l+16*k&&y>=t&&y<t+16*k?
      emblem(Math.floor((x-l)/(4*k)),Math.floor((y-t)/(4*k))):wallpaper(x,y),213,131);
  }
  const vector=learnAppearance(level(40,11,1),{x:48,y:19,w:16,h:16});
  const matches=frame=>recognize(frame,[{label:'emblem',vector}]).filter(o=>o.label==='emblem');
  for(const k of [1,2]){
    const found=matches(level(121,43,k));
    assert.equal(found.length,1);
    assert.ok(Math.hypot(found[0].x-121-8*k,found[0].y-43-8*k)<=1.5);
  }
  assert.deepEqual(matches(view(wallpaper)),[]);
});

test('a familiar silhouette survives a background change without labeling a square of the same color',()=>{
  const jade=[52,201,153,255];
  function diamond(x,y,size){
    return Math.abs(x+.5)+Math.abs(y+.5)<=size;
  }
  const source=view((x,y)=>diamond(x-35,y-42,12)?jade:null);
  const learned={label:'rune',vector:learnAppearance(source,{x:35,y:42,w:24,h:24})};
  const scene=view((x,y)=>{
    if(diamond(x-22,y-34,16)||diamond(x-96,y-53,12))return jade;
    if(x>=46&&x<70&&y>=32&&y<56)return jade;
    return [90,76,70,255];
  });
  const runes=recognize(scene,[learned]).filter(o=>o.label==='rune');
  assert.deepEqual(runes.map(o=>o.x).sort((a,b)=>a-b),[22,96]);
});

test('dark silhouettes retain their shape even when transparent areas contain bright RGB',()=>{
  const piece=(x,y)=>Math.abs(x-22)+Math.abs(y-32)<=13?[0,0,0,255]:[255,247,191,0];
  const vector=learnAppearance(view(piece),{x:22.5,y:32.5,w:27,h:27});
  const seen=recognize(view((x,y)=>x>=60&&x<87&&y>=29&&y<56?[0,0,0,255]:piece(x,y)),
    [{label:'dark gem',vector}]);
  assert.deepEqual(seen.filter(o=>o.label==='dark gem').map(o=>o.x),[22.5]);
});


test('busy sprite textures are matched by region averages despite high frequency highlights and shadows',()=>{
 const scene=left=>view((x,y)=>{
   const u=x-left,v=y-165;
   const dc=((x+y)&1)?53:-53;
   const color=u>=0&&u<64&&v>=0&&v<80?[80,170,96,145,188,134,98,61,107,158,155,139,185,82,89,74][4*Math.floor(v/20)+Math.floor(u/16)]:104;
   return [color+dc,color+dc,color+dc,255];
 },640,360);
 const vector=learnAppearance(scene(67),{x:99,y:205,w:64,h:80});
 const match=recognize(scene(317),[{vector,label:'knight'}]).find(o=>o.label==='knight');
 assert.ok(match&&Math.hypot(match.x-349,match.y-205)<5);
});
