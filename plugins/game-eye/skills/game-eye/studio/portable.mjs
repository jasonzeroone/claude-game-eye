#!/usr/bin/env node
import {createRequire} from 'node:module';
import {parseArgs} from 'node:util';
import {mkdtempSync,writeFileSync,copyFileSync,constants,unlinkSync,rmdirSync,existsSync} from 'node:fs';
import {basename,join,posix} from 'node:path';
import {workspaceContext,readJSON,redact} from './context.mjs';
import {identifier} from './play/contract.mjs';
import {origin,sandbox} from './play/browser.mjs';
import {manifest} from './readiness.mjs';

function install(ctx,source,stage,pack){
  const root=stage.directory('game',true);
  for(const [file] of pack.entries){
    const dir=posix.dirname(file);
    if(dir!=='.')stage.directory('game/'+dir,true);
    copyFileSync(ctx.resolveFile(source+'/'+file),join(root,file),constants.COPYFILE_EXCL);
  }
  if(manifest(stage,'game').build!==pack.build)throw Error('Package copy did not match the input');
}
function remove(stage,pack){
  if(manifest(stage,'game').build!==pack.build)throw Error('Refusing to remove a modified staging copy');
  const dirs=new Set(['game']);
  for(const [file] of pack.entries){
    const path='game/'+file;
    unlinkSync(stage.resolveFile(path));
    for(let d=posix.dirname(path);d!=='game';d=posix.dirname(d))dirs.add(d);
  }
  for(const dir of [...dirs].sort((a,b)=>b.length-a.length))rmdirSync(stage.directory(dir));
}
async function lifecycle(ctx,{from,to,entry,saveKey,checkpoint}){
  if(!/^[a-z0-9_-]+\.html$/i.test(entry)||!identifier(saveKey)||!identifier(checkpoint))throw Error('Expected an HTML entry, saveKey and synthetic checkpoint ID');
  const old=manifest(ctx,from),current=manifest(ctx,to);
  const root=mkdtempSync(join(ctx.directory('.eye/install',true),'run-'));
  const stage=workspaceContext(root),checks={};
  const browser=await createRequire(import.meta.url)('playwright').chromium.launch({args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
  let errors=0;
  async function open(){
    const scope=await browser.newContext({serviceWorkers:'block',acceptDownloads:false});
    await sandbox(scope,stage.resolveFile('game/'+entry));
    const page=await scope.newPage();
    page.on('popup',p=>p.close().catch(()=>{}));
    page.on('requestfailed',()=>errors++);
    page.on('pageerror',()=>errors++);
    page.on('console',m=>{if(m.type()==='error')errors++});
    await page.goto(origin+'/'+entry,{waitUntil:'load',timeout:15000});
    await page.locator('body[data-ready="ok"]').waitFor({state:'attached',timeout:5000});
    return {scope,page};
  }
  try {
    install(ctx,from,stage,old);
    const first=await open();
    checks.install=errors===0;
    await first.page.evaluate(([key,value])=>localStorage.setItem(key,value),[saveKey,checkpoint]);
    await first.page.reload({waitUntil:'load'});
    await first.page.waitForFunction(value=>document.body?.dataset.checkpoint===value,checkpoint,{timeout:5000});
    await first.page.goto('about:blank');
    remove(stage,old);
    install(ctx,to,stage,current);
    checks.update=manifest(stage,'game').build===current.build;
    await first.page.goto(origin+'/'+entry,{waitUntil:'load',timeout:15000});
    await first.page.locator('body[data-ready="ok"]').waitFor({state:'attached',timeout:5000});
    checks.save=await first.page.evaluate(value=>document.body.dataset.checkpoint===value,checkpoint);
    checks.offline=errors===0;
    await first.scope.close();
    remove(stage,current);
    checks.uninstall=!existsSync(join(root,'game'));
  }finally{await browser.close()}
  const result={receipt:'.eye/install/'+basename(root)+'/receipt.json',build:current.build,prior:old.build,checks};
  writeFileSync(join(root,'receipt.json'),JSON.stringify(result,null,2),{flag:'wx'});
  return result;
}
try{
  const string={type:'string'};
  const {values:v}=parseArgs({options:{root:string,plan:string,'allow-play':{type:'boolean'}}});
  if(!v['allow-play'])throw Error('Review both offline test packages and supply --allow-play');
  const ctx=workspaceContext(v.root??'.');
  const result=await lifecycle(ctx,readJSON(ctx.resolveFile(v.plan)));
  console.log(JSON.stringify(result,null,2));
  if(!Object.values(result.checks).every(Boolean))process.exitCode=1;
}catch(e){console.error(redact(e.message));process.exitCode=2}
