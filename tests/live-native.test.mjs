import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {mkdirSync,writeFileSync,mkdtempSync,existsSync,readFileSync,copyFileSync} from 'node:fs';
import {rm} from 'node:fs/promises';
import {readLive,command,explore} from '../plugins/game-eye/skills/game-eye/studio/live/index.mjs';

const studio=fileURLToPath(new URL('../plugins/game-eye/skills/game-eye/studio/',import.meta.url));
const ue=process.env.GAME_EYE_LIVE_UE,unity=process.env.GAME_EYE_LIVE_UNITY;
function folder(t){
  const dir=mkdtempSync(join(process.env.GAME_EYE_LIVE_DIR??tmpdir(),'EyeLive-'));
  if(!process.env.GAME_EYE_LIVE_DIR)t.after(()=>rm(dir,{recursive:true,force:true,maxRetries:9,retryDelay:250}));
  return dir;
}
async function drive(file,args,root,log,engine){
  const child=spawn(file,args,{windowsHide:true,cwd:root,stdio:'ignore'});
  const done=new Promise(resolve=>child.once('close',resolve));
  try{
    await new Promise((resolve,reject)=>{
      child.once('error',reject);
      child.once('spawn',resolve);
    });
    await observe(child,root,log,engine);
  }finally{
    if(child.exitCode===null&&child.signalCode===null)child.kill();
    await done;
  }
}
async function observe(child,root,log,engine){
  const started=Date.now();
  let state;
  while(Date.now()-started<180000&&child.exitCode===null){
    await delay(150);
    try{state=readLive(root)}catch{continue}
    if(state.playing&&state.player&&state.frame>5)break;
  }
  assert.ok(state?.player&&state.playing,existsSync(log)?readFileSync(log,'utf8').slice(-2400):'Missing engine log');
  assert.equal(state.engine,engine);
  const opts={allowControl:true,session:state.session};
  const send=(op,extra)=>command(root,{op,...extra},opts);
  const enabled=await send('overlayOn');
  assert.equal(enabled.overlay,true);
  assert.equal((await send('arm')).armed,true);
  assert.equal((await send('disarm')).armed,false);
  if(engine==='Unity'&&process.env.GAME_EYE_LIVE_RENDER){
    await send('capture');
    const png=join(root,'.eye/live/preview.png');
    for(let i=0;!existsSync(png)&&i<60;i++)await delay(100);
    assert.equal(readFileSync(png).subarray(1,4).toString(),'PNG');
  }
  if(engine==='Unreal'||process.env.GAME_EYE_LIVE_RENDER){
    const pause=await send('pause');
    assert.equal(pause.paused,true);
    assert.equal((await send('resume')).paused,false);
  }
  const move=await send('step',{x:1,z:0,frames:28});
  assert.ok(move.frame>state.frame);
  assert.notDeepEqual(move.player,state.player);
  assert.ok(move.objects.length>0);
  const target=move.objects.find(o=>engine==='Unity'?o.name==='Pilot':o.kind==='DefaultPawn');
  assert.ok(target);
  assert.equal((await send('select',{id:target.id})).selected,target.id);
  if(engine==='Unreal'){
    await assert.rejects(send('step',{x:1,z:0,frames:1,jump:true}),/Invalid movement/);
    await assert.rejects(send('capture'),/Unavailable command/);
  }
  if(engine==='Unreal')await delay(500); // Let the free-moving template pawn decelerate.
  const to=readLive(root).player.slice();
  to[0]+=.5;
  const pilot=await explore(root,{goals:[{id:'marker',to,radius:.3}],profile:'competitive',budget:10,frames:8},opts);
  assert.equal(pilot.stop,'complete',pilot.recording);
  assert.ok(pilot.steps.length>0);
  console.log('Native goal',engine,pilot.stop,pilot.steps.length,pilot.recording);
  await send('overlayOff');
  await send('disarm');
  console.log(JSON.stringify({engine,frames:[state.frame,move.frame],from:state.player,to:move.player,objects:move.objects.length}));
  if(engine==='Unity'&&process.env.GAME_EYE_LIVE_RENDER){
    await send('arm');
    writeFileSync(join(root,'trigger-error'),'synthetic');
    let stopped;
    for(let i=0;i<60;i++){
      await delay(100);
      stopped=readLive(root);
      if(stopped.paused&&stopped.fault)break;
    }
    assert.ok(stopped.paused&&stopped.faultFrame>move.frame);
    console.log('Paused after injected error',stopped.faultFrame,stopped.frame);
  }
}

