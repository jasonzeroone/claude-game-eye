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
const command=(root,...args)=>spawnSync(process.execPath,[join(studio,'run.mjs'),...args,'--root',root],{encoding:'utf8'});
test('inspection command persists reports and task files even when checks fail',t=>{
 const root=workspace(t);
 writeFileSync(join(root,'game-eye.json'),JSON.stringify({modules:{assets:{release:true}}}));
 writeFileSync(join(root,'build.js'),'window.__gameEyePlay = {}');
 const cmd=command(root,'inspect');
 assert.equal(cmd.status,1,cmd.stderr);
 const result=JSON.parse(cmd.stdout);
 assert.equal(result.pass,false);
 for (const file of ['report.json','tasks.json','index.html'])assert.ok(existsSync(join(result.folder,file)));
 assert.equal(command(root,'inspect','--plan','../game-eye.json').status,2);
});

test('approved local edit reruns the same plan, stores a backup and rejects stale rollback',t=>{
 const root=workspace(t);
 mkdirSync(join(root,'dist'));
 const file='dist/game.js',find='window.__gameEyePlay = {};',replace='const healthy = true;';
 writeFileSync(join(root,file),find);
 writeFileSync(join(root,'game-eye.json'),JSON.stringify({modules:{assets:{release:true,folder:'dist'}}}));
 writeFileSync(join(root,'edit.json'),JSON.stringify({file,find,replace}));
 assert.equal(command(root,'apply','--patch','edit.json').status,2);
 const plan=JSON.parse(command(root,'preview','--patch','edit.json').stdout);
 const result=JSON.parse(command(root,'apply','--patch','edit.json','--approve',plan.approval).stdout);
 assert.equal(result.resolved,1);
 assert.ok(result.baseline&&result.pass);
 const undo=()=>command(root,'rollback','--backup',result.repair.backup,'--approve',result.repair.rollback);
 const history=()=>JSON.parse(spawnSync(process.execPath,[join(studio,'lessons.mjs'),'review','--root',root],{encoding:'utf8'}).stdout);
 assert.equal(history().repairs[0].outcome,'verified');
 assert.equal(undo().status,0);
 assert.equal(history().repairs[0].rolledBack,true);
 assert.equal(readFileSync(join(root,file),'utf8'),find);
 assert.equal(undo().status,2);
});

test('bundled inspection runs with Node alone and reports the expected demo warning',t=>{
 const folder=workspace(t);
 writeFileSync(join(folder,'game-eye.json'),readFileSync(join(studio,'example/game-eye.json')));
 const result=command(folder,'inspect');
 assert.equal(result.status,0,result.stderr+result.stdout);
 const summary=JSON.parse(result.stdout);
 assert.ok(summary.warnings>0);
 const r=JSON.parse(readFileSync(join(summary.folder,'report.json')));
 assert.equal(r.findings.find(f=>f.key==='balance:loot:Pearl').severity,'warning');
 assert.ok(r.results.analysis.artifacts.length);
});
