import { createRequire } from 'node:module';
import { basename, dirname, join, resolve } from 'node:path';
import { realpathSync, statSync, mkdtempSync, renameSync, writeFileSync } from 'node:fs';
import { createTrace } from './trace.mjs';
import { privateFile } from '../context.mjs';
import { preflight } from '../development/preflight.mjs';

export const origin = 'http://127.0.0.1:32961';
const publicAsset = /\.(?:html?|m?js|css|wasm|data|json|bin|glb|gltf|png|webp|jpg|jpeg|gif|svg|ico|woff2?|ttf|mp3|wav|ogg|webm|mp4)$/i;

// This is a closed static distribution folder for a trusted developer test build.
// Never contact the game's normal host or reuse an existing browser context.
export async function sandbox(context, entry) {
  preflight(entry);
  const root = dirname(entry);
  await context.routeWebSocket('**/*', socket=>socket.close());
  await context.route('**/*', async route=>{
    const req = route.request();
    const url = new URL(req.url());
    try {
      const path = decodeURIComponent(url.pathname.slice(1));
      if (req.method() !== 'GET' || url.origin !== origin || !publicAsset.test(path) ||
          path.split('/').some(part=>!part || part.startsWith('.') || part==='node_modules' || privateFile.test(part) || /[:\\\0]/.test(part)))
        return route.abort();
      const file = join(root,path);
      if (realpathSync(file) !== file || !statSync(file).isFile() || (req.isNavigationRequest() && file !== entry))
        return route.abort();
      await route.fulfill({path:file,headers:{
        'Content-Security-Policy':"default-src 'self' data: blob: 'unsafe-inline' 'unsafe-eval'; frame-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'; connect-src 'self' blob: data:",
        'Permissions-Policy':'camera=(), microphone=(), geolocation=(), usb=(), payment=()',
        'Cache-Control':'no-store',
      }});
    } catch { await route.abort().catch(()=>{}); }
  });
}

export async function inspectGame(input, context, inspect) {
  const entry = realpathSync(context.resolveFile(input.entry));
  preflight(entry);
  if (!/\.html?$/i.test(entry)) throw Error('Use a local HTML playtest build.');
  const {chromium} = createRequire(resolve(context.root,'package.json'))('playwright');
  const browser = await chromium.launch({args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
  try {
    const dir = mkdtempSync(join(context.out,'play-'));
    const viewport = {width:1280,height:720};
    const scope = await browser.newContext({viewport,serviceWorkers:'block',acceptDownloads:false,
      ...(input.record && {recordVideo:{dir,size:viewport}})});
    await sandbox(scope,entry);
    const page = await scope.newPage();
    const trace = createTrace(page,dir,input);
    page.on('popup', popup=>popup.close().catch(()=>{}));
    await page.goto(origin+'/'+encodeURIComponent(basename(entry)),{waitUntil:'domcontentloaded', timeout:30000});
    const call = (method,value)=>page.evaluate(async ([method,value])=>{
      const game = window.__gameEyePlay;
      if (game?.disposable !== true || !['observe','reset','act'].every(key=>typeof game[key]==='function'))
        throw Error('Expected a disposable Game Eye playtest build.');
      await game[method](value);
      return game.observe();
    },[method,value]);
    const checkpoint = async () => {
      const handle = await page.evaluateHandle(async ()=>{
        const g=window.__gameEyePlay;
        if (g?.disposable && typeof g.save==='function' && typeof g.restore==='function')
          return {snapshot:structuredClone(await g.save())};
      });
      if (!await handle.evaluate(v=>!!v)) { await handle.dispose(); return null; }
      return {
        restore:()=>guard('restore',()=>handle.evaluate(async data=>{
          const g=window.__gameEyePlay;
          if (g?.disposable!==true) throw Error('Lost disposable bridge');
          await g.restore(structuredClone(data.snapshot));
          return g.observe();
        })),
        dispose:()=>handle.dispose(),
      };
    };
    let inputId, result, interrupted=false;
    const guard=async (id,task)=>{
      inputId=id;
      let timer;
      try {
        return await Promise.race([task(),new Promise((_,reject)=>{
          timer=setTimeout(()=>reject(Error('Game step timed out')),10000);
        })]);
      } catch (error) {
        if (error.message.includes('Expected a disposable')) throw Error('Expected a disposable Game Eye playtest build.');
        interrupted=true;
        throw error;
      } finally { clearTimeout(timer); }
    };
    try {
      result=await inspect({
        reset:seed=>guard('reset',()=>call('reset',seed)),
        act:id=>guard(id,()=>call('act',id)),
        checkpoint:()=>guard('save',checkpoint),
        mark:(stage,action,parent)=>guard(action,()=>trace.mark(stage,action,parent)),
      });
    } catch (error) {
      if (!interrupted) throw error;
      trace.interrupt(inputId);
      result={summary:{seed:input.seed,outcome:'interrupted',exhaustive:false},
        findings:[{id:'play.interrupted',severity:'error',title:'Playtest interrupted',
          detail:'Check the final recorded input '+inputId+' and the preceding game state.'}]};
    }
    const video = page.video();
    await scope.close();
    if (video) renameSync(await video.path(),join(dir,'play.webm'));
    const artifacts=trace.finish();
    const {cases=[], ...report}=result;
    for (const [index,scenario] of cases.entries()) {
      const file='case-'+(index+1)+'.json';
      writeFileSync(join(dir,file),JSON.stringify(scenario,null,2));
      artifacts.push({label:'Regression · '+(scenario.rule?.id ?? scenario.area),path:basename(dir)+'/'+file});
    }
    report.summary.browserErrors=trace.browserErrors;
    if (trace.browserErrors) report.findings.push({id:'play.console',severity:'error',
      title:'Browser errors during play',detail:trace.browserErrors+' error(s) logged. Check the timeline for associated inputs.'});
    return {...report,artifacts,limitations:[
      'Coverage is limited to actions and state exposed by this disposable build and seed.',
      ...(input.record?['Video times are approximate. Use checkpoint images and journal entries for exact decisions.']:[]),
    ]};
  } finally { await browser.close(); }
}
