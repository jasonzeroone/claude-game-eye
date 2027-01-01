import { basename, join, delimiter } from 'node:path';
import { existsSync, readdirSync, statSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { workspaceContext, readJSON, redact, digest } from '../context.mjs';
import { detect, normalize } from '../adapters/index.mjs';
import { adaptNative } from '../analysis/native.mjs';
import { command, readLive } from '../live/index.mjs';
import { reports } from '../inspect.mjs';
import { jobs } from './jobs.mjs';
import { randomUUID } from 'node:crypto';
import { routes,setup,loadRoute,saveRoute } from '../development/scenarios.mjs';
import { renameSync, writeFileSync } from 'node:fs';

// Discover standard install locations only. No engine or project executable runs.
export function installations() {
  const locations=[];
  function add(engine,version,exe) {
    if(existsSync(exe))locations.push({engine,version});
  }
  function folders(root) {
    try {return readdirSync(root,{withFileTypes:true}).filter(e=>e.isDirectory()).map(e=>e.name).slice(0,100)}
    catch{return []}
  }
  for(const base of [process.env.ProgramFiles,'/Applications',join(homedir(),'Applications')].filter(Boolean)){
    const unity=join(base,'Unity','Hub','Editor');
    for(const v of folders(unity))for(const exe of ['Editor/Unity.exe','Editor/Unity','Unity.app/Contents/MacOS/Unity'])
      add('Unity',v,join(unity,v,exe));
    const epic=join(base,'Epic Games');
    for(const v of folders(epic).filter(s=>s.startsWith('UE_')))for(const exe of ['Win64/UnrealEditor.exe','Mac/UnrealEditor.app'])
      add('Unreal',v.slice(3),join(epic,v,'Engine/Binaries',exe));
    add('Godot','',join(base,'Godot.app/Contents/MacOS/Godot'));
  }
  for(const path of (process.env.PATH??'').split(delimiter).filter(Boolean).slice(0,200)){
    if(!/^(?:[a-z]:[\\/]|\/[^/])/i.test(path))continue;
    for(const name of ['godot','godot4','Godot.exe','Godot4.exe'])add('Godot','',join(path,name));
  }
  if(process.env.GAME_EYE_GODOT)add('Godot','',process.env.GAME_EYE_GODOT);
  const grouped=new Map(locations.map(row=>[row.engine+row.version,row]));
  return [...grouped.values()].map(row=>redact(row));
}

function config(ctx) {
  if(!existsSync(join(ctx.root,'game-eye.json')))return null;
  return readJSON(ctx.resolveFile('game-eye.json'));
}

function projectView(ctx) {
  let plan,error,engines=[];
  try{engines=detect(ctx.root)}
  catch{error='Could not read the project manifest. Check package.json and refresh.'}
  try{plan=config(ctx)}
  catch{error='Cannot read game-eye.json. Repair the plan and refresh.'}
  const modules=Object.keys(plan?.modules??{});
  if(!error&&!modules.length)error='Add inspection modules to game-eye.json and refresh to enable checks.';
  return {name:redact(String(plan?.name||basename(ctx.root)).slice(0,100)),engines,error,modules,
    planId:error?null:digest(JSON.stringify(plan))};
}

const vector=v=>Array.isArray(v)&&v.length===3&&v.every(n=>Number.isFinite(n)&&Math.abs(n)<1e10);
function sceneOf(input={}) {
  const objects=(input.objects??input.world?.objects??[]).filter(o=>vector(o.center)&&vector(o.size)).slice(0,2000)
    .map(({id,name,center,size,kind,issues,parent,variables,triangles,materialMissing,flagged})=>({
      flagged:flagged===true,
      id:String(id),name:String(name??id),center,size,kind,parent,triangles,materialMissing,
      issues:Array.isArray(issues)?issues.slice(0,20).map(String):[],
      variables:(Array.isArray(variables)?variables:[]).slice(0,40)
        .filter(v=>!/(auth|token|secret|cookie|wallet|pass|private|key)/i.test(v.name))
        .map(v=>({name:String(v.name).slice(0,64),value:String(v.value).slice(0,120)})),
    }));
  const frames=(input.frames??[]).slice(-300).map(({frameMs,cpuMs,gpuMs,allocatedMB})=>({frameMs,cpuMs,gpuMs,allocatedMB}));
  return redact({objects,frames,engine:input.engine});
}

function capture(ctx,report) {
  const path=report&&'.eye/studio/'+report.id+'/world/world.json';
  if(path&&existsSync(join(ctx.root,path))){
    const map=readJSON(ctx.resolveFile(path));
    const scene=sceneOf(map);
    const ids=new Set(scene.objects.map(o=>o.id));
    const links=(map.links??[]).filter(link=>ids.has(link.from)&&ids.has(link.to)).slice(0,6000)
      .map(({from,to,passed,oneWay})=>({from,to,passed,oneWay}));
    return {...scene,links,run:report.id};
  }
  const {analysis,adapter,unreal}=config(ctx)?.modules??{};
  if(adapter)return sceneOf(normalize(readJSON(ctx.resolveFile(adapter.snapshot))));
  let source=analysis??{};
  if(!source.world?.objects&&!source.editor&&!source.unreal&&unreal?.capture)source={unreal:unreal.capture};
  if(source.editor||source.unreal){
    source=adaptNative(source,{read:name=>readFileSync(ctx.resolveFile(name)),summary:{},limitations:[],issue(){}});
  }
  return sceneOf(source);
}

function poll(ctx){
  try{
    const live=readLive(ctx.root);
    let preview;
    try{
      const path=ctx.resolveFile('.eye/live/preview.png');
      const stat=statSync(path);
      // A screenshot may be older than the live geometry. Only display a recent capture.
      if(stat.nlink===1&&stat.size<=8*1024*1024&&Math.abs(stat.mtimeMs-Date.now())<5000){
        preview=Math.round(stat.mtimeMs);
      }
    }catch{}
    return {live,preview};
  }catch(error){
    return {live:null,message:error.code==='ENOENT'?'Editor offline':'Stale or invalid editor capture'};
  }
}

function recording(r){
  return r.results.play?.artifacts?.find(a=>/^play-[a-zA-Z0-9]{6}\/play\.webm$/.test(a.path))?.path;
}

const stages=['Open','Working','Review','Done'];
function triage(ctx,report,change) {
  if(!report)return {};
  const path='.eye/app/'+report.id+'.json';
  const values=new Map();
  if(existsSync(join(ctx.root,path))){
    for(const [key,stage] of Object.entries(readJSON(ctx.resolveFile(path))))
      if(stages.includes(stage))values.set(key,stage);
  }
  if(change){
    if(!report.findings.some(f=>f.key===change.key)||!stages.includes(change.stage))throw Error('Invalid task');
    const tmp=join(ctx.directory('.eye/app',true),randomUUID()+'.json');
    values.set(change.key,change.stage);
    writeFileSync(tmp,JSON.stringify(Object.fromEntries(values)),{flag:'wx',mode:0o600});
    renameSync(tmp,join(ctx.root,path));
  }
  return Object.fromEntries(values);
}

function clip(report){
  if(!report)return null;
  const {id,name,created,findings,gate}=report;
  return redact({id,name,created,gate,findings:findings.slice(0,1000),count:findings.length,
    session:report.results.live?.measurements?.session,recording:!!recording(report),
    limits:Object.values(report.results).flatMap(m=>m.limitations??[]).slice(0,50)});
}

export function workspace(roots,options={}) {
  if(!roots.length||roots.length>32)throw Error('Choose 1 to 32 project folders');
  const projects=roots.map(workspaceContext);
  if(new Set(projects.map(p=>p.root)).size!==projects.length)throw Error('Duplicate project folder');
  const installed=installations();
  const runners=projects.map(ctx=>jobs(ctx,options));
  const replays=new Map();
  let closed=false;
  return {
    async request(input) {
      const {project,type,run}=input;
      if(type==='list')return {projects:projects.map(projectView),installed,
        allowControl:!!options.allowControl,allowPlay:!!options.allowPlay};
      if(!Number.isInteger(project)||!projects[project])throw Error('Unknown project');
      const ctx=projects[project];
      if(type==='setup'){setup(ctx,input.confirm);return projectView(ctx)}
      if(type==='routes')return routes(ctx);
      if(type==='loadRoute')return loadRoute(ctx,input.file);
      if(type==='saveRoute')return saveRoute(ctx,input.route);
      if(type==='stopReplay'){
        const controller=replays.get(project);
        controller?.abort();
        return {stopping:!!controller};
      }
      if(type==='replay'){
        if(!options.allowPlay||input.play!==true)throw Error('Use --allow-play and confirm the disposable build.');
        if(closed)throw Error('Workspace closed');
        if(replays.has(project))throw Error('A replay is already running for this project');
        const controller=new AbortController();
        const {signal}=controller;
        replays.set(project,controller);
        try{
          const {replay}=await import('../development/replay.mjs');
          if(signal.aborted)return {stopped:true};
          const result=await replay(ctx,{entry:input.entry,routes:[input.route]},
            {allowPlay:true,chromium:options.chromium,signal});
          return signal.aborted?{stopped:true}:result;
        }catch(err){
          if(signal.aborted&&err.name==='AbortError')return {stopped:true};
          throw err;
        }finally{replays.delete(project)}
      }
      if(['start','stop','status','schedule'].includes(type))return runners[project][type](input);
      if(type==='poll')return {...poll(ctx),status:runners[project].status()};
      if(type==='control'){
        const {op,id,session}=input;
        if(!options.allowControl||!session||!['select','pause','resume','arm','disarm','capture','overlayOn','overlayOff'].includes(op))
          throw Error('Unsupported or disabled control');
        await command(ctx.root,{op,id},{allowControl:true,session});
        return poll(ctx);
      }
      if(type==='triage'){
        const report=reports(ctx).find(r=>r.id===run);
        if(!report)throw Error('Run not found');
        return triage(ctx,report,input);
      }
      if(type==='view') {
        const all=reports(ctx);
        const report=run?all.find(r=>r.id===run):all[0];
        if(run&&!report)throw Error('Run not found');
        let scene;
        try{
          scene=capture(ctx,report);
          for(const key of ['endurance','quality']){
            const frames=report?.results[key]?.recentTimings;
            if(!Array.isArray(frames)||!frames.length)continue;
            scene.frames=sceneOf({frames}).frames;
            scene.frameSource=key;
            break;
          }
        }catch{scene={...sceneOf(),error:'Scene unavailable. Check the current plan and captures.'}}
        return {plan:projectView(ctx),scene,report:clip(report),triage:triage(ctx,report),
          history:all.slice(0,100).map(r=>({id:r.id,name:r.name,...r.history[0],recording:!!recording(r)}))};
      }
      throw Error('Unknown action');
    },
    media(project,run) {
      if(!Number.isInteger(project)||!projects[project])throw Error('Unknown project');
      const ctx=projects[project];
      let file;
      if(run==='preview'&&poll(ctx).preview)file=ctx.resolveFile('.eye/live/preview.png');
      else {
        const r=reports(ctx).find(r=>r.id===run);
        if(!r||!recording(r))throw Error('Recording unavailable');
        file=ctx.resolveFile('.eye/studio/'+run+'/play/'+recording(r));
      }
      if(statSync(file).nlink!==1)throw Error('Linked media unavailable');
      return file;
    },
    close(){
      closed=true;
      for(const controller of replays.values())controller.abort();
      for(const runner of runners)runner.stop();
    }
  };
}
