import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {mkdtempSync,readFileSync} from 'node:fs';
import {workspaceContext} from '../plugins/game-eye/skills/game-eye/studio/context.mjs';

const libs=process.env.GAME_EYE_LIBS;
const src=fileURLToPath(new URL('../plugins/game-eye/skills/game-eye/studio/engineering/starter/src/art/',import.meta.url));
const origin='http://127.0.0.1:44371/';
async function fixture(t){
  const {chromium}=createRequire(join(libs,'..','package.json'))('playwright');
  const browser=await chromium.launch({args:['--enable-unsafe-swiftshader','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
  t.after(()=>browser.close());
  const dir=mkdtempSync(join(workspaceContext(process.cwd()).directory('.eye/art56',true),'render-'));
  const page=await browser.newPage({viewport:{width:960,height:600},serviceWorkers:'block'});
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text())});
  await page.route('**/*',route=>{
    const url=route.request().url();
    if(url===origin)return route.fulfill({contentType:'text/html',body:'<style>body{margin:0}</style><canvas width="960" height="600"></canvas>'});
    if(!url.startsWith(origin))return route.abort();
    const file=url.slice(origin.length);
    const path=/^three\.(module|core)\.js$/.test(file)?join(libs,'three/build',file):/^[a-z0-9-]+\.mjs$/.test(file)?join(src,file):null;
    if(path)return route.fulfill({contentType:'text/javascript',body:readFileSync(path)});
    return route.fulfill({status:204,body:''});
  });
  await page.goto(origin);
  return {page,dir,errors};
}
const scene={
  time:1.5,seed:7,player:{id:'hero',state:'move',x:-3,y:2,z:0,fx:1,fy:0,vx:2,vy:0,hp:6,maxHp:8,radius:.36,hurtRadius:.30,attackRadius:1.05},
  obstacles:[{id:'tower',x:0,y:0,w:2,h:1.6,height:3},{id:'pier',x:-5,y:-3,w:2,h:1.4,height:1.3}],
  enemies:[{id:'guard',state:'windup',x:2,y:1,z:0,fx:-1,fy:0,vx:0,vy:0,hp:5,maxHp:6,radius:.34,attackRadius:1.1}],
  pickups:[{id:'key',x:-1,y:-3,z:0,radius:.24}],exit:{x:4,y:-2},pools:{projectiles:0,particles:0},
  camera:{x:0,y:0,shake:0},projectiles:[],particles:[]
};
test('the projected foot position governs occlusion, the jump changes only height and the debug overlay changes pixels',
 {skip:!libs},async t=>{
  const {page,dir,errors}=await fixture(t);
  const result=await page.evaluate(async scene=>{
    const {createView}=await import('./view.mjs');
    const canvas=document.querySelector('canvas'),view=createView(canvas,'2d');
    scene.player.y=-1;
    const behind=view.draw(scene);
    scene.player.y=2;
    const front=view.draw(scene);
    const jump=view.project(-3,2,1);
    const normal=canvas.toDataURL();
    const debug=view.draw(scene,{debug:true,fps:60,dt:1/60});
    const changes=normal!==canvas.toDataURL();
    view.draw(scene);
    const clean=normal===canvas.toDataURL();
    view.dispose();
    return {behind,front,jump,debug,changes,clean};
  },scene);
  assert.ok(result.behind.order.indexOf('hero')<result.behind.order.indexOf('tower'));
  assert.ok(result.front.order.indexOf('hero')>result.front.order.indexOf('tower'));
  assert.ok(result.jump.y<result.front.player.y);
  assert.equal(result.debug.debug,true);
  assert.equal(result.changes,true);
  assert.equal(result.clean,true);
  assert.deepEqual(errors,[]);
  await page.screenshot({path:join(dir,'arena.png')});
});

