#!/usr/bin/env node
import {parseArgs} from 'node:util';
import {createRequire} from 'node:module';
import {mkdtempSync,writeFileSync} from 'node:fs';
import {basename,join} from 'node:path';
import {origin,sandbox} from '../play/browser.mjs';
import {identifier,integer} from '../play/contract.mjs';
import {digest,workspaceContext,readJSON,redact} from '../context.mjs';

async function capture(){
  const {values}=parseArgs({options:{root:{type:'string'},plan:{type:'string'},'allow-play':{type:'boolean'}}});
  if(!values['allow-play'])throw Error('A trusted disposable project requires --allow-play');
  const ctx=workspaceContext(values.root??'.');
  const {entry,device,settings,width=1280,height=720,seed=1,actions,samples=60}=readJSON(ctx.resolveFile(values.plan));
  if(!identifier(device)||!identifier(settings)||!Array.isArray(actions)||!actions.length||actions.length>60||
    !actions.every(identifier)||!integer(width,240,2560)||!integer(height,200,1440)||
    !integer(seed,0,4294967295)||!integer(samples,30,600)||width*height*(actions.length+1)>100e6)
    throw Error('Invalid browser capture options');
  const html=ctx.resolveFile(entry);
  if(!/\.html?$/i.test(html))throw Error('Supply a local HTML development build');
  const {chromium}=createRequire(join(ctx.root,'package.json'))('playwright');
  const browser=await chromium.launch({args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
  let expired=false;
  const timeout=setTimeout(()=>{expired=true;browser.close().catch(()=>{})},90000);
  try{
    const scope=await browser.newContext({viewport:{width,height},serviceWorkers:'block',acceptDownloads:false});
    await sandbox(scope,html);
    const page=await scope.newPage();
    page.on('popup',p=>p.close().catch(()=>{}));
    await page.goto(origin+'/'+encodeURIComponent(basename(html)),{waitUntil:'load'});
    const out=mkdtempSync(join(ctx.directory('.eye/quality',true),'shots-'));
    const path='.eye/quality/'+basename(out)+'/';
    const frames=[];
    for(const action of [null,...actions]){
      const timeMs=await page.evaluate(async ({action,seed})=>{
        const game=window.__gameEyePlay;
        if(game?.disposable!==true)throw Error('Missing disposable interface');
        if(action===null)await game.reset(seed);
        else{
          const state=await game.observe();
          if(!state.actions.some(a=>a.id===action))throw Error('Unavailable action');
          await game.act(action);
        }
        return new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
      },{action,seed});
      const file='frame-'+frames.length+'.png';
      await page.screenshot({path:join(out,file),timeout:5000});
      // Action checkpoints are distinct shots and do not imply contiguous frames.
      frames.push({image:path+file,timeMs,cut:true});
    }
    const intervals=await page.evaluate(total=>new Promise(resolve=>{
      const series=[];
      let prior;
      function measure(now){
        if(prior!==undefined&&now>prior)series.push({frameMs:now-prior});
        prior=now;
        if(series.length===total)resolve(series);
        else requestAnimationFrame(measure);
      }
      requestAnimationFrame(measure);
    }),samples);
    const workload=digest(JSON.stringify([seed,actions,browser.version()]));
    const data={kind:'browser',sequence:{frames},optimization:{after:{
      device,settings,workload,resolution:[width,height],samples:intervals
    }}};
    writeFileSync(join(out,'capture.json'),JSON.stringify(data,null,2)+'\n',{flag:'wx'});
    return {file:path+'capture.json',shots:frames.length,samples};
  }catch{
    throw Error(expired?'Browser capture timed out':'Capture failed. Check the offline build, disposable interface and legal action order.');
  }finally{clearTimeout(timeout);await browser.close()}
}

try{console.log(JSON.stringify(await capture(),null,2))}
catch(error){console.error(redact(error.message));process.exitCode=2}
