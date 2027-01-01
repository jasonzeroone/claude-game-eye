import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtempSync,writeFileSync,readFileSync,existsSync,rmSync,mkdirSync,readdirSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {inspect} from '../plugins/game-eye/skills/game-eye/studio/inspect.mjs';
import {workspaceContext} from '../plugins/game-eye/skills/game-eye/studio/context.mjs';
const studio=fileURLToPath(new URL('../plugins/game-eye/skills/game-eye/studio/',import.meta.url));
function fixture(t){
 const root=mkdtempSync(join(tmpdir(),'eye5-'));
 t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:6}));
 const put=(name,data)=>{const f=join(root,name);mkdirSync(dirname(f),{recursive:true});writeFileSync(f,typeof data==='string'?data:JSON.stringify(data))};
 return {root,ctx:workspaceContext(root),put,read:name=>JSON.parse(readFileSync(join(root,name),'utf8'))};
}
test('rehearse release hops, atomic interruption, rollback and stale cloud writes through a disposable serializer',async t=>{
 const {root,put,read}=fixture(t);
 put('old.json',{synthetic:true,version:1,data:{level:8,badges:['a','b'],bag:{arrows:90}}});
 const saves={fixtures:['old.json'],protected:['level','badges','bag'],releases:[
  {version:1},{version:2,rename:{bag:'inventory'}},{version:3,defaults:{milestones:[]}}]};
 const r=await inspect(root,{modules:{compatibility:saves}});
 const result=r.results.compatibility;
 assert.equal(result.kind,'simulation');
 assert.ok(result.summary.checks>=10);
 assert.equal(result.summary.migrations,2);
 assert.equal(result.summary.backwards,2);
 assert.ok(result.summary.staleWritesRejected>=2);
 assert.equal(result.findings.length,0);
 assert.ok(read('.eye/studio/'+r.id+'/compatibility/cases.json').cases.some(c=>c.kind==='truncated-write'));
 const {exerciseSaves}=await import('../plugins/game-eye/skills/game-eye/studio/development/compatibility.mjs');
 const actual=await exerciseSaves(saves,workspaceContext(root),{
  async run(c){return {version:c.to,data:{level:1,inventory:{},badges:[]}}}
 });
 assert.ok(actual.findings.some(f=>f.id.includes('lost')));
 assert.equal(actual.kind,'adapter');
});


test('requested save evidence cannot fall back to a simulated pass',async t=>{
 const {root,put}=fixture(t);
 const compatibility={observed:'results.json',fixtures:[{synthetic:true,version:1,data:{level:3}}],protected:['level'],releases:[{version:1},{version:2}]};
 for(const data of [null,{},[]]){
   put('results.json',data);
   const r=await inspect(root,{modules:{compatibility},gate:{required:['compatibility']}});
   assert.equal(r.gate.pass,false);
   assert.notEqual(r.results.compatibility.kind,'simulation');
 }
});
