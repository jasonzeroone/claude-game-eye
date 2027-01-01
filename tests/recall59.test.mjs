import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {deflateSync} from 'node:zlib';
import {chunk} from '../plugins/game-eye/skills/game-eye/qa/images.mjs';
import {workspaceContext} from '../plugins/game-eye/skills/game-eye/studio/context.mjs';
import {look} from '../plugins/game-eye/skills/game-eye/studio/sight/index.mjs';
import {archiveRun} from '../plugins/game-eye/skills/game-eye/studio/sight/archive.mjs';
import {openKnowledge} from '../plugins/game-eye/skills/game-eye/studio/sight/knowledge.mjs';
import {recall} from '../plugins/game-eye/skills/game-eye/studio/sight/recall.mjs';
import {openRecent} from '../plugins/game-eye/skills/game-eye/studio/sight/recent.mjs';

function workspace(t){
 const root=mkdtempSync(join(tmpdir(),'mneme-mcp-'));
 t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:4}));
 return workspaceContext(root);
}
const server=fileURLToPath(new URL('../plugins/game-eye/skills/game-eye/studio/mcp.mjs',import.meta.url));
function requests(ctx,profile,...args){
 const input=[{method:'initialize',params:{protocolVersion:'2025-11-25'}},{method:'tools/list'},
   ...args.map(params=>({method:'tools/call',params:{name:'game_eye_memory',arguments:params}}))];
 const r=spawnSync(process.execPath,[server,'--root',ctx.root,'--profile',profile],{encoding:'utf8',
   input:input.map((row,id)=>JSON.stringify({jsonrpc:'2.0',id,...row})).join('\n')+'\n'});
 assert.equal(r.status,0,r.stderr);
 return r.stdout.trim().split('\n').map(line=>JSON.parse(line));
}
const value=row=>JSON.parse(row.result.content[0].text);

test('a local assistant sees only ranked memories from its fixed profile and cannot change the project',t=>{
 const ctx=workspace(t);
 const book=openKnowledge(ctx,'lab');
 book.remember({kind:'instruction',label:'Arch',text:'Keep arch wide enough for horse.'});
 book.remember({kind:'defect',label:'Stair',text:'Horse sticks on stairs.',priority:.25});
 openKnowledge(ctx,'other').remember({kind:'defect',label:'Arch',text:'Other profile.'});
 const [,menu,match,other,...bad]=requests(ctx,'lab',{query:'HORSE',limit:1},{query:'other profile'},
    {root:'..'},{profile:'other'},{kind:'delete'},{limit:51},{query:4},{query:'x'.repeat(201)});
 assert.ok(menu.result.tools.some(t=>t.name==='game_eye_memory'&&t.annotations.readOnlyHint));
 assert.equal(value(match).profile,'lab');
 assert.equal(value(match).items[0].label,'Arch');
 assert.equal(value(match).items.length,1);
 assert.equal(value(match).more,true);
 assert.deepEqual(value(other).items,[]);
 assert.ok(bad.every(row=>row.error?.code===-32602));
});

test('retrieval returns only the requested evidence and excludes descriptors and raw history',async t=>{
 const ctx=workspace(t);
 const book=openKnowledge(ctx);
 const vector=[0,80,70,100,8,9,...Array(24).fill(0),10,10];
 book.record({
  examples:[{label:'bow',vector},{label:'bow',vector:[0,50,...vector.slice(2)]}],
  candidates:[{label:'sword',vector}],
  interactions:[{label:'gate',affordance:'blocking',success:false}],
  landmarks:[{worldId:'gate B',label:'gate',world:[2,3,4]}],
  lessons:[{label:'stone',space:'screen',ay:22,width:400,height:300}]
 });
 book.commit();
 const q=async (kind,query='')=>(await recall(ctx,{kind,query})).items;
 assert.equal((await q('outcome','BLOCKING gate'))[0].no,1);
 assert.deepEqual((await q('landmark'))[0].world,[2,3,4]);
 assert.equal((await q('motion'))[0].ay,22);
 assert.deepEqual(await q('example'),[{kind:'example',label:'bow',count:2}]);
 assert.deepEqual(await q('candidate'),[{kind:'candidate',label:'sword',tentative:true}]);
 assert.ok(!JSON.stringify(await q('all')).includes('vector'));
});

