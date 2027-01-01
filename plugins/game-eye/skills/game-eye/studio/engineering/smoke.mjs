import {createRequire} from 'node:module';
import {basename,join} from 'node:path';
import {mkdtempSync,writeFileSync} from 'node:fs';
import {origin,sandbox} from '../play/browser.mjs';
import {preflight} from '../development/preflight.mjs';
import {manifest} from '../readiness.mjs';
import {page as gallery,escape} from '../development/report.mjs';

function monitor(){
 const errors={runtimeErrors:0,invalidCoordinates:0,missingAssets:0,rejections:0};
 const frames={'2d':0,'3d':0};
 let previous=-1,priorMode;
 window.addEventListener('error',e=>{
  if(e.target!==window)errors.missingAssets++;
  else errors.runtimeErrors++;
 },true);
 window.addEventListener('unhandledrejection',()=>errors.rejections++);
 const vector=p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&(p.z===undefined||Number.isFinite(p.z));
 const tick=()=>{
  try{
   const s=window.__gameEyeVision?.();
   if(s&&Object.hasOwn(frames,s.mode)&&Number.isSafeInteger(s.frame)&&s.frame>=0){
    if(priorMode!==s.mode){previous=-1;priorMode=s.mode}
    if(s.frame>previous){frames[s.mode]++;previous=s.frame}
    if(!vector(s.player)||!Array.isArray(s.entities)||!s.entities.every(vector))errors.invalidCoordinates++;
   }
  }catch{errors.runtimeErrors++}
  requestAnimationFrame(tick);
 };
 requestAnimationFrame(tick);
 Object.defineProperty(window,'__eyeSmoke',{value:()=>({...errors,frames:{...frames}})});
}
async function open(ctx,{folder,allowPlay,chromium,headless=true}){
 if(!allowPlay)throw Error('Use --allow-play with an isolated offline build');
 const entry=ctx.resolveFile(folder+'/index.html');
 preflight(entry);
 const engine=chromium??createRequire(import.meta.url)('playwright').chromium;
 const browser=await engine.launch({headless,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND','--enable-unsafe-swiftshader']});
 try{
  const context=await browser.newContext({viewport:{width:1360,height:840},serviceWorkers:'block',acceptDownloads:false,hasTouch:true});
  await sandbox(context,entry);
  const page=await context.newPage();
  context.on('page',other=>{if(other!==page)other.close().catch(()=>{})});
  page.setDefaultTimeout(7000);
  return {page,browser};
 }catch(error){await browser.close();throw error}
}
export async function play(ctx,options){
 const {page,browser}=await open(ctx,{...options,headless:false});
 try{
  await page.goto(origin+'/index.html');
  await page.waitForEvent('close',{timeout:0});
 }finally{await browser.close()}
}
async function measure(ctx,dir,mode,options){
 const {browser,page}=await open(ctx,options);
 const failures=new Set();
 let pageErrors=0;
 const r={mode,frames:0,runtimeErrors:0,invalidCoordinates:0,missingAssets:0,rejections:0,images:[]};
 const snap=async label=>{
  const name=mode+'-'+label+'.png';
  await page.screenshot({path:join(dir,name),timeout:12000});
  r.images.push(name);
 };
 page.on('pageerror',()=>pageErrors++);
 page.on('crash',()=>pageErrors++);
 page.on('requestfailed',req=>failures.add(req.url()));
 page.on('response',res=>{if(res.status()>=400)failures.add(res.url())});
 try{
  await page.addInitScript(monitor);
  await page.goto(origin+'/index.html#'+mode,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(mode=>window.__eyeSmoke().frames[mode]>=60,mode,{timeout:30000});
  await snap('play');
  if(options.scenario)await options.scenario(page,r,snap);
 }catch{
  r.interrupted=true;
 }finally{
  try{
   const {frames,...counts}=await page.evaluate(()=>window.__eyeSmoke());
   for(const field of ['frames','runtimeErrors','invalidCoordinates','missingAssets','rejections']){
    const value=field==='frames'?frames[mode]:counts[field];
    if(!Number.isSafeInteger(value)||value<0)throw Error('Invalid runtime counter');
    r[field]=value;
   }
  }catch{r.interrupted=true}
  r.runtimeErrors=Math.max(pageErrors,r.runtimeErrors)+Number(!!r.interrupted);
  r.missingAssets=Math.max(failures.size,r.missingAssets);
  await browser.close();
 }
 return r;
}
export async function smoke(ctx,options){
 if(!options?.allowPlay)throw Error('Use --allow-play with an isolated offline build');
 const {folder,flat,cleanBuild}=options;
 const before=manifest(ctx,folder);
 const dir=mkdtempSync(join(ctx.directory('.eye/smoke',true),'check-'));
 const path='.eye/smoke/'+basename(dir);
 const runs=[];
 for(const mode of flat?['2d']:['2d','3d'])runs.push(await measure(ctx,dir,mode,options));
 const unchanged=manifest(ctx,folder).build===before.build;
 const evidence={kind:'browser',source:options.sourceDigest,build:before.build,cleanBuild:cleanBuild===true&&unchanged,runs};
 const pass=evidence.cleanBuild&&runs.every(r=>r.frames>=60&&!r.runtimeErrors&&!r.invalidCoordinates&&!r.missingAssets&&!r.rejections);
 writeFileSync(join(dir,'smoke.json'),JSON.stringify(evidence,null,2),{flag:'wx'});
 gallery({...ctx,out:dir},'index.html','Visual smoke review',
  '<p>'+ (pass?'Runtime checks passed':'Inspection blocked')+' · Review placement, depth and the HUD in each capture.</p>'+
  runs.map(r=>'<section><h2>'+escape(r.mode.toUpperCase())+' · '+escape(String(r.frames))+' frames</h2><code>'+escape(JSON.stringify({...r,images:undefined}))+
   '</code><div class="grid">'+r.images.map(name=>'<figure><img alt="Game capture" src="'+escape(name)+'"><figcaption>'+escape(name)+'</figcaption></figure>').join('')+'</div></section>').join(''));
 return {pass,file:path+'/smoke.json',gallery:path+'/index.html',...evidence};
}
