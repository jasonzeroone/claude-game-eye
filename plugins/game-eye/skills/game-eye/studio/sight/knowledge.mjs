import {join} from 'node:path';
import {lstatSync,readFileSync,writeFileSync,renameSync,unlinkSync} from 'node:fs';
import {validLandmark} from './spatial.mjs';
import {rememberLesson,validExperience} from './retention.mjs';
import {encodeProfile,readProfile} from './database.mjs';
import {randomUUID} from 'node:crypto';
import {validAppearance} from './appearance.mjs';
import {validAffordance} from './tracker.mjs';
import {redact} from '../context.mjs';

const directory='.eye/sight/knowledge';
export function validLabel(value){
 return typeof value==='string'&&/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,63}$/u.test(value)&&
   value.trim()===value&&redact(value)===value&&!['unknown','patch'].includes(value);
}

const count=n=>Number.isSafeInteger(n)&&n>=0&&n<=1e9;
const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const list=(data,max,valid)=>Array.isArray(data)&&data.length<=max&&data.every(valid);
const shape=(data,n)=>data&&Object.keys(data).length===n;
function validPrior(q){
 return shape(q,5)&&validLabel(q.label)&&Number.isFinite(q.ay)&&Math.abs(q.ay)<1e7&&
   (q.space==='world'?q.width===0&&q.height===0&&q.ay<0:q.space==='screen'&&q.ay>0&&
      [q.width,q.height].every(n=>count(n)&&n>0&&n<=8192));
}
function validate(data,profile){
 if(data?.version===1&&shape(data,8))data={...data,version:2,landmarks:[],experiences:[]};
 if(!shape(data,10)||!list(data.landmarks,128,validLandmark)||!list(data.experiences,256,e=>e&&validLabel(e.label)&&validExperience(e))||!list(data.candidates,64,e=>shape(e,2)&&validLabel(e.label)&&validAppearance(e.vector))||!list(data.priors,128,validPrior)||data.version!==2||data.profile!==profile||!count(data.epoch)||
   !list(data.replays,1024,r=>shape(r,2)&&hash(r.key)&&validLabel(r.label))||
   !list(data.outcomes,256,o=>shape(o,4)&&validLabel(o.label)&&validAffordance(o.affordance)&&count(o.yes)&&count(o.no))||
   !list(data.examples,128,e=>shape(e,2)&&validLabel(e.label)&&validAppearance(e.vector)))
   throw Error('Invalid sight memory');
 return data;
}
function apply(data,{interactions:events,examples,lessons,candidates,landmarks,observations}){
 for(const {kind,label,priority,text} of observations){
   if(!['npc','mission','encounter','observation'].includes(kind)||data.experiences.some(e=>e.label===label&&e.kind===kind))continue;
   if(data.experiences.length<240)rememberLesson(data,{kind,label,priority,text});
 }
 for(const landmark of landmarks){
   if(!validLandmark(landmark))throw Error('Invalid world landmark');
   data.landmarks=data.landmarks.filter(e=>e.worldId!==landmark.worldId);
   data.landmarks.push(landmark);
 }
 data.landmarks=data.landmarks.slice(-128);
 for(const {label,affordance,success} of events){
   if(!validLabel(label)||!validAffordance(affordance)||typeof success!=='boolean')throw Error('Invalid sight outcome');
   let row=data.outcomes.find(o=>o.label===label&&o.affordance===affordance);
   if(!row)data.outcomes.push(row={label,affordance,yes:0,no:0});
   row[success?'yes':'no']++;
 }
 data.outcomes=data.outcomes.slice(-256);
 for(const {label,vector} of examples){
   if(!validLabel(label)||!validAppearance(vector))throw Error('Invalid sight example');
   const same=data.examples.filter(e=>e.label===label);
   if(same.some(e=>e.vector.every((n,i)=>n===vector[i])))continue;
   if(same.length>=8)data.examples.splice(data.examples.indexOf(same[0]),1);
   data.examples.push({label,vector});
 }
 data.examples=data.examples.slice(-128);
 for(const {label,vector} of candidates){
   if(!validLabel(label)||!validAppearance(vector))throw Error('Invalid tentative object');
   data.candidates=data.candidates.filter(e=>e.label!==label);
   data.candidates.push({label,vector});
 }
 data.candidates=data.candidates.slice(-64);
 for(const q of lessons){
   if(!validPrior(q))continue;
   const similar=p=>p.label===q.label&&p.space===q.space&&p.width===q.width&&p.height===q.height;
   const old=data.priors.find(similar);
   data.priors=data.priors.filter(p=>!similar(p));
   if(!old||Math.abs(q.ay-old.ay)<Math.abs(old.ay)*.2)data.priors.push(q);
 }
 data.priors=data.priors.slice(-128);
}

