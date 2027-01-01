import assert from 'node:assert/strict';
import {test} from 'node:test';
import {analyze} from '../plugins/game-eye/skills/game-eye/studio/quality/index.mjs';
import {workspaceContext} from '../plugins/game-eye/skills/game-eye/studio/context.mjs';
import {chunk,decode} from '../plugins/game-eye/skills/game-eye/qa/images.mjs';
import {deflateSync} from 'node:zlib';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';

function fixture(t){
 const root=mkdtempSync(join(tmpdir(),'eye-quality-'));
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 const ctx=workspaceContext(root);
 return {...ctx,out:ctx.directory('out',true)};
}

function frame(ctx,name,pixel,w=64,h=32){
 const header=Buffer.alloc(13);
 header.writeUInt32BE(w);header.writeUInt32BE(h,4);header[8]=8;header[9]=2;
 const raw=Buffer.alloc((3*w+1)*h);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++)raw.fill(pixel(x,y),y*(w*3+1)+1+3*x,y*(w*3+1)+4+3*x);
 const bytes=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),
   chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
 writeFileSync(join(ctx.root,name),bytes);
 return name;
}

test('matched PNG captures reveal lighting, reflection drift, weak shadows and missing detail in the supplied regions',async t=>{
 const ctx=fixture(t);
 const reference=frame(ctx,'ref.png',x=>x%2?40:150);
 const image=frame(ctx,'frame.png',x=>x<48?190:95);
 const regions=['lighting','shadow','reflection','detail'].map((role,i)=>({id:role,role,rect:[i/4,0,.25,1]}));
 const r=await analyze({sequence:{reference,regions,frames:[{image,timeMs:0}]}},ctx);
 for(const role of ['lighting','shadow','reflection','detail'])assert.ok(r.findings.some(f=>f.id==='sequence.'+role),role);
 assert.equal(r.sequence.regions[0].peakDelta,95);
 assert.ok(r.artifacts.some(a=>a.path==='quality-map.png'));
 const png=decode(readFileSync(join(ctx.out,'quality-map.png')));
 assert.equal(png.width,64);
 assert.equal(png.height,32);
});

test('time-local pop and texture wrap are separate from camera cuts and view ray evidence',async t=>{
 const ctx=fixture(t);
 const a=frame(ctx,'a.png',x=>x<32?20:150);
 const b=frame(ctx,'b.png',x=>x<32?170:x===32?20:150);
 const regions=[{id:'walk',role:'actor',rect:[0,0,.5,1]},{id:'tile',role:'tile',rect:[.5,0,.5,1]}];
 const sequence={regions,frames:[{image:a,timeMs:0},{image:b,timeMs:16,
   camera:{nearM:.3,clearanceM:.1,targetM:10,hitM:1,hitId:'Door'}},{image:a,timeMs:32}]};
 const report=await analyze({sequence},ctx);
 assert.equal(report.findings.find(f=>f.id==='sequence.walk').timeMs,16);
 for(const id of ['sequence.tile','sequence.camera.clip','sequence.camera.blocked'])
  assert.ok(report.findings.some(f=>f.id===id),id);
 sequence.frames[1].cut=true;
 const cut=await analyze({sequence},{...ctx,out:undefined});
 assert.ok(!cut.findings.some(f=>f.id==='sequence.walk'));
});

test('mismatched screenshots, stale timestamps and invalid crops cannot count as an inspected sequence',async t=>{
 const ctx=fixture(t);
 const a=frame(ctx,'a.png',()=>20);
 const b=frame(ctx,'b.png',()=>30,32,16);
 const frames=[{image:a,timeMs:0},{image:b,timeMs:16}];
 await assert.rejects(analyze({sequence:{frames}},ctx),/resolutions/);
 await assert.rejects(analyze({sequence:{frames:[frames[0],frames[0]]}},ctx),/increasing/);
 await assert.rejects(analyze({sequence:{frames,regions:[{id:'A',role:'actor',rect:[.7,.2,.7,.1]}]}},ctx));
});

test('matching capture files compare each checkpoint against its own earlier image and withhold mismatched evidence',async t=>{
 const ctx=fixture(t);
 const a=frame(ctx,'a.png',()=>20),b=frame(ctx,'b.png',()=>160);
 function capture(id,workload,second){
  const after={device:'PC',settings:'medium',resolution:[64,32],workload,samples:Array(30).fill({frameMs:16})};
  const sequence={frames:[{image:a,timeMs:0,cut:true},{image:second,timeMs:50,cut:true}]};
  writeFileSync(join(ctx.root,id),JSON.stringify({optimization:{after},sequence}));
 }
 capture('old.json','stage',b); capture('next.json','stage',a);
 const spec={file:'next.json',beforeFile:'old.json'};
 const r=await analyze(spec,ctx);
 assert.equal(r.sequence.reference,'matched capture');
 assert.equal(r.sequence.regions[0].peakDelta,140);
 assert.equal(r.findings.find(f=>f.id==='sequence.scene').timeMs,50);
 capture('next.json','another',a);
 const ignored=await analyze(spec,{...ctx,out:undefined});
 assert.equal(ignored.sequence.reference,'first frame');
 assert.equal(ignored.sequence.regions[0].peakDelta,0);
});
