import { readFileSync, statSync } from 'node:fs';

function read(ctx,path) {
  const file = ctx.resolveFile(path);
  if (statSync(file).size > 64*1024*1024) throw Error('Split Unreal captures larger than 64 MiB.');
  return readFileSync(file,'utf8').replace(/^\uFEFF/,'');
}

function audit(capture,budget,result) {
  const {actors,frames,mode,map,version}=capture;
  if (capture.engine!=='Unreal' || !Array.isArray(actors) || !Array.isArray(frames) ||
      !['Game','Editor','PIE'].includes(mode) || !map)
    throw Error('Expected an Unreal Game Eye scene report.');
  const {summary,findings,limitations,measurements}=result;
  const warn=(id,title,detail)=>findings.push({id,title,detail,severity:'warning'});
  Object.assign(summary,{map,mode,version,actors:actors.length,frames:frames.length,triangles:0});
  const samples=frames.map(f=>f.frameMs).filter(t=>Number.isFinite(t)&&t>=0).sort((a,b)=>a-b);
  summary.p95FrameMs=samples[Math.ceil(samples.length*0.95)-1]??null;
  if (summary.p95FrameMs>budget.frameMs)
    warn('frame/budget','Frame budget exceeded','95th percentile '+summary.p95FrameMs.toFixed(2)+' ms exceeds '+budget.frameMs+' ms.');
  if (!samples.length) limitations.push('No runtime frame measurements in this inspection.');
  if (capture.truncated) limitations.push('The actor inventory reached its limit. Inspect smaller map sections.');
  if (capture.nullRhi) limitations.push('NullRHI disables rendering. Do not infer GPU cost, UI layout or final lighting quality.');
  if (capture.streamingReadable===false) limitations.push('Streaming state was unavailable to the Python commandlet.');
  if (capture.eventsTruncated) limitations.push('The Blueprint event sample reached 4,096 entries.');
  if (capture.widgetsTruncated) limitations.push('The UMG inventory reached 8,192 widgets.');
  if (capture.navigation===false) limitations.push('No default nav data was loaded. No pawn path checks ran.');
  if (capture.events && !capture.events.some(e=>e.signal!=null))
    limitations.push('No instrumented Blueprint execution signals were observed. Event coverage is unknown.');
  const {blueprints=[],widgets=[],events=[],streaming=[],rendering={}}=capture;
  Object.assign(measurements,{blueprints,widgets,events,streaming,rendering});
  Object.assign(summary,{blueprints:blueprints.length,widgets:widgets.length,events:events.length,
    partitioned:capture.partitioned,streaming:streaming.length,rigNodes:0,landscapeComponents:0,
    niagaraComponents:0,niagaraEmitters:0,animatedMeshes:0,physicsBodies:0,lightComponents:0});
  if (capture.partitionStreamingComplete===false)
    warn('partition/streaming','World Partition streaming pending','Recheck after runtime cells finish streaming.');
  for (const bp of blueprints) {
    if (bp.error || bp.warnings || bp.diagnostics?.length) {
      const issue=bp.diagnostics?.[0];
      const detail=bp.asset+(issue?' in '+issue.graph+' at node '+issue.guid:'')+'. Inspect the Blueprint compiler panel.';
      findings.push({id:'blueprint/'+bp.asset,title:bp.error?'Blueprint compiler error':'Review Blueprint diagnostics',
        detail,severity:bp.error?'error':'warning'});
    }
  }
  const reported=new Set();
  for (const e of events) if (e.exception) {
    const id='script/'+e.class+'/'+e.function+'/'+e.exception;
    if (!reported.has(id)) findings.push({id,title:'Blueprint '+e.exception,severity:'error',
      detail:e.class+' in '+e.function+' at frame '+e.frame+(e.guid?' near '+e.graph+'/'+e.guid:'')+'.'});
    reported.add(id);
  }
  for (const level of streaming) if (level.requested && !level.loaded)
    warn('streaming/'+level.asset,'Level load pending',level.asset+' was requested but still unloaded. Recheck after streaming settles.');
  for (const [key,allow] of [['r.DynamicGlobalIlluminationMethod','r.Lumen.DiffuseIndirect.Allow'],
    ['r.ReflectionMethod','r.Lumen.Reflections.Allow']])
    if (rendering[key]===1 && rendering[allow]===0)
      warn('lumen/'+key,'Lumen setting disabled',key+' selects Lumen while '+allow+' is disabled. Check platform scalability.');
  if (capture.nullRhi===false) for (const w of widgets) {
    if (w.visible && w.enabled && /Button|CheckBox|ComboBox|Slider/.test(w.class) && (w.width<=0||w.height<=0))
      warn('widget/'+w.id,'Control has no measured area',w.id+' has empty cached UMG geometry. Verify after layout on the target viewport.');
  }
  let position, distance=0, points=0;
  for (const frame of frames) {
    if (!Array.isArray(frame.player) || frame.player.length!==3 || !frame.player.every(Number.isFinite)) {
      position=undefined;
      continue;
    }
    if (position) distance+=Math.hypot(...frame.player.map((n,i)=>n-position[i]));
    position=frame.player;
    ++points;
  }
  const end=frames.at(-1)?.afterPlayer;
  if (position && Array.isArray(end) && end.length===3 && end.every(Number.isFinite)) {
    distance+=Math.hypot(...end.map((n,i)=>n-position[i]));
    ++points;
  }
  if (points>1) summary.playerDistanceCm=distance;
  if (points>1 && end && distance===0 && frames.some(f=>f.input?.forward||f.input?.right))
    warn('movement/stationary','No movement observed','The pawn stayed in place during the requested movement. Check input, collision and sample length.');
  const meshes=[],components=[],outliner=[];
  for (const actor of actors) {
    const {components:parts,...node}=actor;
    outliner.push(node);
    if (actor.pathToPlayer===false) warn('path/'+actor.id,'No complete path to player',
      actor.name+' cannot reach the player on the default nav mesh. Check islands and links.');
    if (actor.onNavMesh===false) warn('navigation/'+actor.id,'No nearby navigation surface',
      actor.name+' could not be projected onto loaded navigation data. Check agent bounds and intended reachability.');
    for (const c of parts) {
      const id=actor.id+'/'+c.name;
      components.push({actor:actor.id,...c});
      if (c.quads!=null) ++summary.landscapeComponents;
      if (c.intensity!=null) ++summary.lightComponents;
      if (c.rigNodes) summary.rigNodes+=c.rigNodes.length;
      if (c.overlaps>budget.overlaps)
        warn('collision/'+id,'Many component overlaps',id+' has '+c.overlaps+' active component overlaps. Check channel filters.');
      if (c.unboundMappings>0 && mode!=='Editor')
        warn('rig/'+id,'Unresolved rig mappings',id+' has '+c.unboundMappings+' unresolved component bindings.');
      if (c.simulating) {
        ++summary.physicsBodies;
        if (c.collision===0 || c.collision===1 || /NO_COLLISION|QUERY_ONLY/.test(c.collision))
          warn('physics/'+id,'Physics body lacks physical collision',id+' is simulating with a disabled or query-only collision mode.');
      }
      if (c.skeleton && c.skeleton!=='None') {
        ++summary.animatedMeshes;
        if (c.animationRate===0) warn('animation/'+id,'Animation playback paused',id+' has zero global animation rate. Check whether this is intentional.');
      }
      if ('effect' in c || c.class==='NiagaraComponent') {
        ++summary.niagaraComponents;
        summary.niagaraEmitters+=c.emitters??0;
        if (c.active && c.emitters>0 && c.enabledEmitters===0)
          warn('niagara/disabled/'+id,'All Niagara emitters are disabled',id+' is active without an enabled emitter.');
        if (c.active && (!c.effect || c.effect==='None'))
          warn('niagara/'+id,'Missing Niagara asset',id+' is active without an assigned Niagara system.');
      }
      for (const [i,m] of (c.materials??[]).entries()) {
        if (m?.pixelInstructions>budget.pixelInstructions) warn('shader/'+id+'/'+i,'Review pixel shader cost',
          m.asset+' uses '+m.pixelInstructions+' pixel shader instructions. Compare against the target shader platform.');
      }
      if (c.mesh && Number.isFinite(c.triangles)) {
        summary.triangles+=c.triangles;
        meshes.push({id,mesh:c.mesh,triangles:c.triangles,nanite:c.nanite});
        if (c.triangles>(budget.meshTriangles??200000) && c.nanite===false)
          warn('nanite/'+id,'Review high-detail mesh',c.mesh+' has '+c.triangles+' LOD0 triangles. Check Nanite eligibility and LOD distances.');
      }
      if (c.materials?.some(m=>!m?.asset))
        warn('material/'+id,'Unassigned material slot',id+' has an unassigned slot. Check intended fallback materials.');
    }
  }
  measurements.meshes=meshes.sort((a,b)=>b.triangles-a.triangles);
  Object.assign(measurements,{frames,outliner,components});
  limitations.push('Triangle totals sum recorded mesh component LOD0 counts, excluding instance multiplication. They do not measure rendered triangles.');
}

