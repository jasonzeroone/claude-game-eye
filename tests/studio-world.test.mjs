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
test('world exploration routes through tested doors and stairs, flags trapped and untested areas, holes and resource imbalance',async t=>{
 const root=workspace(t);
 const world={nodes:[{id:'Red',pos:[0,0,0],spawn:true},{id:'Gate',pos:[2,0,0]},{id:'Blue',pos:[6,0,0],spawn:true},
   {id:'Ore',pos:[0,1,2],resource:'iron'},{id:'Pit',pos:[0,-2,4],hole:true},{id:'Upper',pos:[1,10,3]}],
  links:[{from:'Red',to:'Gate',type:'door',passed:true},{from:'Gate',to:'Blue',type:'bridge',passed:true},
   {from:'Red',to:'Ore',type:'stairs',passed:true},{from:'Ore',to:'Pit',type:'portal',passed:true,oneWay:true},
   {from:'Red',to:'Upper',type:'elevator',passed:null}]};
 const r=await inspect(root,{modules:{world}});
 const result=r.results.world;
 assert.deepEqual(result.routes.Red.Ore,['Red','Ore']);
 assert.ok(result.summary.reached===5);
 for(const key of ['trap.Pit','hole.Pit','unverified.link','fairness.iron'])assert.ok(result.findings.some(f=>f.id.startsWith(key)),key);
 assert.ok(existsSync(join(root,'.eye/studio',r.id,'world/world.json')));
});

test('required collision checks distinguish absent, negative, invalid and positive probes',async t=>{
 for(const collision of [undefined,false,'yes',true]){
  const world={nodes:[{id:'Start',pos:[0,0,0],spawn:true,requireCollision:true,collision}],links:[]};
  const report=await inspect(workspace(t),{modules:{world},gate:{blockUnverified:true}});
  assert.equal(report.gate.pass,collision===true);
  if(collision===undefined)assert.equal(report.findings[0].status,'unverified');
  if(collision==='yes')assert.equal(report.results.world.error,true);
 }
});
