import {basename,join} from 'node:path';
import {closeSync,fstatSync,copyFileSync,constants,lstatSync,mkdtempSync,openSync,readFileSync,readSync,readdirSync,
  unlinkSync,writeFileSync} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import {gzipSync,gunzipSync} from 'node:zlib';
import {digest,redact} from '../context.mjs';
import {renderSight} from './report.mjs';
import {screenshot} from './pixels.mjs';

const MiB=1024*1024,limit=226*MiB,magic='EYEARCH1',headerBytes=24;
const options={flag:'wx',mode:0o600};
function folder(profile){
 if(typeof profile!=='string'||!/^[a-z0-9][a-z0-9_-]{0,39}$/.test(profile))throw Error('Invalid archive profile');
 return '.eye/sight/archives/profile-'+profile;
}
function location(profile,id){
 if(typeof id!=='string'||!/^[0-9a-f]{64}$/.test(id))throw Error('Invalid sight archive ID');
 return folder(profile)+'/'+id+'.eye';
}
function checked(path,max){
 const info=lstatSync(path);
 if(!info.isFile()||info.nlink!==1||info.size<1||info.size>max)throw Error('Unsafe sight archive file');
 return info.size;
}
function read(fd,offset,size){
 const data=Buffer.allocUnsafe(size);
 let n=0;
 while(n<size){
   const count=readSync(fd,data,n,size-n,offset+n);
   if(!count)throw Error('Incomplete sight archive');
   n+=count;
 }
 return data;
}
function metadata(ctx,profile,id,visit){
 const path=location(profile,id),file=ctx.resolveFile(path);
 const bytes=checked(file,limit),fd=openSync(file,'r');
 try{
   const head=read(fd,0,headerBytes);
   const created=head.readDoubleBE(8),frames=head.readUInt32BE(16),length=head.readUInt32BE(20);
   if(head.toString('latin1',0,8)!==magic||!Number.isSafeInteger(created)||created<0||
     frames<1||frames>120||length<1||length>33*MiB||length+headerBytes>=bytes)throw Error('Invalid archive header');
   const info={id,profile,frames,bytes,path,created};
   return visit?visit(fd,info,length):info;
 }finally{closeSync(fd)}
}
export function listArchives(ctx,{profile='default'}={}){
 let dir;
 try{dir=ctx.directory(folder(profile))}catch(error){
   if(error.code==='ENOENT')return [];
   throw error;
 }
 const list=[];
 for(const name of readdirSync(dir)){
   if(!/^[a-f0-9]{64}\.eye$/.test(name))continue;
   try{list.push(metadata(ctx,profile,name.slice(0,-4)))}catch{/* Skip partial or unrelated files. */}
 }
 return list.sort((a,b)=>b.created-a.created||a.id.localeCompare(b.id));
}

const fields=['frame','t','width','height','flow','camera','observed','inferred','predictions','calibration',
 'errors','action','physics','lines','spatial','image','sha256'];
function record(step){
 return Object.fromEntries(fields.filter(k=>Object.hasOwn(step,k)).map(k=>[k,step[k]]));
}
const imageName=i=>'frame-'+String(i+1).padStart(4,'0')+'.png';
function frames(steps,load){
 if(!Array.isArray(steps)||!steps.length||steps.length>120)throw Error('Invalid archive frame count');
 let total=0,pixels=0;
 return steps.map((step,i)=>{
   if(step.frame!==i+1||step.image!==imageName(i)||!Number.isFinite(step.t)||step.t<0||
      (i&&step.t<=steps[i-1].t)||!Array.isArray(step.lines)||step.lines.length!==5||
      step.lines.some(line=>typeof line!=='string')||
      ![step.observed,step.inferred,step.predictions].every(v=>Array.isArray(v)&&v.length<=128)||
      ![step.width,step.height].every(n=>Number.isSafeInteger(n)&&n>0&&n<=8192)||
      (pixels+=step.width*step.height)>128e6)throw Error('Invalid archived frame');
   const png=load(i);
   if((total+=png.length)>192*MiB||digest(png)!==step.sha256)throw Error('Sight image digest mismatch');
   const {width,height}=screenshot(png);
   if(width!==step.width||height!==step.height)throw Error('Archived image size mismatch');
   return png.length;
 });
}

