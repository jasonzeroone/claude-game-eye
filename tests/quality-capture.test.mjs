import assert from 'node:assert/strict';
import {test} from 'node:test';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {mkdtempSync,writeFileSync,readFileSync,rmSync,mkdirSync,existsSync} from 'node:fs';
import {createRequire} from 'node:module';
import {analyze} from '../plugins/game-eye/skills/game-eye/studio/quality/index.mjs';
import {workspaceContext} from '../plugins/game-eye/skills/game-eye/studio/context.mjs';

const capture=fileURLToPath(new URL('../plugins/game-eye/skills/game-eye/studio/quality/capture.mjs',import.meta.url));
const project=process.env.GAME_EYE_TEST_PROJECT;
const invoke=(root,...args)=>spawnSync(process.execPath,[capture,'--root',root,'--plan','shots.json',...args],{encoding:'utf8',timeout:30000});
function folder(t){
 const root=mkdtempSync(join(tmpdir(),'quality-lab-'));
 t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:3}));
 return root;
}
test('capture refuses to launch a project without explicit local play permission',t=>{
 const root=folder(t);
 assert.match(invoke(root).stderr,/allow-play/);
 assert.equal(existsSync(join(root,'.eye')),false);
});

test('real browser captures a measured timing interval and ordered PNGs for passive review',{skip:!project},async t=>{
 const root=folder(t);
 const ctx=workspaceContext(root);
 mkdirSync(join(root,'node_modules/playwright'),{recursive:true});
 const path=createRequire(join(project,'package.json')).resolve('playwright');
 writeFileSync(join(root,'node_modules/playwright/index.js'),'module.exports=require('+JSON.stringify(path)+')');
 mkdirSync(join(root,'game'));
 writeFileSync(join(root,'game/index.html'),readFileSync(new URL('../plugins/game-eye/skills/game-eye/studio/play/demo/index.html',import.meta.url)));
 writeFileSync(join(root,'shots.json'),JSON.stringify({entry:'game/index.html',device:'test',settings:'default',actions:['learn','equip','signal'],samples:30}));
 const p=invoke(root,'--allow-play');
 assert.equal(p.status,0,p.stderr);
 const {file}=JSON.parse(p.stdout);
 const result=await analyze({file},ctx);
 assert.equal(result.summary.shots,4);
 assert.equal(result.summary.profiledFrames,30);
 assert.ok(result.summary.p95FrameMs>0);
 await assert.rejects(analyze({file,beforeFile:file},ctx),/distinct/);
});
