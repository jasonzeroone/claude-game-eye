import {join,basename} from 'node:path';
import {readdirSync,mkdtempSync,writeFileSync,mkdirSync,existsSync} from 'node:fs';
import {workspaceContext,readJSON,redact,digest} from './context.mjs';
import {detect,normalize} from './adapters/index.mjs';
import {advice} from './diagnose.mjs';

const modules={
  sight:'./sight/index.mjs',
  engineering:'./engineering/index.mjs',
  style:'./development/style.mjs',
  compatibility:'./development/compatibility.mjs',
  mobile5:'./mobile5/index.mjs',
  media5:'./media5/index.mjs',
  generation5:'./generation5/index.mjs',
  reliability:'./development/reliability.mjs',
  protection:'./development/protection.mjs',
  trace:'./development/trace.mjs',
  knowledge:'./development/knowledge.mjs',
  unity5:'./unity5/index.mjs',
  unreal5:'./unreal5/index.mjs',
  sandbox5:'./sandbox5/index.mjs',
  design:'./design.mjs',project:'./project.mjs',experience:'./experience.mjs',extensions:'./extensions.mjs',
  divergence:'./divergence.mjs',endurance:'./endurance/index.mjs',readiness:'./readiness.mjs',
  live:'./live/index.mjs',labs:'./labs/index.mjs',world:'./world.mjs',quality:'./quality/index.mjs',
  assets:'./assets.mjs',balance:'./balance.mjs',network:'./simulation.mjs',saves:'./simulation.mjs',
  analysis:'./analysis/index.mjs',unreal:'./unreal/index.mjs',play:'./play/index.mjs',
  devices:'./devices/index.mjs',diagnose:'./diagnose.mjs',adapter:'./analysis/index.mjs',
};
export const available=Object.keys(modules);
const simulated=new Set(['network','balance','saves']);
const pathFor=id=>'.eye/studio/'+id;
export function reports(ctx,unreadable=[]) {
  if(!existsSync(join(ctx.root,'.eye/studio')))return [];
  const dir=ctx.directory('.eye/studio');
  const stored=[];
  for(const f of readdirSync(dir,{withFileTypes:true})) {
    if(f.isDirectory() && /^run-[a-zA-Z0-9]{6}$/.test(f.name) && existsSync(join(dir,f.name,'report.json'))) {
      try{
        const report=readJSON(ctx.resolveFile(pathFor(f.name)+'/report.json'));
        report.history??=[{id:report.id,created:report.created}];
        if(report.id!==f.name||report.schema!==1||typeof report.created!=='string'||!Array.isArray(report.history)||
           !Array.isArray(report.findings)||!report.results)throw Error('Invalid report');
        report.hashes??={};
        stored.push(report);
      }catch{unreadable.push(f.name)}
    }
  }
  return stored.sort((a,b)=>b.created.localeCompare(a.created));
}

async function measure(name,config,context,allowPlay){
  if(name==='play'&&!allowPlay)throw Error('Browser execution requires --allow-play and a trusted disposable game');
  const lib=await import(modules[name]);
  const perform=['network','saves'].includes(name)?lib[name]:lib.analyze;
  const input=name==='adapter'?{...normalize(readJSON(context.resolveFile(config.snapshot))),budgets:config.budgets}:config;
  const result=await perform(input,context);
  if(!result?.summary||!Object.keys(result.summary).length||!Array.isArray(result.findings))
    throw Error('No measurements returned');
  return {...result,kind:result.kind??(simulated.has(name)?'simulation':name==='play'?'playtest':'inspection')};
}

function releaseGate(config,results,findings) {
  const {required=[],maxErrors=0,maxWarnings,failOnNew=false,blockUnverified=false}=config;
  if(typeof config!=='object'||Array.isArray(config)||Object.keys(config).some(k=>
      !['required','maxErrors','maxWarnings','failOnNew','blockUnverified'].includes(k))||
    typeof blockUnverified!=='boolean'||typeof failOnNew!=='boolean'||
    !Array.isArray(required) || !required.every(n=>available.includes(n)) ||
    ![maxErrors,maxWarnings??0].every(n=>Number.isSafeInteger(n)&&n>=0))throw Error('Invalid release criteria');
  const active=findings.filter(f=>!['resolved','unverified'].includes(f.status));
  const total=key=>active.filter(f=>f.severity===key).length;
  const errors=total('error'),warnings=total('warning');
  const checks=Object.entries(results).map(([name,r])=>({label:name+' completed',pass:!r.error}));
  for(const name of ['protection','reliability','engineering'])if(results[name])checks.push({
    label:name+' has no blocking findings',pass:!results[name].findings.some(f=>f.severity==='error')});
  for(const name of required) if(!results[name])checks.push({label:name+' required',pass:false});
  checks.push({label:'Errors '+errors+' / '+maxErrors,pass:errors<=maxErrors});
  if(maxWarnings!=null)checks.push({label:'Warnings '+warnings+' / '+maxWarnings,pass:warnings<=maxWarnings});
  if(failOnNew)checks.push({label:'No new findings',pass:!findings.some(f=>f.status==='new')});
  if(blockUnverified)checks.push({label:'Evidence verified',pass:!findings.some(f=>f.status==='unverified') &&
    !Object.values(results).some(r=>r.summary.exhaustive===false||r.summary.skipped>0)});
  return {checks,pass:checks.every(c=>c.pass),errors,warnings};
}

