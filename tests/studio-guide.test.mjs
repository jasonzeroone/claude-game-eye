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
import {definePack,inspectWith} from '../plugins/game-eye/skills/game-eye/studio/extensions.mjs';

test('the documented first project generates a runnable plan and requires the manual art review',async t=>{
 const root=workspace(t);
 const guide=readFileSync(join(studio,'development.md'),'utf8');
 const examples=[...guide.matchAll(/```(md|json)\r?\n([\s\S]*?)\r?\n```/g)].map(([,kind,value])=>kind==='md'?value:JSON.parse(value));
 const [brief,trace,plan]=examples;
 writeFileSync(join(root,'brief.md'),brief);
 writeFileSync(join(root,'route.json'),JSON.stringify(trace));
 const r=await inspect(root,plan);
 assert.equal(r.gate.pass,false);
 assert.equal(r.results.world.summary.verifiedLinks,1);
 assert.equal(r.results.experience.summary.tutorialCompletion,1);
 assert.equal(r.results.design.summary.passed,2);
 assert.equal(r.results.design.summary.untested,1);
 assert.ok(existsSync(join(root,'.eye/studio',r.id,'design/play-plan.json')));
 assert.deepEqual(r.findings.map(f=>f.status),['unverified']);
});

test('all shipped packs work through the JavaScript adapter and preserve missing observations',async()=>{
 const state={grounded:true,moves:29,laps:1,inventory:{weight:15},population:10,ammo:1};
 const capture=async()=>({engine:'Demo',version:'1',observations:[{state}]});
 for(const name of ['platformer','puzzle','racing','rpg','rts','shooter']){
  const pack=definePack(JSON.parse(readFileSync(join(studio,'packs',name+'.json'))));
  assert.equal((await inspectWith({capture},pack)).results[0].status,'passed');
  const missing=await inspectWith({capture:async()=>({...await capture(),observations:[{state:{}}]})},pack);
  assert.equal(missing.results[0].status,'untested');
 }
});