function diagnostics(text,index,result) {
  // Keep the compiler's category and project path. Never copy arbitrary log lines.
  const seen=new Map();
  let line=0;
  for (const raw of text.split(/\r?\n/)) {
    ++line;
    const row=raw.slice(0,8192).replaceAll('\\','/');
    const code=row.match(/\b((?:Source|Plugins)\/[\w .\/-]+\.(?:cpp|cc|h|hpp|inl|cs))(?:\((\d+)(?:,\d+)?\)|:(\d+)(?::\d+)?):\s*(?:fatal )?(warning|error)(?: ([A-Z]+\d+))?/i);
    const asset=row.match(/\b((?:Content|Plugins)\/[\w .\/-]+\.(?:uasset|umap))\b/i);
    const fault=row.match(/\b(Fatal error|Assertion failed|Ensure condition failed|Accessed None|Infinite loop detected|Blueprint Runtime Error|Unhandled Exception)\b/i);
    const engine=row.match(/\b(Log[A-Za-z0-9_]+): (Warning|Error|Fatal):/i);
    const linker=row.match(/\b(?:fatal )?error (LNK\d+|MSB\d+|C\d+)\b/i);
    if (!code && !fault && !engine && !linker) continue;
    const title=code?'C++ '+(code[5]??code[4]):fault?.[1]??linker?.[1]??engine[1]+' '+engine[2];
    const severity=!(fault||linker) && /warning/i.test(code?.[4]??engine?.[2])?'warning':'error';
    const source=code?.[1]??asset?.[1];
    const location=Number(code?.[2]??code?.[3]);
    const id='log/'+index+'/'+title+'/'+(source??'')+'/'+(location||'');
    if (seen.has(id)) { ++seen.get(id).occurrences; continue; }
    if (seen.size>=1000) {
      result.limitations.push('Only the first 1,000 distinct diagnostics per Unreal log are included.');
      break;
    }
    const item={id,severity,title,detail:'Inspect log '+(index+1)+' at line '+line+'.',occurrences:1};
    if (source && !source.split('/').includes('..')) {
      item.source=source;
      if (location>0) item.line=location;
    }
    seen.set(id,item);
  }
  result.findings.push(...seen.values());
}

