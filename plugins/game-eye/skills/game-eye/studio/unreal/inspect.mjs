import { parseArgs } from 'node:util';
import { privateFile } from '../context.mjs';
import { spawnSync } from 'node:child_process';
import { lstatSync, realpathSync, mkdirSync, readdirSync, existsSync, readFileSync, writeFileSync, copyFileSync, constants } from 'node:fs';
import { join, dirname, basename, resolve, isAbsolute, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const skip = new Set(['intermediate','binaries','deriveddatacache','saved','.git','.vs']);
function copy(source, target) {
  const entry = lstatSync(source);
  if (entry.isFile()) return copyFileSync(source, target, constants.COPYFILE_EXCL);
  if (!entry.isDirectory()) throw Error('Use regular files and directories only. Linked content is unsupported.');
  mkdirSync(target);
  for (const name of readdirSync(source)) {
    if (!skip.has(name.toLowerCase()) && !privateFile.test(name)) copy(join(source,name),join(target,name));
  }
}

function prepare(options) {
  if (!options.project || !options.out || !/^[a-z_][a-z0-9_]*\.uproject$/i.test(basename(options.project)))
    throw Error('Expected --project PATH/Game.uproject and --out NEW_DIRECTORY');
  const file = realpathSync(options.project);
  const project = dirname(file);
  const out = join(realpathSync(dirname(resolve(options.out))),basename(resolve(options.out)));
  const part = relative(project,out);
  if (!isAbsolute(part) && part !== '..' && !part.startsWith('..'+sep))
    throw Error('Choose a fresh output directory outside the project.');
  const data = JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''));
  if (data.AdditionalPluginDirectories?.length || data.AdditionalRootDirectories?.length)
    throw Error('External directories are unsupported. Use a self-contained development project.');
  if (data.Plugins?.some(p=>p.Name.toLowerCase()==='gameeye') || existsSync(join(project,'Plugins/GameEye')))
    throw Error('GameEye already present in this project.');
  const stage = join(out,'Project');
  mkdirSync(out);
  mkdirSync(stage);
  for (const name of ['Content','Config','Plugins','Source','Build','Shaders']) {
    const source = join(project,name);
    if (existsSync(source)) copy(source,join(stage,name));
  }
  if (options.mode === 'commandlet') {
    data.Plugins = (data.Plugins ?? []).filter(p=>p.Name.toLowerCase() !== 'pythonscriptplugin');
    data.Plugins.push({Name:'PythonScriptPlugin',Enabled:true});
  } else {
    mkdirSync(join(stage,'Plugins'),{recursive:true});
    copy(fileURLToPath(new URL('./GameEye',import.meta.url)),join(stage,'Plugins/GameEye'));
    (data.Plugins ??= []).push({Name:'GameEye', Enabled:true});
  }
  const staged = join(stage,basename(file));
  writeFileSync(staged,JSON.stringify(data,null,2),{flag:'wx'});
  return { project:staged, out };
}

function execute(file,args,cwd,stage,env={},verbatim=false) {
  const result=spawnSync(file,args,{
    cwd,env:{...process.env,...env},encoding:'utf8',windowsHide:true,windowsVerbatimArguments:verbatim,
    timeout:840000,maxBuffer:16*1024*1024,
  });
  if (result.error) throw result.error;
  if (result.status!==0) throw Error(stage+' exited with status '+result.status+'. Read the private log in '+cwd);
}

function exportTimers(engine,out) {
  // Insights parses quotes after '=' and interprets backslashes inside filenames.
  // A fixed command file keeps the argument grammar independent of project input.
  const csv=join(out,'timers.csv').replaceAll('\\','/');
  if (/[{}\r\n"]/.test(csv)) throw Error('Choose a simpler directory name for trace export.');
  const job=join(out,'export.txt');
  writeFileSync(job,'TimingInsights.ExportTimerStatistics "'+csv+'"\n',{flag:'wx'});
  execute(join(engine,'Binaries/Win64/UnrealInsights.exe'),[
    '-OpenTraceFile="'+join(out,'game.utrace')+'"','-ABSLOG="'+join(out,'Insights.log')+'"',
    '-AutoQuit','-NoUI','-ExecOnAnalysisCompleteCmd="@='+job+'"','-unattended',
  ],out,'Unreal Insights',{},true);
  if (!existsSync(csv)) throw Error('Unreal Insights did not export timers. See Insights.log.');
  return csv;
}

function readScenario(file) {
  if (!file) return;
  if (lstatSync(file).size>256*1024) throw Error('Scenario exceeds 256 KiB.');
  const route=JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''));
  if (!Array.isArray(route) || !route.length) throw Error('Expected a nonempty scenario array.');
  const actions=[];
  for (const step of route) {
    const {frames,forward=0,right=0,jump=false}=step??{};
    if (!Number.isInteger(frames)||frames<1||frames+actions.length>3600||
        ![forward,right].every(n=>Number.isFinite(n)&&Math.abs(n)<=1)||typeof jump!=='boolean'||
        Object.keys(step).some(k=>!['frames','forward','right','jump'].includes(k)))
      throw Error('Scenario supports 1–3600 frames, forward/right in [-1,1] and boolean jump.');
    for (let i=0;i<frames;++i) actions.push({forward,right,jump});
  }
  return actions;
}

