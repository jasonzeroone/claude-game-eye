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
test('experience report correlates stalls, menu loops, difficult objectives and explicitly consented feedback',async t=>{
 const root=workspace(t);
 const events=['A','B','A','B','A','B','A'].map((area,i)=>({area,ms:i*20000,action:'try',failed:i>1,objective:'learn',done:i===6}));
 const config={sessions:[events],feedback:[{objective:'learn',rating:1}]};
 const run=async()=> (await inspect(root,{modules:{experience:config}})).results.experience;
 assert.equal((await run()).error,true);
 config.feedback[0].consent=true;
 const r=await run();
 assert.equal(r.objectives[0].medianSeconds,120);
 assert.equal(r.objectives[0].feedback,1);
 for(const id of ['menu','difficulty','repetition','delay'])assert.ok(r.findings.some(f=>f.id.startsWith(id)),id);
});
