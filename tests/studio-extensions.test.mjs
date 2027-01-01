import assert from 'node:assert/strict';
import {test} from 'node:test';
import {join,resolve,dirname} from 'node:path';
import {mkdtempSync,writeFileSync,readFileSync,existsSync,rmSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const studio=fileURLToPath(new URL('../plugins/game-eye/skills/game-eye/studio/',import.meta.url));
function workspace(t) {
  const dir=mkdtempSync(join(tmpdir(),'game-eye-studio-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true,maxRetries:4}));
  return dir;
}
import {inspect} from '../plugins/game-eye/skills/game-eye/studio/inspect.mjs';
test('versioned extension packs run domain rules, retain unknowns and reject external or executable hooks',async t=>{
 const root=workspace(t);
 const pack={version:1,name:'puzzle',engines:{Unity:['6000.7']},checks:[
 {id:'move',path:'turns',op:'lte',value:30,title:'Long puzzle'},
 {id:'solved',path:'solved',op:'eq',value:true,title:'Puzzle unsolved'}]};
 const run=async()=>{writeFileSync(join(root,'pack.json'),JSON.stringify(pack));return inspect(root,{
   modules:{extensions:{packs:['pack.json'],engine:'Unity',version:'6000.7.0f1',observations:[{state:{turns:44}}]}}})};
 let r=await run();
 assert.equal(r.gate.errors,1);
 assert.ok(r.findings.some(f=>f.status==='unverified'));
 pack.engines.Unity=['2020'];r=await run();
 assert.equal(r.results.extensions.summary.unsupported,1);
 pack.run='arbitrary.js';
 assert.equal((await run()).results.extensions.error,true);
});

test('failing rules cannot be hidden from the gate by a user-selected pack name',async t=>{
 for(const name of ['unverified','unmeasured']){
   const pack={version:1,name,checks:[{id:'move',path:'turns',op:'lte',value:30,title:'Long puzzle'}]};
   const r=await inspect(workspace(t),{modules:{extensions:{engine:'Unity',version:'6000.7',packs:[pack],observations:[{state:{turns:44}}]}}});
   assert.equal(r.results.extensions.summary.checks,1);
   assert.equal(r.gate.pass,false);
   assert.equal(r.gate.errors,1);
 }
});
