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
import {network} from '../plugins/game-eye/skills/game-eye/studio/simulation.mjs';
test('seeded lobby recovers from a disconnect, and lost updates without reconciliation are visible',()=>{
 const inputs={clients:5,teamSize:2,ticks:60,latencyMs:70,loss:.2,disconnect:{client:1,at:5,duration:15},seed:4};
 const connected=network(inputs);
 assert.equal(connected.summary.matches,2);
 assert.equal(connected.summary.waiting,1);
 assert.ok(connected.summary.lost>0&&connected.summary.reconnects===1);
 assert.equal(connected.summary.divergent,0);
 const bad=network({...inputs,reconcile:false,loss:1});
 assert.ok(bad.summary.divergent>0 && bad.findings.some(f=>f.id==='sync'));
});

test('isolated save exercise recovers checkpoint, rejects conflicts and catches item and progression loss', async()=>{
 const {saves}=await import('../plugins/game-eye/skills/game-eye/studio/simulation.mjs');
 const save={version:1,level:7,inventory:[{id:'sword',count:1}],checkpoint:'town'};
 const result=saves({fixture:save,migrations:[{from:1,to:2,rename:{level:'rank'}}],after:{version:2,rank:3,inventory:[{id:'sword',count:2}]}});
 assert.equal(result.summary.recovered,2);
 assert.equal(result.summary.staleWriteRejected,true);
 assert.equal(result.summary.targetVersion,2);
 assert.deepEqual(result.findings.map(x=>x.id).sort(),['checkpoint','inventory','progress']);
 assert.equal(save.level,7);
 assert.throws(()=>saves({fixture:save,migrations:[{from:1,to:2,rename:{level:'__proto__'}}]}));
});

test('recorded co-op state compares structured values and rejects incomplete data',()=>{
 assert.ok(!network({observations:[{tick:12,clientState:{x:3,y:4},serverState:{y:4,x:3}}]}).findings.length);
 assert.throws(()=>network({observations:[{tick:12}]}));
});
