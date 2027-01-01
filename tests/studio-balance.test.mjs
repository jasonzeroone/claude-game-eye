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
import {analyze} from '../plugins/game-eye/skills/game-eye/studio/balance.mjs';
test('compare strategies, loot odds, production, crafting and upgrade pacing with the same seed',()=>{
 const input={seed:12,trials:200,days:14,units:[{name:'Knight',hp:60,attack:20},{name:'Recruit',hp:8,attack:1}],
 enemies:[{name:'Boar',hp:10,attack:9}],loot:[{name:'Gem',weight:1,expected:0.8},{name:'Stone',weight:3}],
 recipes:[{from:'ore',to:'bar',cost:2,yield:1},{from:'bar',to:'ore',cost:1,yield:3}],
 profiles:[{name:'casual',income:2,drain:1,upgrades:[4,50]},{name:'busy',income:8,drain:0,upgrades:[4,50]}]};
 const r=analyze(input);
 assert.deepEqual(r,analyze(input));
 assert.deepEqual(r.combat.map(c=>c.winRate),[1,0]);
 assert.deepEqual(r.profiles.map(p=>p.completed),[1,2]);
 assert.equal(r.loot[0].probability,0.25);
 for(const key of ['loop','loot','progress','balance'])assert.ok(r.findings.some(f=>f.id.startsWith(key)));
 assert.throws(()=>analyze({...input,trials:9e10}));
});
