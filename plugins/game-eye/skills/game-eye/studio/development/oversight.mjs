import {basename,join} from 'node:path';
import {mkdtempSync,writeFileSync} from 'node:fs';
import {digest,redact,readJSON} from '../context.mjs';
import {reports} from '../inspect.mjs';
import {page,escape} from './report.mjs';

const active=f=>!['unverified','resolved'].includes(f.status);
const clean=v=>String(redact(String(v??''))).replace(/[\r\n<>`@[\]()]/g,' ').slice(0,800);
function select(ctx,id){
 const rows=reports(ctx),current=id?rows.find(r=>r.id===id):rows[0];
 if(!current)throw Error('Inspect the project first');
 return {current,recent:rows.filter(r=>r.name===current.name&&r.created<=current.created).slice(0,30)};
}
function tasksOf({current,recent}){
 const counts=new Map(),users=new Map();
 for(const r of recent)for(const f of r.findings.filter(active))counts.set(f.key,(counts.get(f.key)??0)+1);
 const key=Object.hasOwn(current.results,'knowledge')?'knowledge':'project';
 if(current.results[key]?.artifacts?.some(a=>a.path==='dependencies.json')){
  const graph=current.results[key].summary;
  if(graph.dependencies>0){
   for(const row of current.results[key].dependents??[])users.set(row.source,row.dependents);
  }
 }
 return current.findings.filter(active).map(f=>{
  const occurrences=counts.get(f.key)??1,dependencies=users.get(f.source)??0;
  const risk=(f.severity==='error'?70:30)+Math.min(14,occurrences*2)+Math.min(10,dependencies)+(f.status==='new'?6:0);
  const effort=dependencies>=5?'large':f.source&&!dependencies?'small':'medium';
  return {key:f.key,title:f.title,severity:f.severity,occurrences,dependencies,effort,risk,
    priority:risk>=80?'P0':risk>=60?'P1':risk>=40?'P2':'P3',next:f.recommendation,source:f.source,line:f.line};
 }).sort((a,b)=>b.risk-a.risk||a.key.localeCompare(b.key));
}
export function daily(ctx,id){
 const selection=select(ctx,id),{current:r,recent}=selection;
 const key=r.results.knowledge?'knowledge':'project';
 const prefix='.eye/studio/'+r.id+'/';
 const exists=name=>r.results[key]?.artifacts?.some(a=>a.path===name);
 const data=name=>readJSON(ctx.resolveFile(prefix+key+'/'+name));
 const graph=exists('dependencies.json')?data('dependencies.json'):{relationships:[]};
 if(r.results[key])r.results[key].dependents=graph.relationships.map(x=>({source:x.target,dependents:x.sources.length}));
 const tasks=tasksOf(selection);
 const sections=Object.entries(r.results).map(([k,v])=>k+' · '+v.kind+' · '+(v.error?'incomplete':v.findings.length+' findings'));
 const dir=mkdtempSync(join(ctx.directory('.eye/health',true),'day-'));
 const folder='.eye/health/'+basename(dir);
 const heading=r.name+' / '+r.created.slice(0,10);
 const document=['# '+clean(heading),'',r.id+' · '+(r.gate.pass?'Gate passed':'Blocked'),'','## Measurements',...sections.map(s=>'- '+clean(s)),'',
  '## Tasks','Risk uses severity, new findings, dependent files and occurrences over the last '+recent.length+' runs. Effort is a relative estimate. Missing dependency data counts as zero.','',
  ...tasks.map(t=>'- '+[t.priority,t.title,t.source||t.key,t.occurrences+' observations',t.dependencies+' dependents',t.effort,t.next].map(clean).join(' · ')),
  '','## Dependencies',...graph.relationships.map(x=>'- '+clean(x.target)+' ← '+clean(x.sources.join(', ')))];
 if(exists('knowledge.json')){
  const k=data('knowledge.json');
  document.push('','## Mechanics',...k.systems.map(s=>'- '+clean(s.id)+' | requires '+clean(s.needs?.join(', ')||'none declared')+' | gives '+clean(s.provides?.join(', '))+' | tests '+clean(s.tests?.join(', '))),
   '','## Files',...k.files.map(f=>'- '+clean(f.path)+' | '+clean(f.tags.join(', '))));
 }
 document.push('','## Limits',...Object.values(r.results).flatMap(v=>(v.limitations??[]).map(x=>'- '+clean(x))));
 writeFileSync(join(dir,'project.md'),document.join('\n')+'\n',{flag:'wx'});
 writeFileSync(join(dir,'priority.json'),JSON.stringify(redact(tasks),null,2),{flag:'wx'});
 const unverified=r.findings.filter(f=>f.status==='unverified').length;
 const content='<p>'+escape(r.id)+' · '+(r.gate.pass?'Gate passed':'Blocked')+' · '+tasks.length+' tasks · '+unverified+' unverified</p><a href="project.md">Project notes</a><div class="grid">'+
 sections.map(x=>'<section>'+escape(x)+'</section>').join('')+'</div><h2>Recommended order</h2>'+
 tasks.slice(0,250).map(t=>'<section><b>'+t.priority+' · '+escape(t.title)+'</b><p>'+escape(t.source??t.key)+' · '+t.occurrences+' observations · '+t.effort+' estimate</p>'+escape(t.next)+'</section>').join('');
 page({...ctx,out:dir},'index.html',heading,content);
 return {id:r.id,pass:r.gate.pass,tasks,folder,document:folder+'/project.md'};
}

function validate(data){
 const branch=value=>typeof value==='string'&&/^[\w][\w./-]{0,150}$/.test(value)&&!value.includes('..');
 if(typeof data.repo!=='string'||!/^[\w-]{1,80}\/[\w-][\w.-]{0,99}$/.test(data.repo)||!['issue','pr'].includes(data.kind)||
    data.kind==='pr'&&(!branch(data.head)||!branch(data.base)||data.head===data.base)||
    ![data.title,data.body].every(s=>typeof s==='string'&&s&&s.length<=60000))throw Error('Invalid repository, draft or branches');
 return data;
}
export function draft(ctx,{repo,kind,run,key,base,head}){
 const {current:r}=select(ctx,run);
 const issue=r.findings.find(f=>f.key===key&&active(f));
 if(kind==='issue'&&!issue)throw Error('Choose an active finding');
 const data=validate({repo,kind,...(kind==='pr'?{base,head}:{}),
   title:clean(kind==='issue'?issue.title:'Review '+r.name).slice(0,180),
   body:['Game Eye '+r.id,kind==='issue'?clean(issue.detail)+'\n'+clean(issue.recommendation):
   'Checks '+(r.gate.pass?'passed':'need review')+' · '+r.gate.errors+' errors · '+r.gate.warnings+' warnings\n'+
    Object.entries(r.results).map(([k,m])=>'- '+clean(k)+' · '+clean(m.kind)).join('\n')].join('\n\n')});
 const approval=digest(JSON.stringify(data)),file='.eye/drafts/'+approval+'.json';
 writeFileSync(join(ctx.directory('.eye/drafts',true),basename(file)),JSON.stringify(data,null,2),{flag:'wx',mode:0o600});
 return {file,approval,data};
}
async function github({repo,kind,title,body,base,head}){
 const token=process.env.GH_TOKEN;
 if(!token)throw Error('Set GH_TOKEN only for this approved GitHub request');
 const payload=kind==='pr'?{title,body,base,head,draft:true}:{title,body};
 const reply=await fetch('https://api.github.com/repos/'+repo+'/'+(kind==='pr'?'pulls':'issues'),{
  method:'POST',redirect:'error',signal:AbortSignal.timeout(20000),headers:{authorization:'Bearer '+token,'content-type':'application/json','user-agent':'game-eye'},
  body:JSON.stringify(payload)});
 if(!reply.ok)throw Error('GitHub returned '+reply.status);
 return {url:(await reply.json()).html_url};
}
export async function send(ctx,{file,repo,approve},transmit=github){
 if(!/^\.eye\/drafts\/[a-f0-9]{64}\.json$/.test(file))throw Error('Choose a reviewed draft');
 const data=validate(readJSON(ctx.resolveFile(file)));
 if(data.repo!==repo||digest(JSON.stringify(data))!==approve||file!=='.eye/drafts/'+approve+'.json')throw Error('Explicit approval must match the exact draft and destination');
 return transmit(data);
}
