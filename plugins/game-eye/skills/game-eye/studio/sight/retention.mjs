import {redact} from '../context.mjs';

const noteTypes=['instruction','defect','correction','npc','mission','encounter','observation'];
const lifetime=kind=>kind==='instruction'?'pinned':kind==='defect'?'until-resolved':
  ['mission','encounter'].includes(kind)?kind:'persistent';
const validText=s=>typeof s==='string'&&s.trim().length>0&&s.length<=480&&!/[\x00-\x1f]/.test(s)&&redact(s)===s;
const unit=n=>Number.isFinite(n)&&n>=0&&n<=1;
export function validExperience(e){
 return Object.keys(e).length===7&&noteTypes.includes(e.kind)&&validText(e.text)&&
   (e.resolution===null||e.kind==='defect'&&validText(e.resolution))&&
   e.lifetime===lifetime(e.kind)&&unit(e.priority)&&Number.isSafeInteger(e.updated)&&e.updated>=0&&e.updated<1e14;
}
export function rememberLesson(data,{kind,label,text,priority=1},resolution=false){
 const rows=data.experiences;
 const previous=rows.findIndex(e=>e.kind===kind&&e.label===label);
 const old=rows[previous];
 if(resolution&&(!old||old.resolution))throw Error('Choose an open defect');
 const entry={kind,label,text:resolution?old.text:text,priority:resolution?old.priority:priority,
   lifetime:lifetime(kind),resolution:resolution?text:null,updated:Date.now()};
 if(!validExperience(entry))throw Error('Invalid Mneme lesson or documentation');
 if(previous>=0)rows.splice(previous,1);
 if(rows.length>=256){
   const eligible=rows.filter(e=>e.kind==='observation'||e.resolution).sort((a,b)=>a.priority-b.priority||a.updated-b.updated);
   if(!eligible.length)throw Error('Project memory full. Review retained notes first.');
   rows.splice(rows.indexOf(eligible[0]),1);
 }
 rows.push(entry);
}


const weights={recency:10,frequency:10,novelty:10,relevance:14,confidence:12,surprise:10,consequence:14,importance:20};
export function scoreMemory(signals){
 let value=0;
 for(const [key,weight] of Object.entries(weights)){
   const n=signals[key]??0;
   if(!unit(n))throw Error('Use normalized retention signals');
   value+=weight*n;
 }
 return Math.round(value*10)/1000;
}

export function createRetention({experiences=[]}={}){
 const history=new Map();
 return step=>{
   const mistakes=new Set(step.errors.filter(e=>e.pixels>2||e.actual!==e.expected).map(e=>e.id));
   for(const o of step.observed){
     const id=o.worldId??o.id;
     const last=history.get(id),count=(last?.count??0)+1;
     const note=experiences.filter(n=>n.label===o.label&&!n.resolution)
       .sort((a,b)=>b.priority-a.priority)[0];
     const role=o.role??(o.moving?'moving':'object');
     const impact=Object.keys(o.tested).length>0;
     const signals={
       recency:last?Math.exp(-(step.t-last.t)/5):1,
       frequency:Math.min(count/8,1),novelty:1/count,
       relevance:impact||note?1:role==='terrain'?0:o.moving?.8:.35,
       confidence:o.score??(o.label==='patch'?.2:1),surprise:mistakes.has(o.id)?1:0,
       consequence:impact?1:role==='enemy'||role==='treasure'?.6:0,
       importance:Math.max(note?.priority??0,o.importance??0)
     };
     const score=scoreMemory(signals);
     const duration=note?.lifetime??({enemy:'encounter',treasure:'mission',npc:'persistent',terrain:'seconds'}[role]||
       (impact||score>=.72?'persistent':score>=.46?'encounter':'seconds'));
     o.retention={score,signals,lifetime:duration};
     history.delete(id);
     history.set(id,{t:step.t,count});
   }
   while(history.size>1024)history.delete(history.keys().next().value);
   return step;
 };
}
