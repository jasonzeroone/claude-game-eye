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
const cli=join(studio,'isolate.mjs');
function invoke(root,...args){return spawnSync(process.execPath,[cli,'--root',root,...args],{encoding:'utf8'})}
test('history isolates first failing tracked replay even if a later revision fixed it without switching branches',t=>{
 const root=workspace(t);
 const git=(...args)=>{
   const result=spawnSync('git',['-C',root,'-c','user.name=Fixture','-c','user.email=fixture@example.invalid','-c','commit.gpgsign=false',...args],{encoding:'utf8'});
   assert.equal(result.status,0,result.stderr);
   return result.stdout.trim();
 };
 git('init','-q');
 const commits=[1,0,1].map(hp=>{
   writeFileSync(join(root,'route.json'),JSON.stringify([{state:{hp}}]));
   git('add','route.json');git('commit','-qm','test fixture');
   return git('rev-parse','HEAD');
 });
 const result=invoke(root,'history','--trace','route.json','--start',commits[0],'--end',commits[2]);
 assert.equal(result.status,0,result.stderr);
 assert.equal(JSON.parse(result.stdout).firstBad,commits[1]);
 assert.equal(git('rev-parse','HEAD'),commits[2]);
});

test('trial variants run in independent file trees, rank measured fixes and leave original sources untouched',t=>{
 const root=workspace(t);
 writeFileSync(join(root,'game.js'),'window.__eye = {};');
 const cfg={files:['game.js'],plan:{modules:{assets:{release:true}}},candidates:[
  {file:'game.js',find:'{}',replace:'null'},
  {file:'game.js',find:'window.__eye',replace:'const detached'}]};
 writeFileSync(join(root,'trial.json'),JSON.stringify(cfg));
 const r=invoke(root,'trial','--config','trial.json');
 assert.equal(r.status,0,r.stderr);
 const data=JSON.parse(r.stdout);
 assert.equal(data.ranked[0].candidate,2);
 assert.equal(data.ranked[0].cleared,1);
 assert.equal(data.ranked[1].pass,false);
 assert.equal(readFileSync(join(root,'game.js'),'utf8'),'window.__eye = {};');
});