test('Three.js renders depth-tested rig sockets, fades obstructions, batches repeated props and returns a camera-relative overlay',
 {skip:!libs,timeout:30000},async t=>{
  const {page,dir,errors}=await fixture(t);
  const result=await page.evaluate(async scene=>{
    const {createView}=await import('./view.mjs');
    const THREE=await import('./three.module.js');
    const view=createView(document.querySelector('canvas'),'3d',THREE);
    scene.player.x=0;scene.player.y=-1.5;
    const hidden=view.draw(scene,{debug:true,fps:60,dt:1/60});
    scene.player.x=-3;scene.player.y=2;
    const visible=view.draw(scene,{visual:{color:'#5abda7',sockets:{socket_head:'hood',socket_hand_R:'staff',socket_back:'pack'}}});
    for(let i=0;i<30;i++)scene.obstacles.push({...scene.obstacles[1],id:'extra'+i});
    const batch=view.draw(scene);
    const up=view.project(-3,2,1);
    view.draw({...scene,obstacles:scene.obstacles.slice(0,2)});
    window.testView=view;
    return {visible,hidden,batch,up};
  },scene);
  assert.ok(result.hidden.occluded.includes('tower'));
  assert.equal(result.visible.occluded.length,0);
  assert.ok(result.visible.drawCalls>0&&result.batch.drawCalls<=result.visible.drawCalls+4);
  assert.ok(result.up.y<result.visible.player.y);
  await page.screenshot({path:join(dir,'3d.png')});
  await page.evaluate(()=>window.testView.dispose());
  assert.deepEqual(errors,[]);
});

test('effects use the listener position, cap overlapping sounds and mute on demand in a real offline audio graph',
 {skip:!libs},async t=>{
  const {page,errors}=await fixture(t);
  const result=await page.evaluate(async()=>{
    const {createAudio,MAX_HEARING_DISTANCE}=await import('./audio.mjs');
    const context=new OfflineAudioContext(2,24000,24000);
    const audio=createAudio({context,seed:13,voicesPerEffect:2});
    await audio.unlock();
    const listener={x:3,y:2},source={x:0,y:2};
    const a=audio.play('pickup',source,listener),b=audio.play('pickup',source,listener);
    const full=audio.play('pickup',source,listener);
    const distant=audio.play('hit',{x:MAX_HEARING_DISTANCE,y:0},{x:0,y:0});
    const active=['jump','click','hit','explosion'].map(kind=>audio.play(kind,source,listener));
    audio.mute(true);
    const muted=audio.play('explosion',source,listener);
    audio.mute(false);
    const rendered=await context.startRendering();
    const channels=[0,1].map(i=>rendered.getChannelData(i).reduce((s,v)=>s+Math.abs(v),0));
    audio.dispose();
    return {a,b,full,distant,muted,active,channels};
  });
  assert.ok(result.channels[0]>result.channels[1]&&result.channels[1]>0);
  assert.ok(result.a.pan<0&&result.a.gain>0&&result.a.gain<1);
  assert.ok(result.active.every(x=>x&&x.gain>0));
  assert.notEqual(result.a.pitch,result.b.pitch);
  assert.ok(Math.abs(result.b.pitch-1)>=.05&&Math.abs(result.b.pitch-1)<=.1);
  assert.equal(result.full,null);
  assert.equal(result.distant,null);
  assert.equal(result.muted,null);
  assert.deepEqual(errors,[]);
});

test('a grounded player remains inside the camera bounds at all four navigable corners',
 {skip:!libs},async t=>{
  const {page,errors}=await fixture(t);
  const samples=await page.evaluate(async scene=>{
    const {createView}=await import('./view.mjs');
    const THREE=await import('./three.module.js');
    const samples=[];
    for(const mode of ['2d','3d']){
      const canvas=document.createElement('canvas');canvas.width=960;canvas.height=600;
      const view=createView(canvas,mode,THREE);
      for(const x of [-9.64,9.64])for(const y of [-9.64,9.64]){
        Object.assign(scene.player,{x,y});
        Object.assign(scene.camera,{x,y});
        const {player}=view.draw(scene);
        samples.push({mode,feet:player,crown:view.project(x,y,1.6)});
      }
      view.dispose();
    }
    return samples;
  },scene);
  for(const sample of samples){
    assert.ok(sample.crown.y>=8&&sample.feet.y<=592,JSON.stringify(sample));
    assert.ok(sample.feet.x>=25&&sample.feet.x<=935,JSON.stringify(sample));
  }
  assert.deepEqual(errors,[]);
});

test('the flat camera reveals a player under a foreground pillar and restores the normal layer after crossing',
 {skip:!libs},async t=>{
  const {page,errors}=await fixture(t);
  const result=await page.evaluate(async scene=>{
    const {createView}=await import('./view.mjs');
    const view=createView(document.querySelector('canvas'),'2d');
    Object.assign(scene.player,{x:0,y:-1.6});
    const behind=view.draw(scene);
    scene.player.y=1.6;
    const front=view.draw(scene);
    view.dispose();
    return {behind,front};
  },scene);
  assert.deepEqual(result.behind.occluded,['tower']);
  assert.deepEqual(result.front.occluded,[]);
  assert.deepEqual(errors,[]);
});
