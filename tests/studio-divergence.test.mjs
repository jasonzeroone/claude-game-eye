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
test('first divergent frame retains code mapping, omits values, and a shorter trace cannot pass',async t=>{
 const root=workspace(t);
 writeFileSync(join(root,'Combat.cs'),'class Combat {}');
 const input={before:[{frame:7,state:{hp:10}},{frame:8,state:{hp:9}}],after:[{frame:7,state:{hp:10}},{frame:8,state:{hp:0}}],
 links:{'state.hp':{file:'Combat.cs',line:1}}};
 const run=async()=> (await inspect(root,{modules:{divergence:input},gate:{blockUnverified:true}}));
 const r=await run();
 assert.equal(r.results.divergence.summary.firstFrame,8);
 assert.equal(r.findings[0].source,'Combat.cs');
 assert.equal(r.gate.pass,false);
 input.after.pop();
 assert.equal((await run()).findings[0].status,'unverified');
});
