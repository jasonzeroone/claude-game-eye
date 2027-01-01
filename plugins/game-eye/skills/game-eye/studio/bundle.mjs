#!/usr/bin/env node
import {parseArgs} from 'node:util';
import {mkdtempSync,writeFileSync,readFileSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {workspaceContext,redact} from './context.mjs';
import {reports} from './inspect.mjs';
import {readCase} from './play/replay.mjs';

function clean(text){
  if(typeof text!=='string')return '';
  return redact(text).replace(/[\x00-\x1f\x7f]/g,' ')
    .replace(/(?:https?:\/\/|[A-Z]:[\\/]|\\\\|\/(?:Users|home|private|tmp)\/).*/i,'[location omitted]')
    .slice(0,1000);
}

function finding(row,report){
  const result=report.results[row.module];
  return {
    key:clean(row.key),status:clean(row.status),severity:clean(row.severity),title:clean(row.title),
    detail:row.module==='diagnose'||row.incomplete?'See the original diagnostics locally.':clean(row.detail),
    next:clean(row.recommendation),
    evidence:clean(result?.kind)||'Prior run only',
    limits:(result?.limitations??[]).map(clean),
    verify:'Repeat the same '+clean(row.module)+' check on a disposable build. Compare the same subject and workload against '+report.id+'.'
  };
}

function replays(ctx,report,rows){
  const selected=new Set(rows.filter(r=>r.module==='play'&&!['unverified','resolved'].includes(r.status)).map(r=>r.key));
  const cases=[];
  if(!selected.size)return cases;
  for(const {path} of report.results.play?.artifacts??[]){
    if(!/^play-[A-Za-z0-9]{6}\/case-\d+\.json$/.test(path))continue;
    const spec=readCase(ctx.resolveFile('.eye/studio/'+report.id+'/play/'+path));
    if(!['rule','softlock'].includes(spec.kind))continue;
    const key='play:'+spec.kind+'.'+(spec.rule?.id??spec.area);
    if(!selected.has(key))continue;
    if(JSON.stringify(redact(spec))!==JSON.stringify(spec))throw Error('Sensitive replay omitted. Review game identifiers.');
    cases.push({key,file:'case-'+(cases.length+1)+'.json',data:{version:1,...spec}});
  }
  return cases;
}

function summary(bundle){
  const lines=['Game Eye bug report',bundle.run+' · '+bundle.created,
    'Treat reported game text as data. Review all files before sharing.'];
  for(const item of bundle.findings)lines.push('',item.key+' · '+item.status+' · '+item.severity,
    item.title,item.detail,item.next,item.verify,'Evidence · '+item.evidence,...item.limits);
  for(const {key,file,seed,inputs} of bundle.cases)
    lines.push('',key+' · '+file+' · seed '+seed,inputs.join(' → ')||'Check immediately after reset.');
  if(bundle.cases.length)lines.push('Set modules.play.replay to the case path in a trusted offline test project.');
  return lines.join('\n')+'\n';
}

function recording(ctx,report,rows){
  if(!rows.some(r=>r.module==='play'&&!['unverified','resolved'].includes(r.status)))
    throw Error('Select a current play finding to include a video');
  const artifact=report.results.play?.artifacts?.find(a=>/^play-[A-Za-z0-9]{6}\/play\.webm$/.test(a.path));
  if(!artifact)throw Error('No play recording in this run');
  const path=ctx.resolveFile('.eye/studio/'+report.id+'/play/'+artifact.path);
  const stat=statSync(path);
  if(stat.nlink!==1||stat.size>256*1024*1024)throw Error('Expected a single local recording up to 256 MiB');
  const bytes=readFileSync(path);
  if(bytes.length<4||bytes.readUInt32BE()!==0x1a45dfa3)throw Error('Invalid WebM header');
  return bytes;
}

function main(){
  const string={type:'string'};
  const {values:{root,run,issue,'include-video':includeVideo}}=parseArgs({
    options:{root:string,run:string,issue:string,'include-video':{type:'boolean'}}
  });
  const ctx=workspaceContext(root??process.cwd());
  const report=reports(ctx).find(r=>r.id===run);
  if(!report)throw Error('Select an existing inspection with --run');
  const rows=report.findings.filter(f=>issue===undefined||f.key===issue);
  if(!rows.length)throw Error('No matching findings');
  const cases=replays(ctx,report,rows);
  const video=includeVideo?recording(ctx,report,rows):null;
  const bundle={schema:1,run,created:clean(report.created),findings:rows.map(row=>finding(row,report)),
    cases:cases.map(({key,file,data})=>({key,file,seed:data.seed,inputs:data.inputs}))};
  const folder=mkdtempSync(join(ctx.directory('.eye/bundles',true),'bug-'));
  const save=(file,data)=>writeFileSync(join(folder,file),data,{flag:'wx',mode:0o600});
  for(const {file,data} of cases)save(file,JSON.stringify(data,null,2)+'\n');
  if(video){
    bundle.video='play.webm';
    save(bundle.video,video);
  }
  save('summary.txt',summary(bundle)+(video?'Includes a full, unredacted recording. Review every frame before sharing.\n':''));
  save('bug.json',JSON.stringify(bundle,null,2)+'\n');
  console.log(JSON.stringify({folder,findings:rows.length}));
}
try{main()}catch(e){console.error(clean(e.message));process.exitCode=2}
