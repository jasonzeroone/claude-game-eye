import {test} from 'node:test';
import assert from 'node:assert/strict';
import {deflateSync} from 'node:zlib';
import {chunk} from '../plugins/game-eye/skills/game-eye/qa/images.mjs';
import {createSensor} from '../plugins/game-eye/skills/game-eye/studio/sight/pixels.mjs';

function png(width,height,pixel,channels=3){
  const header=Buffer.alloc(13),rows=Buffer.alloc(height*(width*channels+1));
  header.writeUInt32BE(width);
  header.writeUInt32BE(height,4);
  header[8]=8;
  header[9]=channels===3?2:6;
  for(let y=0;y<height;y++){
    for(let x=0;x<width;x++)rows.set(pixel(x,y),y*(width*channels+1)+1+x*channels);
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),
    chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]);
}

const target={label:'post',color:'#cc8844',tolerance:4};
test('separate visible islands give separate boxes, excluding hidden RGB, noise and gaps',()=>{
  const sensor=createSensor({targets:[target]});
  const result=sensor.read(png(64,36,(x,y)=>{
    if(x<6&&y>=6&&y<16||x>=12&&x<20&&y>=7&&y<17||x===59&&y===1)return [201,136,70,255];
    return [204,136,68,0];
  },4));
  assert.equal(result.width,64);
  assert.equal(result.height,36);
  assert.equal(result.flow,null);
  const boxes=result.detections.sort((a,b)=>a.x-b.x);
  assert.deepEqual(boxes,[
    {label:'post',x:3,y:11,w:6,h:10,area:60,partial:true},
    {label:'post',x:16,y:12,w:8,h:10,area:80,partial:false}
  ]);
});

test('dense frames, invalid color setup and changes in camera size stay bounded',()=>{
  const sensor=createSensor({targets:[{...target,minArea:1}]});
  const grid=png(120,75,(x,y)=>(x+y)%2?[204,136,68]:[0,0,0]);
  assert.equal(sensor.read(grid).detections.length,64);
  assert.throws(()=>sensor.read(png(80,75,()=>[0,0,0])),/size/);
  assert.throws(()=>sensor.read(new Uint8Array(40)),/PNG/);
  assert.throws(()=>sensor.read(new Uint8Array(33554433)),/size/);
  for(const targets of [null,Array(33).fill(target),[target,target],[{}],[{...target,color:'rgb'}],
      [{...target,label:''}],[{...target,tolerance:-1}],[{...target,tolerance:Infinity}],[{...target,minArea:.5}]]){
    assert.throws(()=>createSensor({targets}));
  }
  assert.equal(sensor.read(new Uint8Array(grid)).detections.length,64);
});

function texture(x,y){
  let k=Math.imul(x+1,73856093)^Math.imul(y+31,19349663);
  k=Math.imul(k^(k>>>12),0x45d9f3b)>>>24;
  return [k,k,k];
}
test('camera-like translation is measured from grayscale texture alone and stationary flow stays zero',()=>{
  const sensor=createSensor();
  const first=png(160,96,texture),next=png(160,96,(x,y)=>texture(x-9,y+4));
  assert.equal(sensor.read(first).flow,null);
  const frame=sensor.read(next);
  assert.ok(frame.detections.length>4&&frame.detections.length<=64);
  assert.ok(frame.detections.every(d=>d.label==='patch'&&d.area===81));
  assert.ok(frame.flow.samples>10);
  assert.equal(frame.flow.x,9);
  assert.equal(frame.flow.y,-4);
  assert.deepEqual(frame.detections[0].flow,{x:9,y:-4});
  const still=sensor.read(next);
  assert.equal(still.flow.x,0);
  assert.equal(still.flow.y,0);
  const blank=png(160,96,()=>[17,17,17]);
  assert.deepEqual(sensor.read(blank),{width:160,height:96,detections:[],flow:null});
});

test('a moving island outranks a larger stationary landmark, without inventing motion for newly revealed pixels',()=>{
  const sensor=createSensor({targets:[target,{label:'sign',color:'#2255aa'}]});
  function picture(pos){
    return png(120,75,(x,y)=>{
      if(x>=pos&&x<pos+8&&y>=10&&y<19)return [204,136,68];
      if(x>65&&x<102&&y>35&&y<66)return [34,85,170];
      return [20,20,20];
    });
  }
  const first=sensor.read(picture(19));
  assert.equal(first.detections[0].label,'sign');
  const next=sensor.read(picture(26));
  assert.equal(next.detections[0].label,'post');
  assert.deepEqual(next.detections[0].flow,{x:7,y:0});
  assert.deepEqual(next.detections[1].flow,{x:0,y:0});
  assert.equal(sensor.read(picture(-20)).detections.length,1);
  const revealed=sensor.read(picture(28)).detections.find(d=>d.label==='post');
  assert.equal(revealed.flow,undefined);
});

test('the report keeps moving evidence when there are more than 64 larger stationary islands',()=>{
  const sensor=createSensor({targets:[target]});
  function scene(pos){
    return png(228,156,(x,y)=>{
      if(x<140&&x%14<10&&y%14<10)return [204,136,68];
      return x>=pos&&x<pos+6&&y>80&&y<87?[204,136,68]:[0,0,0];
    });
  }
  sensor.read(scene(170));
  const next=sensor.read(scene(182));
  assert.equal(next.detections.length,64);
  assert.deepEqual(next.detections[0].flow,{x:12,y:0});
  assert.equal(next.detections[0].area,36);
});

test('a repeating pattern gives no unique displacement, even when the color markers are stationary',()=>{
  const sensor=createSensor({targets:[target]});
  const image=png(120,75,(x,y)=>x%12<6&&y%12<6?[204,136,68]:[15,15,15]);
  sensor.read(image);
  const next=sensor.read(image);
  assert.equal(next.flow,null);
  assert.ok(next.detections.length>0);
  assert.ok(next.detections.every(d=>d.flow===undefined));
});
