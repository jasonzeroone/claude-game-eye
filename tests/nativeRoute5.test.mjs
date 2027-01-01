import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtempSync,writeFileSync,readFileSync,existsSync,rmSync,mkdirSync,readdirSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {inspect} from '../plugins/game-eye/skills/game-eye/studio/inspect.mjs';
import {workspaceContext} from '../plugins/game-eye/skills/game-eye/studio/context.mjs';
const studio=fileURLToPath(new URL('../plugins/game-eye/skills/game-eye/studio/',import.meta.url));
function fixture(t){
 const root=mkdtempSync(join(tmpdir(),'eye5-'));
 t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:6}));
 const put=(name,data)=>{const f=join(root,name);mkdirSync(dirname(f),{recursive:true});writeFileSync(f,typeof data==='string'?data:JSON.stringify(data))};
 return {root,ctx:workspaceContext(root),put,read:name=>JSON.parse(readFileSync(join(root,name),'utf8'))};
}

import {unlinkSync} from 'node:fs';
test('native movement minimization resets disposable stages and replays acknowledged commands on both engine protocols',async t=>{
 const {root,put}=fixture(t);
 const {nativeGame}=await import('../plugins/game-eye/skills/game-eye/studio/development/native.mjs');
 const {minimize}=await import('../plugins/game-eye/skills/game-eye/studio/development/route.mjs');
 const file=join(root,'.eye/live/command.json');
 for(const engine of ['Unity','Unreal']){
  const state={engine,session:'7'.repeat(32),frame:1,playing:true,paused:false,disposable:true,player:[0,0,0],objects:[]};
  const publish=()=>put('.eye/live/state.json',{...state,updated:Date.now()});
  publish();
  const interval=setInterval(()=>{
   if(!existsSync(file))return;
   const packet=JSON.parse(readFileSync(file));unlinkSync(file);
   state.player[0]+=packet.x;
   state.frame++;
   state.lastRequest=packet.request;
   publish();
  },10);
  try{
   const reset=async seed=>{state.player=[0,0,0];state.frame++;publish()};
   const actions={jump:{x:0,z:0,frames:1,jump:true},right:{x:1,z:0,frames:1}};
   assert.throws(()=>nativeGame(root,{actions,reset}),/allow-control/);
   const game=nativeGame(root,{engine,session:state.session,actions,reset,allowControl:true});
   const result=await minimize(game,{name:'run',steps:[{kind:'action',id:'jump'},{kind:'action',id:'right',expect:[{path:'player.x',value:2}]}]});
   assert.equal(result.reproduced,true);
   assert.equal(result.route.steps.length,1);
   state.disposable=false;publish();
   await assert.rejects(game.reset(5),/disposable/);
  }finally{clearInterval(interval)}
 }
});
