import {rules,checks,edition} from './rules.mjs';
import {manifest} from '../readiness.mjs';
import {statSync,readFileSync} from 'node:fs';
import {readJSON,redact,digest} from '../context.mjs';
import {artifact,issue} from '../evidence.mjs';
import {escape,page} from '../development/report.mjs';

export function prepare(ctx,{source,folder}){
 const inputs=manifest(ctx,source),build=manifest(ctx,folder);
 return {edition,source:inputs.build,build:build.build,rows:checks.map(({id,criterion})=>({
   id,criterion,status:'unverified',note:'',evidence:''
 }))};
}

function evidence(ctx,rows,input){
 const records=new Map(),proof=new Map();
 if(input.review){
  const data=readJSON(ctx.resolveFile(input.review));
  if(['source','edition','build'].some(key=>data?.[key]!==rows[key]))throw Error('Stale checklist. Prepare a new review for this source and build.');
  if(!Array.isArray(data.rows)||data.rows.length!==checks.length)throw Error('Incomplete checklist');
  for(const row of data.rows){
   if(records.has(row.id))throw Error('Duplicate checklist entry');
   records.set(row.id,row);
  }
 }
 for(const target of rows.rows){
  const row=records.get(target.id);
  if(input.review&&!row)throw Error('Unknown checklist criterion');
  if(!row)continue;
  if(!['verified','excluded','failed','unverified'].includes(row.status))throw Error('Invalid engineering verdict');
  const note=typeof row.note==='string'?redact(row.note.trim().slice(0,500)):'';
  if(row.status==='failed'){Object.assign(target,{status:'failed',note:note||'Reported failure'});continue}
  if(target.id.startsWith('17.'))continue;
  if(note.length<8||note.includes('[hidden]'))continue;
  if(row.status==='excluded'&&!/^(?:6|7)\./.test(target.id))Object.assign(target,{status:'excluded',note});
  if(row.status!=='verified'||typeof row.evidence!=='string'||!row.evidence)continue;
  if(!proof.has(row.evidence)){
    const path=ctx.resolveFile(row.evidence),stat=statSync(path);
    if(stat.nlink!==1||stat.size===0||stat.size>32*1024*1024)throw Error('Review evidence must be a small, nonempty regular file');
    proof.set(row.evidence,digest(readFileSync(path)));
  }
  const sha256=proof.get(row.evidence);
  if(row.sha256&&row.sha256!==sha256)throw Error('Stale review attachment');
  Object.assign(target,{status:'verified',note,evidence:redact(row.evidence),sha256});
 }
}
function gradeSmoke(ctx,review,{smoke:file,folder}){
 if(!file)return false;
 const data=readJSON(ctx.resolveFile(file));
 if(data.source!==review.source||data.build!==review.build||!['engine','browser'].includes(data.kind)||data.cleanBuild!==true||
    !Array.isArray(data.runs)||!data.runs.length||data.runs.length>32)return false;
 if(data.kind==='browser'){
   if(!/^web-[a-zA-Z0-9_-]+$/.test(folder))return false;
   const receipt=readJSON(ctx.resolveFile('.eye/builds/'+folder+'.json'));
   const expected=receipt.three===null?['2d']:['2d','3d'];
   if(receipt.folder!==folder||receipt.source!==review.source||receipt.build!==review.build||
      data.runs.length!==expected.length||!expected.every(mode=>data.runs.some(run=>run?.mode===mode)))return false;
 }
 const passed=data.runs.every(run=>run&&!run.interrupted&&Number.isSafeInteger(run.frames)&&run.frames>=60&&
    run.runtimeErrors===0&&run.invalidCoordinates===0&&run.missingAssets===0&&run.rejections===0);
 for(const target of review.rows.filter(r=>r.id.startsWith('17.'))){
  if(target.status==='failed')continue;
  Object.assign(target,{status:passed?'verified':'failed',evidence:file,note:passed?
     data.kind+' · '+data.runs.length+' clean frame sequences':'The build failed smoke verification'});
 }
 return passed;
}

export function analyze(input,ctx){
 const review=prepare(ctx,input);
 const findings=[],artifacts=[],verified=[];
 const counts={verified:0,excluded:0,unverified:0,failed:0};
 const rows=review.rows;
 evidence(ctx,review,input);
 if(!gradeSmoke(ctx,review,input))findings.push(issue('smoke','Clean build and 60 frames required','Attach fresh runtime evidence for this exact build.','error'));
 else verified.push('smoke');
 const groups=rules.map(rule=>{
   const parts=rows.filter(row=>row.id.startsWith(rule.id+'.'));
   for(const row of parts){
    counts[row.status]++;
    const key='criterion.'+row.id;
    if(row.status==='verified')verified.push(key);
    else if(row.status!=='excluded'){
     findings.push(issue(key,'Rule '+row.id+' · '+rule.title,row.note||'Evidence needed. '+row.criterion,'error'));
    }
   }
   return '<section><h2>'+rule.id+' · '+escape(rule.title)+'</h2>'+parts.map(row=>
     '<p><b>'+escape(row.id)+'</b>　'+escape(row.criterion)+'</p><em>'+escape(row.status)+'</em> '+escape(row.note)).join('')+'</section>';
 });
 artifacts.push(artifact(ctx,'checklist.json','Engineering checklist',review));
 artifacts.push(page(ctx,'checks.html','Game engineering review',
   '<p>30 rules · '+rows.length+' criteria · '+counts.verified+' verified · '+counts.excluded+' excluded · '+counts.unverified+' unverified · '+counts.failed+' failed</p>'+groups.join('')));
 return {kind:'engineering review',summary:{rules:rules.length,criteria:rows.length,...counts,build:review.build},
    findings,verified,artifacts,limitations:['Manual checks reflect the supplied reviewer evidence. Review exclusions and source coverage before sign-off.']};
}