function main() {
  const string = {type:'string'}, flag = {type:'boolean'};
  const {values:v}=parseArgs({options:{project:string,out:string,prepare:flag,'trusted-offline':flag,
    mode:string,engine:string,map:string,frames:string,target:string,scenario:string,trace:flag}});
  if (v.prepare) {
    if (v.mode) throw Error('--prepare is a separate copy-only operation.');
    return console.log(JSON.stringify(prepare(v)));
  }
  if (!v['trusted-offline']) throw Error('Use --trusted-offline only for a disposable local project without real player data or external providers.');
  const mode=v.mode ?? 'commandlet';
  if (!['editor','game','commandlet'].includes(mode)) throw Error('Use commandlet, editor or game.');
  if (!/^\/(?:Game|Engine)(?:\/[A-Za-z0-9_]+)+$/.test(v.map ?? '')) throw Error('Expected --map /Game/Maps/Name');
  if (v.target && !/^[A-Za-z_]\w*Editor$/.test(v.target)) throw Error('Invalid Editor target name.');
  if (v.scenario && (mode!=='game'||v.frames)) throw Error('Use --scenario with game mode instead of --frames.');
  const actions=readScenario(v.scenario);
  const frames=Number(actions?.length ?? v.frames ?? 120);
  if (!Number.isInteger(frames) || frames<1 || frames>3600) throw Error('Frames must be 1–3600.');
  const engine=realpathSync(v.engine || process.env.GAME_EYE_UE || '');
  const binary=join(engine,'Binaries/Win64/UnrealEditor-Cmd.exe');
  if (!existsSync(binary)) throw Error('Specify --engine pointing at an Unreal Engine directory with Win64 editor tools.');
  const {project,out}=prepare({...v,mode});
  const flags=['-unattended','-NoP4','-nosplash','-NoSound','-nullrhi','-NoShaderCompile',
    '-NoLiveCoding','-NoAnalytics','-NoCrashDialog','-NoAssetRegistryCache','-DDC-ForceMemoryCache',
    '-abslog='+join(out,'engine.log')];
  const result=join(out,'capture.json');
  if (v.trace) flags.push('-trace=cpu,frame,gpu,bookmark','-tracefile='+join(out,'game.utrace'));
  if (actions) {
    const folder=join(dirname(project),'Saved/GameEye');
    mkdirSync(folder,{recursive:true});
    writeFileSync(join(folder,'scenario.json'),JSON.stringify(actions),{flag:'wx'});
    flags.push('-GameEyePlay');
  }
  if (mode==='commandlet') {
    // PythonScriptCommandlet interprets backslash escapes in quoted arguments.
    const script=fileURLToPath(new URL('./scene.py',import.meta.url)).replaceAll('\\','/');
    execute(binary,[project,'-run=pythonscript','-script='+script,...flags],out,'Unreal commandlet',
      {GAME_EYE_MAP:v.map,GAME_EYE_OUTPUT:result});
  } else {
    const dotnet=join(engine,'Binaries/ThirdParty/DotNet/10.0/win-x64/dotnet.exe');
    const tool=join(engine,'Binaries/DotNET/UnrealBuildTool/UnrealBuildTool.dll');
    const target=v.target || (existsSync(join(dirname(project),'Source')) ? basename(project,'.uproject')+'Editor' : 'UnrealEditor');
    execute(existsSync(dotnet)?dotnet:'dotnet',[tool,target,'Win64','Development','-Project='+project,
      '-NoEngineChanges','-NoHotReload','-NoUBA','-MaxParallelActions=1','-Log='+join(out,'build.log')],out,'UnrealBuildTool');
    const launch=mode==='game'?[v.map,'-game','-GameEyeCapture','-GameEyeMap='+basename(v.map),'-GameEyeFrames='+frames]:
      ['-run=GameEyeInspect','-GameEyeMap='+v.map];
    execute(binary,[project,...launch,...flags],out,'Unreal editor');
    copyFileSync(join(dirname(project),'Saved/GameEye/capture.json'),result,constants.COPYFILE_EXCL);
  }
  const capture=JSON.parse(readFileSync(result,'utf8'));
  if (capture.engine!=='Unreal' || !capture.map.endsWith(basename(v.map)) || !capture.actors?.length ||
      capture.mode!==(mode==='game'?'Game':'Editor') || capture.frames?.length!==(mode==='game'?frames:0))
    throw Error('Capture did not match the requested world or frame count. Read engine.log.');
  const timers=v.trace ? exportTimers(engine,out) : undefined;
  if (actions && capture.frames.some(frame=>!frame.input)) throw Error('Movement requires an offline standalone player pawn.');
  console.log(JSON.stringify({result,timers,mode:capture.mode,map:capture.map,actors:capture.actors.length,frames:capture.frames.length}));
}

try { main(); } catch (e) { console.error(e.message); process.exitCode=1; }
