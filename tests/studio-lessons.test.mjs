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
test('project memory recalls recurring risks, preserves failed checks and shares only opted-in anonymous guidance',async t=>{
 const root=workspace(t);
 writeFileSync(join(root,'PersonalGame.js'),'window.__eye = {};');
 const plan={name:'Private game',modules:{assets:{release:true}}};
 await inspect(root,plan);await inspect(root,plan);
 writeFileSync(join(root,'PersonalGame.js'),'const clean=true;');
 await inspect(root,plan);
 const call=(...args)=>spawnSync(process.execPath,[join(studio,'lessons.mjs'),'--root',root,...args],{encoding:'utf8'});
 assert.equal(call('export').status,2);
 const report=JSON.parse(call('review').stdout);
 assert.equal(report.history.length,3);
 assert.ok(report.issues.find(x=>x.observations===2&&x.resolutions===1));
 const {file}=JSON.parse(call('export','--allow-sharing').stdout);
 const text=readFileSync(join(root,file),'utf8');
 assert.doesNotMatch(text,/Private game|PersonalGame/);
 assert.match(text,/assets/);
 assert.equal(call('import','--file',file).status,2);
 assert.equal(call('import','--file',file,'--allow-sharing').status,0);
});
