import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,writeFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {deflateSync} from 'node:zlib';
import {chunk} from '../plugins/game-eye/skills/game-eye/qa/images.mjs';
import {workspaceContext} from '../plugins/game-eye/skills/game-eye/studio/context.mjs';
import {replay} from '../plugins/game-eye/skills/game-eye/studio/sight/index.mjs';
import {archiveRun,listArchives,restoreRun} from '../plugins/game-eye/skills/game-eye/studio/sight/archive.mjs';

async function fixture(t){
 const root=mkdtempSync(join(tmpdir(),'eye-history-'));
 t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:4}));
 const ctx=workspaceContext(root);
 const header=Buffer.alloc(13);
 header.writeUInt32BE(32);header.writeUInt32BE(32,4);header[8]=8;header[9]=2;
 const pixels=Buffer.alloc(32*97);
 for(let y=8;y<20;y++)pixels.fill(180,y*97+25,y*97+61);
 const png=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]);
 writeFileSync(join(root,'frame.png'),png);
 writeFileSync(join(root,'test.json'),JSON.stringify({frames:[{image:'frame.png',t:0},{image:'frame.png',t:.1}]}));
 const steps=[];
 const {path}=await replay(ctx,'test.json',{temporary:true,visualOnly:true,onStep:s=>steps.push(s)});
 return {root,ctx,png,path,steps};
}

test('historical sight restores the recorded frames and reference in a new local replay after the source is gone',async t=>{
 const {root,ctx,png,path,steps}=await fixture(t);
 const reference={labels:['door'],successes:2};
 const archive=archiveRun(ctx,{path,steps,reference});
 assert.equal(archive.frames,2);
 assert.ok(archive.bytes<JSON.stringify(steps).length+2*png.length);
 assert.deepEqual(listArchives(ctx),[archive]);
 rmSync(join(root,path),{recursive:true});
 const restored=restoreRun(workspaceContext(root),{id:archive.id});
 assert.notEqual(restored.path,path);
 assert.deepEqual(restored.reference,reference);
 const folder=join(root,restored.path);
 assert.deepEqual(readFileSync(join(folder,'frame-0002.png')),png);
 assert.deepEqual(readFileSync(join(folder,'steps.jsonl'),'utf8').trim().split('\n').map(line=>JSON.parse(line)),steps);
 assert.match(readFileSync(join(folder,'index.html'),'utf8'),/Sight replay/);
 assert.equal(existsSync(join(root,'.eye/sight/knowledge')),false);
});


test('rotation never touches original captures, another profile or files unrelated to Game Eye archives',async t=>{
 const {ctx,path,steps,root}=await fixture(t);
 const other=archiveRun(ctx,{path,steps,profile:'desert'});
 const first=archiveRun(ctx,{path,steps});
 const junk=join(root,'.eye/sight/archives/profile-default','a'.repeat(64)+'.eye');
 writeFileSync(junk,'other project data');
 for(let n=0;n<16;n++)archiveRun(ctx,{path,steps,reference:{run:n}});
 assert.equal(listArchives(ctx).length,16);
 assert.equal(existsSync(join(root,first.path)),false);
 assert.deepEqual(listArchives(ctx,{profile:'desert'}),[other]);
 assert.equal(readFileSync(junk,'utf8'),'other project data');
 assert.ok(existsSync(join(root,path,'index.html')));
});


test('history keeps only sight records and redacts sensitive fields in references',async t=>{
 const {ctx,path,steps,root}=await fixture(t);
 steps[0].unrelated='host private data';
 const archive=archiveRun(ctx,{path,steps,reference:{labels:['awning'],accessToken:'do-not-restore'}});
 const restored=restoreRun(ctx,{id:archive.id});
 assert.equal(restored.reference.accessToken,'[hidden]');
 assert.equal(restored.reference.labels[0],'awning');
 assert.doesNotMatch(readFileSync(join(root,restored.path,'steps.jsonl'),'utf8'),/host private data/);
});


test('invalid recordings, arbitrary names and damaged archives fail before a replay is created',async t=>{
 const {ctx,path,steps,root}=await fixture(t);
 const changed=structuredClone(steps);changed[1].t=changed[0].t;
 assert.throws(()=>archiveRun(ctx,{path,steps:changed}),/archived frame/);
 const redirect=structuredClone(steps);redirect[0].image='../frame.png';
 assert.throws(()=>archiveRun(ctx,{path,steps:redirect}),/archived frame/);
 assert.throws(()=>archiveRun(ctx,{path,steps,profile:'..'}),/profile/);
 assert.throws(()=>archiveRun(ctx,{path,steps,reference:{data:'a'.repeat(1024*1024)}}),/metadata/);
 assert.deepEqual(listArchives(ctx),[]);
 const item=archiveRun(ctx,{path,steps});
 assert.throws(()=>restoreRun(ctx,{id:'../bad'}),/archive ID/);
 assert.throws(()=>restoreRun(ctx,{id:item.id,profile:'other'}));
 const file=join(root,item.path),buf=readFileSync(file);
 buf[buf.length-1]^=1;
 writeFileSync(file,buf);
 assert.throws(()=>restoreRun(ctx,{id:item.id}),/digest/);
 writeFileSync(join(root,path,'frame-0001.png'),Buffer.from('modified'));
 assert.throws(()=>archiveRun(ctx,{path,steps}),/digest/);
});
