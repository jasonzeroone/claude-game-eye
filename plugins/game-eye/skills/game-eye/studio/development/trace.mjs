import {copyFileSync,statSync,constants} from 'node:fs';
import {join} from 'node:path';
import {series,textFile,issue,artifact} from '../evidence.mjs';
import {redact,readJSON} from '../context.mjs';
import {identifier} from '../play/contract.mjs';
import {page} from './report.mjs';

const kinds=['input','logic','network','render','frame','performance','log','audio','crash','freeze','assert'];
export function analyze(input,ctx){
 const {tracks,maxSilenceMs=1000,video,videoStartMs=0}=input.file?readJSON(ctx.resolveFile(input.file)):input;
 if(!Array.isArray(tracks)||!tracks.length||tracks.length>200||!Number.isFinite(maxSilenceMs)||maxSilenceMs<1||!Number.isFinite(videoStartMs))throw Error('Provide a finite timeout and 1–200 tracks');
 const events=[],sources=new Map(),byFlow=new Map(),findings=[],suspects=[],incidents=[];
 let bytes=0;
 for(const track of tracks){
  const {offsetMs=0}=track;
  if(!Number.isFinite(offsetMs))throw Error('Invalid synchronization offset');
  let last;
  for(const event of series(ctx,track.events)){
   const {id,flow='session',kind=track.kind,file,line,durationMs=0,expectedMs}=event;
   const ms=event.ms+offsetMs;
   if(file!=null&&(typeof file!=='string'||file.length>512))throw Error('Invalid source mapping');
   if(!identifier(id)||!identifier(flow)||!kinds.includes(kind)||!Number.isFinite(ms)||!Number.isFinite(durationMs)||durationMs<0||
      expectedMs!=null&&(!Number.isFinite(expectedMs)||expectedMs<0)||events.length>=50000)throw Error('Invalid event or track too long');
   const stalled=kind==='frame'&&last!=null&&ms-last>maxSilenceMs;
   const problem=stalled?'freeze':kind==='crash'||kind==='freeze'?kind:event.failed===true?'failure':durationMs>expectedMs?'slow':null;
   const row={ms,id,flow,kind,durationMs,problem,...(stalled&&{gap:ms-last})};
   if(kind==='frame')last=ms;
   if(file){
    if(!sources.has(file)){
      const text=textFile(ctx,file);
      if((bytes+=text.length)>16000000)throw Error('Reduce source mappings');
      sources.set(file,text.split(/\r?\n/));
    }
    const lines=sources.get(file);
    if(!Number.isInteger(line)||line<1||line>lines.length)throw Error('Invalid source line');
    const fn=lines.slice(Math.max(0,line-120),line).reverse().map(s=>s.match(/\b(?:function|void|bool|int|func|def|float|Task|string|auto)\s+([\w:]+)\s*\(/)?.[1]).find(Boolean);
    Object.assign(row,{file,line,function:fn});
   }
   if(event.code&&identifier(event.code))row.code=event.code;
   if(identifier(track.scenario))row.scenario=track.scenario;
   if(Number.isInteger(track.attempt))row.attempt=track.attempt;
   events.push(row);
  }
 }
 events.sort((a,b)=>a.ms-b.ms);
 for(const event of events){
  if(!byFlow.has(event.flow))byFlow.set(event.flow,[]);
  byFlow.get(event.flow).push(event);
 }
 for(const [flow,rows] of byFlow){
   const broken=rows.filter(e=>e.problem);
   if(!broken.length)continue;
   const first=broken[0];
   const end=broken.at(-1).ms;
   const ranked=rows.filter(e=>e.ms<=end&&(e.problem||e.file)).map(e=>({...e,
     score:(e.file?5:0)+(e.problem?4:0)+(e===first?2:0)+(e.kind==='logic'?1:0)})).sort((a,b)=>b.score-a.score||a.ms-b.ms);
   suspects.push(...ranked.slice(0,5));
   incidents.push({flow,first,inputs:rows.filter(e=>e.kind==='input'&&e.ms<=first.ms).slice(-5).map(e=>e.id),lastMs:end});
   const seen=new Set();
   for(const e of broken){
    const key=e.problem+'.'+flow+'.'+e.id;
    if(seen.has(key))continue;
    seen.add(key);
    findings.push({...issue(key,e.problem+' · '+e.id,flow+' at '+e.ms+' ms. First signal '+first.id+' at '+first.ms+' ms.'+
      (e.gap?' Frame gap '+e.gap+' ms.':''),e.problem==='slow'?'warning':'error'),
      source:e.file,line:e.line});
   }
 }
 suspects.sort((a,b)=>b.score-a.score||a.ms-b.ms);
 const artifacts=[artifact(ctx,'events.json','Synchronized events',events)];
 if(incidents.length>200)artifacts.push(artifact(ctx,'incidents.json','All incidents',incidents));
 if(findings.length>1000){
   artifacts.push(artifact(ctx,'findings.json','All trace findings',findings));
   const extra=findings.splice(1000);
   findings.push(issue('overflow','More trace findings',extra.length+' additional findings. Open All trace findings.',extra.some(f=>f.severity==='error')?'error':'warning'));
 }
 if(video){
   const f=ctx.resolveFile(video);
   if(!/\.webm$/i.test(video)||statSync(f).size>256*1024*1024)throw Error('Use a local WebM up to 256 MiB');
   copyFileSync(f,join(ctx.out,'clip.webm'),constants.COPYFILE_EXCL);
 }
 const data=JSON.stringify(redact(events)).replaceAll('<','\\u003c');
 artifacts.push(page(ctx,'timeline.html','Event timeline',
   (video?'<video width="720" controls src="clip.webm"></video>':'')+
   '<p>Filter by input, flow, source or symptom. Select a row to seek in the recording.</p><input type="search" placeholder="Search events" aria-label="Search events"><button id="prev">Previous</button> <button id="next">Next</button> <output></output><main></main>',
   `const events=${data},q=document.querySelector('input'),main=document.querySelector('main'),v=document.querySelector('video');
   let at=0;function draw(){main.replaceChildren();const rows=events.filter(e=>Object.values(e).join(' ').toLowerCase().includes(q.value.toLowerCase()));
   document.querySelector('output').textContent=at+' / '+rows.length;
   document.querySelector('#next').disabled=at+100>=rows.length;document.querySelector('#prev').disabled=!at;
   for(const e of rows.slice(at,at+100)){const p=document.createElement('p'),b=document.createElement('button');
   b.textContent=e.ms+' ms · '+e.flow+' / '+e.kind+' / '+e.id+(e.problem?' · '+e.problem:'');
   b.onclick=()=>{if(v){v.pause();v.currentTime=Math.max(0,(e.ms-(${videoStartMs}))/1000)}};
   p.append(b,e.file?' '+e.file+':'+e.line+' '+(e.function||''):'');main.append(p)}}
   q.oninput=()=>{at=0;draw()};document.querySelector('#prev').onclick=()=>{at-=100;draw()};document.querySelector('#next').onclick=()=>{at+=100;draw()};draw()`));
 return {summary:{events:events.length,flows:byFlow.size,incidents:incidents.length},artifacts,findings,incidents:incidents.slice(0,200),suspects:suspects.slice(0,100),
  limitations:['Synchronize all tracks to one clock. Ranked signals use source linkage, explicit failure and time order. A stall may be an intentional pause.']};
}