const blank=profile=>({version:2,landmarks:[],experiences:[],profile,epoch:0,replays:[],outcomes:[],examples:[],priors:[],candidates:[]});
export function readKnowledge(ctx,profile='default'){
 return access(ctx,profile,false);
}
export function openKnowledge(ctx,profile='default'){
 return access(ctx,profile,true);
}
function access(ctx,profile,write){
 if(typeof profile!=='string'||!/^[a-z0-9][a-z0-9_-]{0,39}$/.test(profile))throw Error('Invalid sight profile');
 let dir;
 try{dir=ctx.directory(directory,write)}
 catch(error){if(!write&&error.code==='ENOENT')return blank(profile);throw error}
 const file=join(dir,'profile-'+profile+'.sqlite');
 const legacy=join(dir,'profile-'+profile+'.json');
 function load(){
   const current=readProfile(file);
   let stat;
   try{stat=lstatSync(legacy)}catch(error){
     if(error.code!=='ENOENT')throw error;
     return current?validate(current,profile):blank(profile);
   }
   if(!stat.isFile()||stat.nlink!==1||stat.size>1024*1024)throw Error('Unsafe sight memory file');
   const data=validate(JSON.parse(readFileSync(legacy,'utf8')),profile);
   return current?validate(current,profile):data;
 }
 if(!write)return load();
 const previous=load(),pending=[];
 function update(change,publish){
   if(ctx.directory(directory)!==dir)throw Error('Sight directory changed');
   const lock=join(dir,'writer.lock'),temp=file+'.'+randomUUID();
   writeFileSync(lock,'',{flag:'wx',mode:0o600});
   // Keep publication and clearing of the recent ring under the same epoch check.
   let deferred=false;
   try{
     const data=load();
     if(data.epoch!==previous.epoch)throw Error('Sight memory was reset during this session');
     if(change(data)){
       writeFileSync(temp,encodeProfile(dir,validate(data,profile)),{flag:'wx',mode:0o600,flush:true});
       try{renameSync(temp,file)}catch(error){unlinkSync(temp);throw error}
     }
     pending.length=0;
     if(publish){
       deferred=true;
       return Promise.resolve().then(()=>publish(data)).finally(()=>unlinkSync(lock));
     }
   }finally{if(!deferred)unlinkSync(lock)}
 }
 function commit(key,publish){
   if(!pending.length&&!publish)return;
   if(key!=null&&!hash(key))throw Error('Invalid replay digest');
   return update(data=>{
     const seen=new Set(data.replays.filter(r=>r.key===key).map(r=>r.label));
     const fresh=new Set();
     const accept=row=>{
       if(seen.has(row.label)||!validLabel(row.label))return false;
       fresh.add(row.label);
       return true;
     };
     for(const {interactions,examples,lessons,candidates,landmarks,observations} of pending)apply(data,{
       interactions:interactions.filter(accept),examples:examples.filter(accept),lessons:lessons.filter(accept),candidates:candidates.filter(accept),landmarks:landmarks.filter(accept),observations:observations.filter(accept)
     });
     if(!fresh.size)return false;
     if(key)data.replays=data.replays.concat([...fresh].map(label=>({label,key}))).slice(-1024);
     return true;
   },publish);
 }
 function forget(label,publish){
   if(label!==undefined&&!validLabel(label))throw Error('Invalid sight label');
   return update(data=>{
     for(const key of ['outcomes','examples','priors','replays','candidates','experiences','landmarks'])data[key]=data[key].filter(row=>label&&row.label!==label);
     data.epoch++;
     return true;
   },publish);
 }
 function record({interactions=[],examples=[],lessons=[],candidates=[],landmarks=[],observations=[]}){
   if(interactions.length||examples.length||lessons.length||candidates.length||landmarks.length||observations.length)pending.push(structuredClone({interactions,examples,lessons,candidates,landmarks,observations}));
 }
 function remember(note,resolve=false){
   if(!validLabel(note?.label))throw Error('Invalid Mneme subject');
   update(data=>{rememberLesson(data,note,resolve);return true});
 }
 function forgetLocation(label){
   if(!validLabel(label))throw Error('Choose the subject to forget');
   update(data=>{data.landmarks=data.landmarks.filter(row=>row.label!==label);data.epoch++;return true});
 }
 function finishScope(scope){
   if(!['mission','encounter'].includes(scope))throw Error('Choose mission or encounter');
   update(data=>{
     data.landmarks=data.landmarks.filter(e=>e.scope!==scope&&e.scope!=='encounter');
     data.experiences=data.experiences.filter(e=>e.kind!==scope&&e.kind!=='encounter');
     data.epoch++;
     return true;
   });
 }
 const resolve=(label,text)=>remember({kind:'defect',label,text},true);
 return {recall:()=>structuredClone(previous),remember,resolve,forget,forgetLocation,finishScope,record,commit};
}
