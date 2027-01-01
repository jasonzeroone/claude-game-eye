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
test('untested and unsupported release checks cannot be confused with passes',async t=>{
 const root=workspace(t);
 const plan={modules:{readiness:{folder:'dist',required:['game.js'],unsupported:['nativeInstaller']}}};
 mkdirSync(join(root,'dist'));writeFileSync(join(root,'dist/game.js'),'let a=1');
 const r=await inspect(root,plan);
 assert.equal(r.results.readiness.summary.unsupported,1);
 assert.ok(r.results.readiness.summary.untested>=1);
 assert.equal(r.gate.pass,false);
});

test('isolated offline portable installation replaces obsolete files, loads its own save and detects changed bytes',{skip:!process.env.GAME_EYE_LIBS},async t=>{
 const root=workspace(t);
 for(const folder of ['old','dist']){
  mkdirSync(join(root,folder));
  writeFileSync(join(root,folder,'index.html'),'<body data-ready="ok"><script>const k="demo";if(!localStorage.getItem(k))localStorage.setItem(k,"A");document.body.dataset.checkpoint=localStorage.getItem(k)</script>');
 }
 writeFileSync(join(root,'old/legacy.txt'),'old');
 const cfg={from:'old',to:'dist',entry:'index.html',saveKey:'demo',checkpoint:'after-update'};
 writeFileSync(join(root,'install.json'),JSON.stringify(cfg));
 const cmd=spawnSync(process.execPath,[join(studio,'portable.mjs'),'--root',root,'--plan','install.json','--allow-play'],{
   encoding:'utf8',env:{...process.env,NODE_PATH:process.env.GAME_EYE_LIBS}});
 assert.equal(cmd.status,0,cmd.stderr);
 const {receipt}=JSON.parse(cmd.stdout);
 const check=()=>inspect(root,{modules:{readiness:{folder:'dist',receipt}}});
 assert.equal((await check()).gate.pass,true);
 writeFileSync(join(root,'dist/other.txt'),'new');
 assert.equal((await check()).gate.pass,false);
 assert.ok(existsSync(join(root,'old/legacy.txt')));
});

test('release scans stream multi-block packages and preserve their SHA-256 file identity',async t=>{
 const root=workspace(t),large=Buffer.alloc(3*1024*1024+1,51);
 mkdirSync(join(root,'dist'));writeFileSync(join(root,'dist','game.data'),large);
 const {manifest}=await import('../plugins/game-eye/skills/game-eye/studio/readiness.mjs');
 const {workspaceContext,digest}=await import('../plugins/game-eye/skills/game-eye/studio/context.mjs');
 const data=manifest(workspaceContext(root),'dist');
 assert.deepEqual(data.entries,[['game.data',digest(large)]]);
});

test('shipping live bridge files and renamed sources with control flags fails release scans',async t=>{
 const root=workspace(t);mkdirSync(join(root,'dist'));
 for(const name of ['GameEyeLive.cs','GameEyeLivePawn.cs','GameEyeLive.h'])writeFileSync(join(root,'dist',name),'// file');
 writeFileSync(join(root,'dist','Bootstrap.cpp'),'auto flag = "-GameEyeDisposable";');
 const r=await inspect(root,{modules:{assets:{folder:'dist',release:true}}});
 assert.equal(r.gate.errors,4);
});

test('lab summaries distinguish pure simulations from physical measurements',async t=>{
 const report=await inspect(workspace(t),{modules:{labs:{web3:{}}}});
 assert.equal(report.results.labs.kind,'simulation');
});
