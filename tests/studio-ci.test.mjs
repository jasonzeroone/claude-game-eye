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
test('workflow checks run a local Studio plan without write permissions or publication',t=>{
 const root=workspace(t);
 const yml=readFileSync(join(studio,'ci/game-eye.yml'),'utf8');
 assert.match(yml,/pull_request:/);
 assert.match(yml,/contents: read/);
 assert.doesNotMatch(yml,/pull_request_target|secrets\.|--allow-play|upload-artifact|contents: write/);
 const summary=join(root,'summary.md');
 const invoke=()=>spawnSync(process.execPath,[join(studio,'ci/check.mjs'),root],{
   env:{...process.env,GITHUB_STEP_SUMMARY:summary},encoding:'utf8'});
 writeFileSync(join(root,'game-eye.json'),JSON.stringify({name:'::unsafe::',modules:{network:{loss:1,reconcile:false}}}));
 assert.equal(invoke().status,1);
 assert.doesNotMatch(readFileSync(summary,'utf8'),/unsafe/);
 assert.match(readFileSync(summary,'utf8'),/1 error/);
 writeFileSync(join(root,'game-eye.json'),JSON.stringify({modules:{network:{clients:4}}}));
 assert.equal(invoke().status,0);
});
