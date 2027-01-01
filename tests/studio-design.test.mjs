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
test('design checklist becomes executable gameplay goals and rules, with incomplete clauses held open',async t=>{
 const root=workspace(t);
 writeFileSync(join(root,'brief.md'),'# Dock\n- [ ] [intro] Reach tutorial.done == true within 5s\n- [x] [safety] Always hp >= 1\n- [ ] [mood] Make it engaging');
 writeFileSync(join(root,'trace.json'),JSON.stringify([{ms:0,state:{hp:10}},{ms:1000,state:{hp:0,tutorial:{done:true}}}]));
 const r=await inspect(root,{modules:{design:{document:'brief.md',trace:'trace.json',entry:'index.html'}}});
 const {requirements,summary}=r.results.design;
 assert.deepEqual(requirements.map(x=>x.status),['passed','failed','untested']);
 assert.equal(summary.failed,1);
 const plan=JSON.parse(readFileSync(join(root,'.eye/studio',r.id,'design/play-plan.json')));
 assert.equal(plan.modules.play.rules[0].id,'safety');
 assert.equal(plan.modules.play.goals[0].path,'tutorial.done');
 assert.equal(r.gate.pass,false);
});

test('a missing timed objective is untested even in a complete trace',async t=>{
 const root=workspace(t);
 writeFileSync(join(root,'brief.md'),'- Reach done == true within 5s');
 for(const end of [{}, {done:false},{done:true}]){
  const trace=[{ms:0,state:{done:false}},{ms:5000,state:end}];
  const result=await inspect(root,{modules:{design:{document:'brief.md',trace,complete:true}}});
  assert.equal(result.results.design.requirements[0].status,end.done===undefined?'untested':end.done?'passed':'failed');
 }
});