test('empty recall writes nothing and movement recall selects matching objects without unrelated frame data',async t=>{
 const ctx=workspace(t);
 assert.deepEqual(value(requests(ctx,'default',{})[2]).items,[]);
 assert.deepEqual(readdirSync(ctx.root),[]);
 const ring=await openRecent(ctx,{mapped:false});
 try{
   for(const frame of [1,2])await ring.append({frame,t:frame/2,run:'run-AbC123',png:'PRIVATE',
     spatial:{screen:17,world:12,resolution:64},action:{dx:1,dt:.1},objects:[
       {label:'gate',x:29+frame,y:2,score:.8,id:'gate:1',source:'PRIVATE'},
       {label:'chest',x:42,y:84},
       {label:'gate',x:{secret:'PRIVATE'},y:32}
     ]});
 }finally{await ring.close()}
 const result=value(requests(ctx,'default',{kind:'recent',query:'gate'})[2]);
 assert.deepEqual(result.items.map(r=>r.x),[31,30]);
 assert.equal(result.items[0].resolution,64);
 assert.doesNotMatch(JSON.stringify(result),/PRIVATE|chest/);
 assert.deepEqual((await recall(ctx,{kind:'recent',profile:'other'})).items,[]);
});

test('the archive query returns only local summaries, never images, paths or reference contents',async t=>{
 const ctx=workspace(t),header=Buffer.alloc(13);
 header.writeUInt32BE(24);header.writeUInt32BE(24,4);header[8]=8;header[9]=2;
 const png=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),
   chunk('IDAT',deflateSync(Buffer.alloc(73*24))),chunk('IEND',Buffer.alloc(0))]);
 writeFileSync(join(ctx.root,'a.png'),png);
 const steps=[];
 const {path}=await look(ctx,'a.png',{visualOnly:true,temporary:true,onStep:s=>steps.push(s)});
 const {id}=archiveRun(ctx,{path,steps,reference:{message:'PRIVATE'}});
 const visible=await recall(ctx,{kind:'archive'});
 assert.equal(visible.items[0].id,id);
 assert.equal(visible.items[0].frames,1);
 assert.doesNotMatch(JSON.stringify(visible),/PRIVATE|path|png|\.eye/);
 assert.deepEqual((await recall(ctx,{kind:'archive',profile:'other'})).items,[]);
});

const sdk=process.env.GAME_EYE_MCP_SDK;
test('independent MCP sessions retrieve the same scoped correction and replacements on demand',{skip:!sdk},async t=>{
 const {Client}=await import(pathToFileURL(join(sdk,'client/index.js')));
 const {StdioClientTransport}=await import(pathToFileURL(join(sdk,'client/stdio.js')));
 const ctx=workspace(t);
 async function connect(name){
   const client=new Client({name,version:'1.0.0'});
   await client.connect(new StdioClientTransport({command:process.execPath,args:[server,'--root',ctx.root,'--profile','arena']}));
   t.after(()=>client.close());
   return async()=>JSON.parse((await client.callTool({name:'game_eye_memory',arguments:{query:'Landing correction'}})).content[0].text);
 }
 const book=openKnowledge(ctx,'arena');
 book.remember({kind:'correction',label:'Landing',text:'Shortened recovery.'});
 const one=await connect('first-local-reader'),two=await connect('second-local-reader');
 assert.equal((await one()).items[0].text,'Shortened recovery.');
 assert.deepEqual(await one(),await two());
 book.remember({kind:'correction',label:'Landing',text:'Changed the foot pose.'});
 assert.equal((await two()).items[0].text,'Changed the foot pose.');
 assert.deepEqual(await one(),await two());
});
