import {createReadStream,lstatSync,readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {homedir} from 'node:os';
import {isAbsolute,join,parse,sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {screenshot} from '../pixels.mjs';
import {validLabel} from '../knowledge.mjs';

const files=JSON.parse(readFileSync(new URL('./files.json',import.meta.url),'utf8'));

const runtime='node_modules/@huggingface/transformers/dist/transformers.node.mjs';

function detectorHome(){
  const custom=process.env.GAME_EYE_DETECTOR_HOME;
  const base=custom??homedir();
  if(!isAbsolute(base)||/^[/\\]{2}/.test(base)||(process.platform==='win32'&&!/^[a-z]:/i.test(base)))
    throw Error('Set GAME_EYE_DETECTOR_HOME to the trusted local runtime folder');
  return custom??join(base,'.game-eye','detector');
}

// Inspect every directory before descending. A junction can point at a network share.
function localFile(path){
  let current=parse(path).root,stat;
  for(const part of path.slice(current.length).split(sep)){
    current=join(current,part);
    stat=lstatSync(current,{throwIfNoEntry:false});
    if(!stat||stat.isSymbolicLink())return;
  }
  if(stat?.isFile())return stat;
}

export function detectorAvailable(){
  try{
    const home=detectorHome();
    return !!localFile(join(home,runtime))&&Object.entries(files).every(([file,[size]])=>
      localFile(join(home,'owlvit',file))?.size===size);
  }catch{return false}
}

async function verifyModel(home){
  for(const [name,[size,digest]] of Object.entries(files)){
    const path=join(home,'owlvit',name);
    const stat=localFile(path);
    if(!stat)throw Error('Missing offline detector file '+name+'. See studio/sight/detector/README.md.');
    const bad=()=>Error('Invalid offline detector file '+name);
    if(stat.size!==size)throw bad();
    const hash=createHash('sha256');
    for await(const chunk of createReadStream(path,{highWaterMark:1024*1024}))hash.update(chunk);
    if(hash.digest('hex')!==digest)throw bad();
  }
}

function image(RawImage,bytes){
  const {width,height,rows,channels}=screenshot(bytes);
  // Decode via the same bounded PNG path as sight. Premultiply RGBA on black.
  const rgb=new Uint8ClampedArray(width*height*3);
  for(let y=0,i=0;y<height;y++){
    for(let x=0,p=y*(1+width*channels)+1;x<width;x++,p+=channels){
      const alpha=channels===4?rows[p+3]/255:1;
      for(let c=0;c<3;c++)rgb[i++]=rows[p+c]*alpha;
    }
  }
  return new RawImage(rgb,width,height,3);
}

function overlaps(a,b){
  const dx=Math.min(a.x+a.w/2,b.x+b.w/2)-Math.max(a.x-a.w/2,b.x-b.w/2);
  const dy=Math.min(a.y+a.h/2,b.y+b.h/2)-Math.max(a.y-a.h/2,b.y-b.h/2);
  if(dx<=0||dy<=0)return false;
  const intersection=dx*dy;
  return intersection/(a.w*a.h+b.w*b.h-intersection)>.5;
}

export async function openDetector({labels,threshold=.08}={}){
  if(!Array.isArray(labels)||!labels.length||labels.length>32||labels.some(v=>!validLabel(v))||
     new Set(labels.map(v=>v.toLowerCase())).size!==labels.length)
    throw Error('Use 1 to 32 unique object labels');
  if(!Number.isFinite(threshold)||threshold<.01||threshold>1)throw Error('Use a score threshold from 0.01 to 1');
  const home=detectorHome();
  const names=Array.from(labels);
  const queries=names.map(name=>/^(a |an |the )/i.test(name)||!/[a-z]/i.test(name[0])
    ? name : (/^[aeiou]/i.test(name)?'an ':'a ')+name);
  if(new Set(queries.map(v=>v.toLowerCase())).size!==names.length)throw Error('Use unique object labels');
  const file=join(home,runtime);
  await verifyModel(home);
  if(!localFile(file))throw Error('Missing offline detector. See studio/sight/detector/README.md for installation.');
  // Separate this environment from applications already importing Transformers.js.
  const {pipeline,RawImage,env}=await import(pathToFileURL(file).href+'?game-eye');
  env.allowRemoteModels=false;
  env.useFSCache=false;
  const model=await pipeline('zero-shot-object-detection',join(home,'owlvit'),{
    local_files_only:true,device:'cpu',dtype:'fp32',session_options:{intraOpNumThreads:4}
  });
  let closed=false;
  return {
    async detect(png){
      if(closed)throw Error('Detector closed');
      const frame=image(RawImage,png);
      const rows=await model(frame,queries,{threshold});
      const result=[];
      for(const {label:prompt,box,score} of rows){
        const label=names[queries.indexOf(prompt)];
        if(!label||!Number.isFinite(score)||score<threshold||score>1)continue;
        const left=Math.max(0,box.xmin),top=Math.max(0,box.ymin);
        const right=Math.min(frame.width,box.xmax),bottom=Math.min(frame.height,box.ymax);
        if(!(right>left&&bottom>top))continue;
        const item={label,x:(left+right)/2,y:(top+bottom)/2,w:right-left,h:bottom-top,score};
        // The pipeline returns highest scores first. Resolve synonyms across labels.
        if(!result.some(existing=>overlaps(existing,item)))result.push(item);
        if(result.length>=48)break;
      }
      return result;
    },
    async close(){
      if(closed)return;
      closed=true;
      await model.dispose();
    }
  };
}
