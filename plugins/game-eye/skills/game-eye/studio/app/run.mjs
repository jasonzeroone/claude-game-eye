#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { readFileSync, statSync, openSync, closeSync, readSync } from 'node:fs';
import { workspace } from './workspace.mjs';

// A virtual origin intercepted entirely inside this Playwright context.
// No listening server or directory of user files is exposed.
const origin='http://127.0.0.1:48991';
const content={
  '/scenarios.css':'scenarios.css','/scenarios.js':'scenarios.js',
  '/':'index.html','/ui.js':'ui.js','/scene.js':'scene.js','/app.css':'app.css',
};
const csp="default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; media-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
const headers={'Content-Security-Policy':csp,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};

function media(file,range,preview){
  const total=statSync(file).size;
  if(total>256*1024*1024||!total)throw Error('Invalid media size');
  const type=preview?'image/png':'video/webm';
  if(!range)return {headers,contentType:type,body:readFileSync(file)};
  const parts=range.match(/^bytes=(\d+)-(\d*)$/);
  if(!parts)throw Error('Invalid range');
  const start=Number(parts[1]);
  const end=Math.min(parts[2]?Number(parts[2]):total-1,total-1,start+2*1024*1024-1);
  if(start>end)throw Error('No such range');
  const body=Buffer.alloc(end-start+1);
  const fd=openSync(file,'r');
  try{if(readSync(fd,body,0,body.length,start)!==body.length)throw Error('Incomplete range')}
  finally{closeSync(fd)}
  return {status:206,contentType:type,body,headers:{...headers,'Accept-Ranges':'bytes',
    'Content-Range':'bytes '+start+'-'+end+'/'+total}};
}

export async function open({roots,headless=false,chromium,allowPlay=false,allowControl=false}) {
  const desk=workspace(roots,{allowPlay,allowControl,chromium});
  const engine=chromium??createRequire(import.meta.url)('playwright').chromium;
  const context=await engine.launchPersistentContext('',{
    headless,acceptDownloads:false,serviceWorkers:'block',
    viewport:headless?{width:1440,height:940}:null,
    args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND',
      '--no-first-run','--window-size=1440,960',...(headless?[]:['--app=about:blank'])],
    ignoreDefaultArgs:headless?[]:['about:blank']
  });
  const close=async()=>{desk.close();await context.close()};
  context.on('close',()=>desk.close());
  try{
    await context.routeWebSocket('**/*',socket=>socket.close());
    await context.route('**/*',async route=>{
      try{
        const request=route.request();
        const url=new URL(request.url());
        if(request.method()!=='GET'||url.origin!==origin)throw Error();
        const file=content[url.pathname];
        if(file){
          const contentType=file.endsWith('.html')?'text/html':file.endsWith('.css')?'text/css':'text/javascript';
          await route.fulfill({headers,contentType,body:readFileSync(new URL(file,import.meta.url))});
          return;
        }
        const match=url.pathname.match(/^\/media\/(\d+)\/(preview|run-[a-zA-Z0-9]{6})$/);
        if(!match)throw Error();
        const path=desk.media(Number(match[1]),match[2]);
        await route.fulfill(media(path,request.headers().range,match[2]==='preview'));
      }catch{await route.abort().catch(()=>{})}
    });
    const page=context.pages()[0]??await context.newPage();
    context.on('page',p=>{if(p!==page)p.close().catch(()=>{})});
    await page.exposeBinding('gameEye',async ({frame},input)=>{
      if(frame!==page.mainFrame()||frame.url()!==origin+'/')throw Error('Invalid client');
      return desk.request(input);
    });
    await page.goto(origin+'/');
    return {page,close};
  }catch(e){await close();throw e}
}

async function main(){
  const flag={type:'boolean'};
  const {values}=parseArgs({options:{root:{type:'string',multiple:true},demo:flag,
    'allow-play':flag,'allow-control':flag,help:flag}});
  if(values.help){
    console.log('node studio/app/run.mjs --root PROJECT [--root PROJECT ...] [--allow-play] [--allow-control] | --demo');
    return;
  }
  const roots=values.root??[];
  if(values.demo)roots.push(await (await import('./demo.mjs')).demo());
  const {page,close}=await open({roots,allowPlay:values['allow-play'],allowControl:values['allow-control']});
  try{await page.waitForEvent('close',{timeout:0})}finally{await close()}
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)
  main().catch(e=>{console.error(e.message);process.exitCode=1});
