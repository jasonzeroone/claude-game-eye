import {openSync,closeSync,readSync,writeSync,fstatSync,ftruncateSync,lstatSync,constants,unlinkSync,readdirSync} from 'node:fs';
import {setTimeout as sleep} from 'node:timers/promises';
import {join,dirname,delimiter} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {createHash} from 'node:crypto';

const maxBudget=1024**3,headerSize=64,payload=16384,slotSize=payload+40;
const defaultCapacity=128,maxCapacity=Math.floor((maxBudget-headerSize)/slotSize);
const digest=b=>createHash('sha256').update(b).digest();
const maxRead=512;
function encode(row){
 if(!row||typeof row!=='object'||Array.isArray(row))throw Error('Invalid recent observation');
 const data=Buffer.from(JSON.stringify(row,(_,v)=>{
   if(typeof v==='number'&&!Number.isFinite(v))throw Error('Invalid recent observation');
   return v;
 }));
 if(data.length>payload)throw Error('Recent observation exceeds 16 KiB');
 return data;
}

function header(capacity,sequence){
 const buf=Buffer.alloc(headerSize);
 buf.write('EYERING1');
 buf.writeUInt32LE(capacity,8);
 buf.writeDoubleLE(sequence,16);
 digest(buf.subarray(0,32)).copy(buf,32);
 return buf;
}
function state(buf,capacity){
 const sequence=buf.readDoubleLE(16);
 if(!Number.isSafeInteger(sequence)||sequence<0||!header(capacity,sequence).equals(buf))
   throw Error('Invalid recent memory header or capacity');
 return sequence;
}

function fileStorage(fd){
 return {mode:'file',
   read(offset,size){
     const data=Buffer.alloc(size);
     if(readSync(fd,data,0,size,offset)!==size)throw Error('Incomplete recent read');
     return data;
   },
   write(offset,data){
     if(writeSync(fd,data,0,data.length,offset)!==data.length)throw Error('Incomplete recent write');
   }
 };
}

// Only trusted installation roots. Never resolve an executable in the game directory.
function interpreter(){
 const locations=process.platform==='win32'?
   process.env.PATH?.split(delimiter).filter(path=>/^[a-z]:\\(?:Program Files\\)?Python3\d{1,2}\\?$/i.test(path)).map(path=>join(path,'python.exe')):
   ['/usr/bin/python3','/usr/local/bin/python3'];
 return locations?.find(p=>lstatSync(p,{throwIfNoEntry:false})?.isFile()||
   process.platform!=='win32'&&lstatSync(p,{throwIfNoEntry:false})?.isSymbolicLink());
}
async function mapFile(fd){
 const exe=interpreter();
 if(!exe)return;
 const script=fileURLToPath(new URL('./recent.py',import.meta.url));
 const child=spawn(exe,['-I','-S','-B','-u',script],{cwd:dirname(exe),windowsHide:true,
   stdio:['pipe','pipe','ignore',fd],env:process.platform==='win32'?{SystemRoot:process.env.SystemRoot}:{}});
 const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
 const done=new Promise(resolve=>{child.once('close',resolve);child.once('error',()=>resolve(-1))});
 child.stdin.on('error',()=>child.kill());
 async function next(){
   const timer=setTimeout(()=>child.kill(),5000);
   try{
     const line=await lines.next();
     if(line.done)throw Error('Recent memory companion closed');
     return line.value;
   }finally{clearTimeout(timer)}
 }
 try{
   if(await next()!=='ready')throw Error('Recent memory unavailable');
 }catch{child.kill();await done;return}
 return {mode:'mmap',
   async read(offset,size){
     child.stdin.write('r '+offset+' '+size+'\n');
     const data=Buffer.from(await next(),'base64');
     if(data.length!==size)throw Error('Incomplete recent read');
     return data;
   },
   async write(offset,data){
     child.stdin.write('w '+offset+' '+data.toString('base64')+'\n');
     if(await next()!=='ok')throw Error('Incomplete recent write');
   },
   async close(){child.stdin.end();if(await done!==0)throw Error('Recent memory flush failed')}
 };
}

async function exclusive(path,work){
 const lock=path+'.lock';
 for(let i=0;;i++){
   try{closeSync(openSync(lock,'wx',0o600));break}
   catch(error){
     if(error.code!=='EEXIST'||i>=100)throw Error('Recent memory is locked');
     await sleep(10);
   }
 }
 try{return await work()}finally{unlinkSync(lock)}
}