function manifest(fd,info,length){
 const hash=createHash('sha256');
 for(let pos=0;pos<info.bytes;pos+=MiB)hash.update(read(fd,pos,Math.min(MiB,info.bytes-pos)));
 if(hash.digest('hex')!==info.id)throw Error('Sight archive digest mismatch');
 const packed=read(fd,headerBytes,length);
 const data=JSON.parse(gunzipSync(packed,{maxOutputLength:32*MiB}));
 if(data.profile!==info.profile||!Object.hasOwn(data,'reference')||Buffer.byteLength(JSON.stringify(data.reference))>MiB||
    !Array.isArray(data.steps)||!Array.isArray(data.lengths)||
    data.steps.length!==info.frames||data.lengths.length!==info.frames||
    data.steps.some((s,i)=>s?.image!==imageName(i)))throw Error('Invalid archive manifest');
 return data;
}

// Rotate only copies owned by this profile. Preserve damaged files for inspection.
function trim(ctx,newest){
 const entries=listArchives(ctx,newest);
 let keep=1,total=newest.bytes;
 for(const item of entries){
   if(item.id===newest.id)continue;
   if(keep<16&&total+item.bytes<=512*MiB){keep++;total+=item.bytes;continue}
   try{metadata(ctx,item.profile,item.id,manifest)}catch{continue}
   const file=ctx.resolveFile(item.path);
   checked(file,limit);
   unlinkSync(file);
 }
}

export function archiveRun(ctx,{profile='default',path,steps,reference={}}){
 const dir=ctx.directory(folder(profile),true);
 const lock=join(dir,'.writer');
 writeFileSync(lock,'',options);
 try{
   const result=pack(ctx,{profile,path,steps,reference},dir);
   trim(ctx,result);
   return result;
 }finally{unlinkSync(lock)}
}

function pack(ctx,{profile,path,steps,reference},dir){
 if(typeof path!=='string'||!/^\.eye\/sight\/run-[a-zA-Z0-9_-]{6}$/.test(path))throw Error('Invalid sight run');
 const tmp=join(dir,'.'+randomUUID()+'.tmp'),fd=openSync(tmp,'wx',0o600);
 try{
   const readFrame=i=>{
     const file=ctx.resolveFile(path+'/'+imageName(i));
     checked(file,32*MiB);
     return readFileSync(file);
   };
   if(Buffer.byteLength(JSON.stringify(reference))>MiB)throw Error('Archive metadata too large');
   const lengths=frames(steps,readFrame);
   const data=JSON.stringify({profile,steps:redact(steps.map(record)),lengths,reference:redact(reference)});
   if(Buffer.byteLength(data)>32*MiB)
     throw Error('Archive metadata too large');
   const packed=gzipSync(data),head=Buffer.alloc(headerBytes);
   head.write(magic);
   head.writeDoubleBE(Date.now(),8);
   head.writeUInt32BE(steps.length,16);
   head.writeUInt32BE(packed.length,20);
   // Store compressed PNGs without another encoding pass. Write one at a time.
   const hash=createHash('sha256');
   function add(data){writeFileSync(fd,data);hash.update(data)}
   add(head);add(packed);
   for(const [i,step] of steps.entries()){
     const png=readFrame(i);
     if(digest(png)!==step.sha256)throw Error('Sight image changed during archiving');
     add(png);
   }
   const id=hash.digest('hex');
   copyFileSync(tmp,join(dir,id+'.eye'),constants.COPYFILE_EXCL);
   return {id,profile,frames:steps.length,bytes:fstatSync(fd).size,path:location(profile,id),created:head.readDoubleBE(8)};
 }finally{closeSync(fd);unlinkSync(tmp)}
}

export function restoreRun(ctx,{profile='default',id}){
 return metadata(ctx,profile,id,(fd,info,length)=>{
   const saved=manifest(fd,info,length);
   const steps=redact(saved.steps.map(record)),lengths=saved.lengths,reference=redact(saved.reference);
   let offset=headerBytes+length;
   const starts=[];
   for(const n of lengths){
     if(!Number.isSafeInteger(n)||n<32||n>32*MiB)throw Error('Invalid archived image length');
     starts.push(offset);offset+=n;
   }
   if(offset!==info.bytes)throw Error('Invalid archive length');
   const load=i=>read(fd,starts[i],lengths[i]);
   frames(steps,load);
   const html=renderSight(steps);
   const dir=mkdtempSync(join(ctx.directory('.eye/sight'),'run-'));
   for(const [i,step] of steps.entries()){
     const png=load(i);
     if(digest(png)!==step.sha256)throw Error('Sight archive changed during restore');
     writeFileSync(join(dir,imageName(i)),png,options);
   }
   writeFileSync(join(dir,'steps.jsonl'),steps.map(s=>JSON.stringify(s)+'\n').join(''),options);
   writeFileSync(join(dir,'index.html'),html,options);
   return {id,frames:steps.length,path:'.eye/sight/'+basename(dir),reference};
 });
}