function compare(results,prior,hashes) {
  const old=new Map((prior?.findings??[]).filter(x=>x.status!=='resolved').map(x=>[x.key,x]));
  const current=[];
  for(const [name,result] of Object.entries(results)){
    for(const item of result.findings) {
      const key=name+':'+item.id;
      const earlier=old.get(key);
      current.push({...item,key,module:name,first:earlier?.first??prior?.history.length??0,
        recommendation:item.recommendation??advice(item.title+' '+item.detail),
        status:item.severity!=='error'&&(/^(unverified|unmeasured)\./.test(item.id)||result.summary.outcome==='unverified')?'unverified':
          earlier?'open':prior?'new':'observed'});
      old.delete(key);
    }
  }
  for(const previous of old.values()){
    const name=previous.module,now=results[name];
    const checked=now&&!now.error&&prior.hashes[name]===hashes[name] &&
      !['analysis','adapter','unreal','diagnose'].includes(name) && !previous.incomplete &&
      !now.summary.skipped && (['assets','balance','network','saves'].includes(name)||now.verified?.includes(previous.id));
    current.push({...previous,status:checked?'resolved':'unverified'});
  }
  return current;
}

export async function inspect(root,plan,{allowPlay=false,baseline,render}={}) {
  const ctx=workspaceContext(root);
  const sections=Object.entries(plan.modules??{});
  if(!sections.length||sections.some(([key,v])=>!available.includes(key)||!v||typeof v!=='object'||Array.isArray(v)))
    throw Error('Choose at least one supported module: '+available.join(', '));
  releaseGate(plan.gate??{},{},[]);
  const name=redact(String(plan.name||basename(ctx.root)).slice(0,100));
  const unreadable=[];
  const previous=reports(ctx,unreadable).filter(r=>r.name===name);
  const prior=baseline?previous.find(r=>r.id===baseline):previous[0];
  if(baseline&&!prior)throw Error('Missing baseline for this project');
  const folder=mkdtempSync(join(ctx.directory('.eye/studio',true),'run-'));
  const id=basename(folder);
  const results={},hashes={},started=Date.now();
  for(const [key,config] of sections) {
    const out=join(folder,key);
    mkdirSync(out);
    hashes[key]=digest(JSON.stringify(config));
    try{
      const value=await measure(key,config,{...ctx,out,baseline:prior?.results[key]},allowPlay);
      results[key]=redact(value);
    }catch(e){
      const message=redact(String(e.message).replaceAll(ctx.root,'<project>').slice(0,350));
      results[key]={error:true,kind:'incomplete',summary:{},findings:[{id:'incomplete',severity:'error',
        title:key+' did not complete',detail:message,incomplete:true}]};
    }
  }
  if(unreadable.length){
    const first=results[sections[0][0]];
    first.limitations=[...(first.limitations??[]),'Omitted '+unreadable.length+' unreadable history entries. Check '+unreadable.slice(0,10).join(', ')];
  }
  const findings=compare(results,prior,hashes);
  const gate=releaseGate(plan.gate??{},results,findings);
  const created=new Date().toISOString();
  const score={id,created,pass:gate.pass,errors:gate.errors,warnings:gate.warnings,
    p95FrameMs:results.analysis?.summary.p95FrameMs??results.adapter?.summary.p95FrameMs??results.unreal?.summary.p95FrameMs,
    new:findings.filter(x=>x.status==='new').length,resolved:findings.filter(x=>x.status==='resolved').length};
  const history=[score,...previous.map(r=>r.history[0]).slice(0,99)];
  const report={schema:1,id,name,created,engines:detect(ctx.root),baseline:prior?.id,
    elapsedMs:Date.now()-started,hashes,results,findings,history,gate};
  const serialized=JSON.stringify(report,null,2)+'\n';
  if(Buffer.byteLength(serialized)>64*1024*1024)throw Error('Report too large. Split the inspection across smaller plans.');
  const options={flag:'wx',encoding:'utf8'};
  const tasks=findings.filter(f=>!['resolved','unverified'].includes(f.status)).map(f=>({
    id:f.key,severity:f.severity,source:f.source,line:f.line,title:f.title,detail:f.detail,
    next:f.recommendation,verify:'Repeat '+f.module+' using the same workload and compare against '+id
  }));
  writeFileSync(join(folder,'tasks.json'),JSON.stringify({run:id,tasks},null,2)+'\n',options);
  if(render)writeFileSync(join(folder,'index.html'),render(report),options);
  writeFileSync(join(folder,'report.json'),serialized,options);
  return report;
}
