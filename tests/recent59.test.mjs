import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,existsSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {workspaceContext} from '../plugins/game-eye/skills/game-eye/studio/context.mjs';
import {openRecent} from '../plugins/game-eye/skills/game-eye/studio/sight/recent.mjs';

function fixture(t){
 const root=mkdtempSync(join(tmpdir(),'eye-recent-'));
 t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:6}));
 return workspaceContext(root);
}

test('a bounded short-term history recalls only the last events across restarts',async t=>{
 const ctx=fixture(t),opts={capacity:3,mapped:false};
 const ring=await openRecent(ctx,opts);
 assert.equal(ring.mode,'file');
 assert.deepEqual(await ring.read(),[]);
 for(let frame=1;frame<=5;frame++)await ring.append({frame});
 assert.deepEqual(await ring.read(2),[{frame:4},{frame:5}]);
 await ring.close();
 const next=await openRecent(ctx,opts);
 try{
   assert.deepEqual(await next.read(),[{frame:3},{frame:4},{frame:5}]);
   await next.clear();
   assert.deepEqual(await next.read(),[]);
 }finally{await next.close()}
});

test('recall and recording reopen the existing history size without repeating its capacity',async t=>{
 const ctx=fixture(t),writer=await openRecent(ctx,{capacity:3,mapped:false});
 try{await writer.append({frame:1})}finally{await writer.close()}
 for(const readOnly of [true,false]){
   const ring=await openRecent(ctx,{readOnly,mapped:false,budgetBytes:readOnly?undefined:writer.bytes});
   try{
     assert.equal(ring.capacity,3);
     assert.deepEqual(await ring.read(),[{frame:1}]);
     if(!readOnly){
       for(let frame=2;frame<=4;frame++)await ring.append({frame});
       assert.deepEqual(await ring.read(),[{frame:2},{frame:3},{frame:4}]);
     }
   }finally{await ring.close()}
   await assert.rejects(openRecent(ctx,{readOnly,capacity:128,mapped:false}),/capacity/);
   await assert.rejects(openRecent(ctx,{readOnly,mapped:false,budgetBytes:writer.bytes-1}),/budget/);
 }
 const {truncateSync}=await import('node:fs');
 const other=await openRecent(ctx,{profile:'short',capacity:2,mapped:false});
 await other.close();
 truncateSync(join(ctx.root,'.eye/sight/recent/profile-default.ring'),other.bytes);
 await assert.rejects(openRecent(ctx,{readOnly:true}),/header/);
});

test('mapped storage and the no-Python fallback exchange the same ring across processes',async t=>{
 const ctx=fixture(t),rows=[{t:1,label:'Солнце'},{t:2,label:'shield'}];
 const writer=await openRecent(ctx,{capacity:2});
 try{
   if(process.env.GAME_EYE_REQUIRE_MMAP)assert.equal(writer.mode,'mmap');
   t.diagnostic('recent storage: '+writer.mode);
   for(const row of rows)await writer.append(row);
   assert.deepEqual(await writer.read(),rows);
 }finally{await writer.close()}
 const reader=await openRecent(ctx,{capacity:2,mapped:false});
 try{assert.deepEqual(await reader.read(),rows)}finally{await reader.close()}
});


test('concurrent handles serialize appends without losing events and reject operations after close',async t=>{
 const ctx=fixture(t);
 const a=await openRecent(ctx),b=await openRecent(ctx,{mapped:false});
 try{
   await Promise.all(Array.from({length:8},(_,frame)=>(frame%2?a:b).append({frame})));
   assert.deepEqual((await a.read()).map(r=>r.frame).sort(),[0,1,2,3,4,5,6,7]);
 }finally{await a.close();await b.close()}
 await assert.rejects(b.read(),/closed/);
 await assert.rejects(b.append({frame:8}),/closed/);
});


test('read-only recall leaves a fresh project untouched and scopes history to its profile',async t=>{
 const ctx=fixture(t),readOnly={readOnly:true};
 const empty=await openRecent(ctx,readOnly);
 assert.deepEqual(await empty.read(),[]);
 assert.ok(!existsSync(join(ctx.root,'.eye')));
 await assert.rejects(empty.append({n:1}),/read.only/);
 await empty.close();
 const writer=await openRecent(ctx,{profile:'lab'});
 try{await writer.append({n:2})}finally{await writer.close()}
 const reader=await openRecent(ctx,{...readOnly,profile:'lab'});
 try{
   assert.equal(reader.mode,'file');
   assert.deepEqual(await reader.read(),[{n:2}]);
   await assert.rejects(reader.clear(),/read.only/);
 }finally{await reader.close()}
 const other=await openRecent(ctx,readOnly);
 assert.deepEqual(await other.read(),[]);
 await other.close();
});


test('the ring rejects malformed or oversized observations and stays within its reserved bytes',async t=>{
 const ctx=fixture(t),ring=await openRecent(ctx,{capacity:3,mapped:false});
 try{
   const path=join(ctx.root,'.eye/sight/recent/profile-default.ring');
   assert.equal(statSync(path).size,ring.bytes);
   assert.equal(ring.budgetBytes,1024**3);
   for(const row of [null,[],{x:Infinity},{nested:{y:NaN}},{big:'⚡'.repeat(8000)}])
     await assert.rejects(ring.append(row),/observation/);
   for(let n=0;n<7;n++)await ring.append({n});
   assert.equal(statSync(path).size,ring.bytes);
   assert.deepEqual(await ring.read(),[{n:4},{n:5},{n:6}]);
   await assert.rejects(ring.read(1024),/limit/);
 }finally{await ring.close()}
 for(const profile of ['../project','NUL','C:','a/b','a.b',''])
   await assert.rejects(openRecent(ctx,{profile}),/profile/);
 for(const capacity of [-1,0,1.5,65536])await assert.rejects(openRecent(ctx,{capacity}),/capacity/);
});


test('profiles share a project-wide disk budget when two sessions reserve memory at once',async t=>{
 const ctx=fixture(t);
 const openings=await Promise.allSettled(['lab','home'].map(profile=>
   openRecent(ctx,{profile,capacity:1,mapped:false,budgetBytes:20*1024})));
 for(const {value} of openings)await value?.close();
 assert.equal(openings.filter(o=>o.status==='fulfilled').length,1);
 assert.match(openings.find(o=>o.reason).reason.message,/budget/);
 await assert.rejects(openRecent(ctx,{budgetBytes:1024**3+1,mapped:false}),/budget/);
});


test('a damaged disk record cannot masquerade as a previously observed frame',async t=>{
 const {readFileSync,writeFileSync}=await import('node:fs');
 const ctx=fixture(t),opts={capacity:3,mapped:false};
 const writer=await openRecent(ctx,opts);
 try{await writer.append({label:'gold'})}finally{await writer.close()}
 const path=join(ctx.root,'.eye/sight/recent/profile-default.ring');
 const bytes=readFileSync(path),start=bytes.indexOf('gold');
 assert.ok(start>0);
 bytes.write('sand',start);
 writeFileSync(path,bytes);
 const reader=await openRecent(ctx,{...opts,readOnly:true});
 try{await assert.rejects(reader.read(),/Corrupt/)}finally{await reader.close()}
});


test('an append keeps the observation from submission time while the next frame reuses the same object',async t=>{
 const ring=await openRecent(fixture(t),{mapped:false});
 try{
   const sample={frame:1,position:[4,7]};
   const saved=ring.append(sample);
   sample.position[0]=9;
   await saved;
   assert.deepEqual(await ring.read(),[{frame:1,position:[4,7]}]);
 }finally{await ring.close()}
});
