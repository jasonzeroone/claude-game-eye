import {copyFileSync,mkdtempSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {createRequire} from 'node:module';
import {origin,sandbox} from '../play/browser.mjs';
import {targets} from './bench/markers.mjs';

export async function openBench(ctx,{allowPlay}={}){
  if(allowPlay!==true)throw Error('Use --allow-play with the local sight bench');
  const require=createRequire(import.meta.url);
  const {chromium}=require('playwright');
  const build=dirname(require.resolve('three'));
  const dir=mkdtempSync(join(ctx.directory('.eye/sight',true),'stage-'));
  for(const file of ['three.module.js','three.core.js'])copyFileSync(join(build,file),join(dir,file));
  copyFileSync(join(build,'..','LICENSE'),join(dir,'LICENSE'));
  for(const file of ['index.html','markers.mjs','range.mjs'])copyFileSync(new URL('./bench/'+file,import.meta.url),join(dir,file));

  const browser=await chromium.launch({args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND','--enable-unsafe-swiftshader']});
  try{
    const context=await browser.newContext({viewport:{width:960,height:540},serviceWorkers:'block',acceptDownloads:false});
    await sandbox(context,join(dir,'index.html'));
    const page=await context.newPage();
    let failed=false,closed=false;
    for(const name of ['pageerror','requestfailed','crash'])page.on(name,()=>{failed=true});
    page.on('response',r=>{if(r.status()>=400)failed=true});
    const check=()=>{
      if(closed)throw Error('Sight bench closed');
      if(failed)throw Error('Sight bench runtime or asset error');
    };
    await page.goto(origin+'/index.html');
    check();
    await page.waitForFunction(()=>window.rangeReady===true,null,{timeout:30000});
    check();
    return {
      targets:structuredClone(targets),
      async capture(){
        check();
        const {x,fx,t}=await page.evaluate(()=>window.rangeCamera());
        const png=await page.screenshot({timeout:10000});
        check();
        return {png,t,camera:{x,fx}};
      },
      async act(action){
        check();
        const dx=action?.dx;
        if(!Number.isFinite(dx)||Math.abs(dx)>1)throw Error('Expected horizontal dx between -1 and 1');
        await page.evaluate(dx=>window.rangeMove(dx),dx);
        check();
      },
      async close(){
        if(closed)return;
        closed=true;
        await browser.close();
      }
    };
  }catch(error){await browser.close();throw error}
}