const denied=async()=>{throw Error('Recent memory is read-only')};
function ringBytes(capacity,budgetBytes){
 if(!Number.isInteger(capacity)||capacity<1||capacity>maxCapacity)throw Error('Invalid recent capacity');
 const bytes=headerSize+slotSize*capacity;
 if(!Number.isSafeInteger(budgetBytes)||budgetBytes>maxBudget||budgetBytes<bytes)throw Error('Invalid recent memory budget');
 return bytes;
}
export async function openRecent(ctx,{profile='default',capacity,mapped=true,readOnly=false,budgetBytes=maxBudget}={}){
 if(typeof profile!=='string'||!/^[a-z0-9][a-z0-9_-]{0,39}$/.test(profile))throw Error('Invalid recent profile');
 const initial=capacity===undefined?defaultCapacity:capacity;
 ringBytes(capacity===undefined?1:capacity,budgetBytes);
 const name='.eye/sight/recent/profile-'+profile+'.ring';
 if(readOnly){
   let path;
   try{path=ctx.resolveFile(name)}catch(e){
     if(e.code!=='ENOENT')throw e;
     return {mode:'file',capacity:initial,bytes:0,budgetBytes,append:denied,clear:denied,async read(){return []},async close(){}};
   }
   return connect(ctx,path,capacity,false,true,budgetBytes);
 }
 const dir=ctx.directory('.eye/sight/recent',true),path=join(dir,'profile-'+profile+'.ring');
 return exclusive(join(dir,'reserve'),async()=>{
   let total=lstatSync(path,{throwIfNoEntry:false})?0:ringBytes(initial,budgetBytes);
   for(const entry of readdirSync(dir)){
     if(!/^profile-.*\.ring$/i.test(entry))continue;
     total+=lstatSync(join(dir,entry)).size;
     if(total>budgetBytes)throw Error('Project recent memory budget exceeded');
   }
   return exclusive(path,()=>connect(ctx,path,capacity,mapped,false,budgetBytes));
 });
}

async function connect(ctx,path,capacity,mapped,readOnly,budgetBytes){
 const stat=lstatSync(path,{throwIfNoEntry:false});
 // Derive a bounded candidate from the length. The checked header must agree before mapping.
 if(capacity===undefined)capacity=stat?(stat.size-headerSize)/slotSize:defaultCapacity;
 const bytes=ringBytes(capacity,budgetBytes);
 if(stat&&(!stat.isFile()||stat.nlink!==1||stat.size!==bytes))throw Error('Unsafe recent memory file or capacity');
 const fd=openSync(path,readOnly||stat?(readOnly?constants.O_RDONLY:constants.O_RDWR)|(constants.O_NOFOLLOW??0):'wx+',0o600);
 let storage=fileStorage(fd);
 let closed=false;
 try{
   const opened=fstatSync(fd);
   if(!opened.isFile()||opened.nlink!==1||stat&&(opened.dev!==stat.dev||opened.ino!==stat.ino||opened.size!==bytes))throw Error('Recent file changed');
   if(!stat){
     ftruncateSync(fd,bytes);
     storage.write(0,header(capacity,0));
   }
   state(storage.read(0,headerSize),capacity);
   if(mapped)storage=await mapFile(fd)??storage;
 }catch(e){closeSync(fd);throw e}

 const offset=n=>headerSize+n%capacity*slotSize;
 const ops={
   async append(data){
     const sequence=state(await storage.read(0,headerSize),capacity);
     if(!Number.isSafeInteger(sequence+1))throw Error('Recent sequence exhausted');
     const slot=Buffer.alloc(slotSize);
     slot.writeDoubleLE(sequence+1);
     data.copy(slot,8);
     digest(slot.subarray(0,-32)).copy(slot,slotSize-32);
     await storage.write(offset(sequence),slot);
     await storage.write(0,header(capacity,sequence+1));
   },
   async read(limit=Math.min(capacity,maxRead)){
     if(!Number.isInteger(limit)||limit<0||limit>maxRead)throw Error('Invalid recent limit');
     const n=state(await storage.read(0,headerSize),capacity);
     const out=[];
     for(let i=n-Math.min(n,capacity,limit);i<n;i++){
       const slot=await storage.read(offset(i),slotSize);
       if(slot.readDoubleLE()!==i+1||!digest(slot.subarray(0,-32)).equals(slot.subarray(-32)))
         throw Error('Corrupt recent observation');
       const record=slot.subarray(8,-32),end=record.indexOf(0);
       const row=JSON.parse(record.toString('utf8',0,end<0?record.length:end));
       if(!row||typeof row!=='object'||Array.isArray(row))throw Error('Corrupt recent observation');
       out.push(row);
     }
     return out;
   },
   async clear(){
     await storage.write(0,header(capacity,0));
     const zero=Buffer.alloc(65536);
     for(let i=headerSize;i<bytes;i+=zero.length)await storage.write(i,zero.subarray(0,bytes-i));
   },
 };
 let tail=Promise.resolve(),closing;
 function run(work){
   if(closed)return Promise.reject(Error('Recent memory is closed'));
   const guard=readOnly?(_,fn)=>fn():exclusive;
   const next=tail.then(()=>{
     if(ctx.directory('.eye/sight/recent')!==dirname(path))throw Error('Recent directory changed');
     return guard(path,async()=>{
       const now=lstatSync(path),current=fstatSync(fd);
       if(!now.isFile()||current.nlink!==1||now.size!==bytes||now.ino!==current.ino||now.dev!==current.dev)
         throw Error('Recent file changed');
       return work();
     });
   });
   tail=next.catch(()=>{});
   return next;
 }
 return {mode:storage.mode,capacity,bytes,budgetBytes,
   append:readOnly?denied:async row=>{
     const data=encode(row);
     return run(()=>ops.append(data));
   },
   read:limit=>run(()=>ops.read(limit)),
   clear:readOnly?denied:()=>run(()=>ops.clear()),
   close(){
     closed=true;
     return closing??=tail.then(async()=>{try{await storage.close?.()}finally{closeSync(fd)}});
   }
 };
}