test('Unreal native live controls collect a fresh frame and actual post-action movement in standalone mode',{skip:!ue},async t=>{
  const folderPath=folder(t),source=join(folderPath,'Source'),out=join(folderPath,'Build');
  mkdirSync(join(source,'Content'),{recursive:true});
  const name='LiveTest.uproject';
  writeFileSync(join(source,name),'{"FileVersion":3,"EngineAssociation":"5.9"}');
  const prepare=spawnSync(process.execPath,[join(studio,'unreal/inspect.mjs'),'--prepare','--project',join(source,name),'--out',out],{encoding:'utf8'});
  assert.equal(prepare.status,0,prepare.stderr);
  const root=join(out,'Project'),project=join(root,name);
  assert.ok(existsSync(join(root,'Plugins/GameEye/Source/GameEye/Private/GameEyeLive.h')),'Live bridge must be staged with the development module');
  const tool=join(ue,'Binaries/DotNET/UnrealBuildTool/UnrealBuildTool.dll');
  const build=spawnSync(join(ue,'Binaries/ThirdParty/DotNet/10.0/win-x64/dotnet.exe'),
    [tool,'UnrealEditor','Win64','Development','-Project='+project,'-NoEngineChanges','-NoHotReload','-NoUBA','-WaitMutex','-MaxParallelActions=1','-Log='+join(out,'live-build.log')],
    {cwd:out,timeout:780000,windowsHide:true,encoding:'utf8'});
  assert.equal(build.status,0,build.error?.message||build.stdout.slice(-2200));
  const log=join(out,'live.log');
  await drive(join(ue,'Binaries/Win64/UnrealEditor-Cmd.exe'),
    [project,'/Engine/Maps/Templates/Template_Default','-game','-GameEyeLive','-GameEyeDisposable','-UseFixedTimeStep','-FPS=60','-NoGamepad',
      '-unattended','-NoP4','-nosplash','-NoSound','-nullrhi','-NoShaderCompile','-NoLiveCoding','-NoAnalytics','-NoCrashDialog',
      '-NoAssetRegistryCache','-DDC-ForceMemoryCache','-abslog='+log],root,log,'Unreal');
});

test('Unity native live Play Mode accepts only matching requests and produces measured movement',{skip:!unity},async t=>{
  const root=folder(t);
  for(const dir of ['ProjectSettings','Packages','Assets/Editor'])mkdirSync(join(root,dir),{recursive:true});
  const dependencies=Object.fromEntries(['physics','imgui','imageconversion','jsonserialize','screencapture']
    .map(name=>['com.unity.modules.'+name,'1.0.0']));
  writeFileSync(join(root,'ProjectSettings/ProjectVersion.txt'),'m_EditorVersion: 6000.7.0f1\n');
  writeFileSync(join(root,'Packages/manifest.json'),JSON.stringify({dependencies}));
  writeFileSync(join(root,'Assets/Editor/LiveFixture.cs'),`
using UnityEditor;
using UnityEngine;
[InitializeOnLoad] public static class LiveFixture {
  static LiveFixture() { EditorApplication.update+=Update; }
  public static void Start() {
    EditorApplication.delayCall+=()=>EditorApplication.delayCall+=()=>EditorApplication.isPlaying=true;
  }
  static void Update() {
    if(!Application.isPlaying || !EditorApplication.isPlaying)return;
    if(System.IO.File.Exists("trigger-error")){
        System.IO.File.Delete("trigger-error");
        Debug.LogError("Synthetic fixture error");
    }
    if(GameObject.Find("Pilot"))return;
    var camera=new GameObject("FixtureCamera") {tag="MainCamera"}.AddComponent<Camera>();
    camera.transform.position=new Vector3(0,0,-3);
    camera.clearFlags=CameraClearFlags.SolidColor;
    camera.backgroundColor=new Color(.09f,.23f,.31f);
    var light=new GameObject("Key").AddComponent<Light>();
    light.type=LightType.Directional;
    light.transform.rotation=Quaternion.Euler(30,40,0);
    var pilot = new GameObject("Pilot");
    pilot.AddComponent<CharacterController>();
    pilot.AddComponent<GameEyeLivePawn>();
    var child = GameObject.CreatePrimitive(PrimitiveType.Cube);
    child.GetComponent<Collider>().enabled=false;
    child.transform.SetParent(pilot.transform);
  }
}`);
  copyFileSync(join(studio,'live/Unity/GameEyeLivePawn.cs'),join(root,'Assets/GameEyeLivePawn.cs'));
  copyFileSync(join(studio,'live/Unity/GameEyeLive.cs'),join(root,'Assets/Editor/GameEyeLive.cs'));
  const log=join(root,'Editor.log');
  await drive(unity,['-projectPath',root,'-batchmode',process.env.GAME_EYE_LIVE_RENDER?'-force-d3d11':'-nographics','-GameEyeLive','-GameEyeDisposable',
    '-executeMethod','LiveFixture.Start','-logFile',log],root,log,'Unity');
});