function columns(row) {
  const out=[];
  let field='', quoted=false;
  for (let i=0;i<row.length;++i) {
    if (row[i]==='"') {
      if (quoted && row[i+1]==='"') { field+='"'; ++i; }
      else quoted=!quoted;
    } else if (!quoted && row[i]===',') { out.push(field); field=''; }
    else field+=row[i];
  }
  if (quoted) throw Error('Incomplete Unreal Insights CSV record.');
  return [...out,field];
}

function insights(text,budget,result) {
  const [header,...rows]=text.trim().split(/\r?\n/);
  const keys=columns(header).map(s=>s.trim());
  const [name,count,incl,excl]=['Name','Count','Incl','Excl'].map(k=>keys.indexOf(k));
  if (Math.min(name,count,incl,excl)<0)
    throw Error('Export a CSV using TimingInsights.ExportTimerStatistics before importing.');
  const timers=[];
  for (const row of rows) {
    if (!row.trim()) continue;
    const cells=columns(row);
    const calls=Number(cells[count]), exclusiveMs=Number(cells[excl])*1000, inclusiveMs=Number(cells[incl])*1000;
    if (!cells[name] || !Number.isSafeInteger(calls) || calls<=0 || !Number.isFinite(exclusiveMs+inclusiveMs) ||
        exclusiveMs<0 || inclusiveMs<0) continue;
    timers.push({name:cells[name],calls,exclusiveMs,inclusiveMs,meanMs:inclusiveMs/calls});
  }
  if (!timers.length) throw Error('Unreal Insights export contains no measured timers.');
  timers.sort((a,b)=>b.exclusiveMs-a.exclusiveMs);
  result.summary.timers=timers.length;
  result.measurements.timers=timers.slice(0,500);
  if (timers.length>500) result.limitations.push('Showing the 500 timers with the largest cumulative exclusive times.');
  for (const timer of timers.filter(t=>t.meanMs>budget.timerMs).slice(0,100)) {
    result.findings.push({id:'timer/'+timer.name,title:'Slow timer '+timer.name,severity:'warning',
      detail:timer.meanMs.toFixed(3)+' ms inclusive per call across '+timer.calls+' calls.'});
  }
  result.limitations.push('Insights aggregates span the exported interval, including startup when present. Timer totals can overlap across threads.');
}

export async function analyze(input,context) {
  const result={summary:{engine:'Unreal'},findings:[],measurements:{},limitations:[]};
  if (!input.capture && !input.logs?.length && !input.insights) throw Error('Supply an Unreal capture, log or Insights export.');
  if (input.insights) insights(read(context,input.insights),input.budget??{},result);
  if (input.capture) audit(JSON.parse(read(context,input.capture)),input.budget??{},result);
  if (input.logs) {
    if (!Array.isArray(input.logs) || input.logs.length>12) throw Error('Provide up to 12 Unreal logs.');
    input.logs.forEach((file,i)=>diagnostics(read(context,file),i,result));
    result.summary.logs=input.logs.length;
  }
  return result;
}
