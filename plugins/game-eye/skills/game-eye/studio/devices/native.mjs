import { execFile } from 'node:child_process';
import { request } from 'node:http';
import { promisify } from 'node:util';
import { basename, isAbsolute } from 'node:path';
import { identifier, integer } from '../play/contract.mjs';

function requireTarget({offlineTestDevice,app,label,simulator,targetHz=60}) {
  if (offlineTestDevice!==true || !identifier(label) || typeof app!=='string' ||
      app.length>200 || !/^[A-Za-z][\w-]*(?:\.[A-Za-z][\w-]*)+$/.test(app) ||
      (simulator!==undefined && typeof simulator!=='boolean') ||
      !integer(targetHz,15,1000)) throw Error('Specify an offline test device, application ID, target Hz and label.');
  return {label,kind:simulator?'simulated':'physical',targetHz};
}

async function run(adb,args) {
  try {
    const {stdout}=await promisify(execFile)(adb,args,{encoding:'utf8',windowsHide:true,
      timeout:10000,maxBuffer:8*1024*1024});
    return stdout;
  } catch { throw Error('ADB read failed. Verify the local ADB server and authorized offline test device.'); }
}

function frames(output) {
  const values=[];
  let begin,end,flags;
  for (const line of output.split(/\r?\n/)) {
    const row=line.trim().split(',');
    if (row[0]==='Flags') {
      begin=row.indexOf('IntendedVsync');
      end=row.indexOf('FrameCompleted');
      flags=row.indexOf('Flags');
    } else if (begin>0 && end>0 && row[flags]==='0' && /^\d+$/.test(row[begin]) && /^\d+$/.test(row[end])) {
      const elapsed=Number(BigInt(row[end])-BigInt(row[begin]))/1e6;
      if (elapsed>=0.001 && elapsed<=3600000) values.push(elapsed);
    }
  }
  return values;
}

export async function captureAndroid(options,runAdb=run) {
  const meta=requireTarget(options);
  const {serial,app,adb}=options;
  if (typeof serial!=='string' || !/^[\da-z][\w.-]{0,127}$/i.test(serial) ||
      typeof adb!=='string' || !isAbsolute(adb) || /^[\\/]{2}/.test(adb) ||
      !/^adb(?:\.exe)?$/i.test(basename(adb))) throw Error('Use an absolute path to Android adb and an explicit local serial');
  const read=(...args)=>runAdb(adb,['-H','127.0.0.1','-P','5037','-s',serial,'shell',...args]);
  const verify=async()=>{
    const text=await read('dumpsys','window','displays');
    const active=text.match(/mCurrentFocus=Window\{[^\r\n{}]*?\s([\w.-]+)\//)?.[1];
    if (active!==app) throw Error('Offline test application must be in the foreground.');
  };
  await verify();
  const frameMs=frames(await read('dumpsys','gfxinfo',app,'framestats'));
  const status=await read('dumpsys','battery');
  const level=Number(status.match(/^\s*level:\s*(\d+)/m)?.[1]);
  const scale=Number(status.match(/^\s*scale:\s*(\d+)/m)?.[1]);
  const temp=Number(status.match(/^\s*temperature:\s*(-?\d+)/m)?.[1])/10;
  const size=await read('wm','size');
  const match=size.match(/Override size:\s*(\d+)x(\d+)/) ?? size.match(/Physical size:\s*(\d+)x(\d+)/);
  await verify();
  return {...meta,platform:'android',frameMs,frameSource:'gfxinfo',
    ...(match && {width:Number(match[1]),height:Number(match[2])}),
    ...(level>=0 && level<=scale && scale>0 && {batteryPct:100*level/scale}),
    ...(temp>=-50 && temp<=150 && {batteryC:temp})};
}


// Use an existing XCUITest session only. Keep the address, methods and paths fixed.
async function readAppium({session,port=4723},script) {
  const payload=script ? JSON.stringify({script:'mobile: '+script,args:[]}) : '';
  try {
    return await new Promise((resolve,reject)=>{
      const req=request({host:'127.0.0.1',port,method:script?'POST':'GET',agent:false,
        path:'/session/'+session+(script?'/execute/sync':'/window/rect'),
        headers:script?{'Content-Type':'application/json','Content-Length':Buffer.byteLength(payload)}:{},
        signal:AbortSignal.timeout(10000)}, async res=>{
        try {
          if (res.statusCode!==200) {res.destroy(); reject(); return;}
          let body='';
          for await (const chunk of res) {
            body+=chunk;
            if (body.length>65536) throw Error('Unexpected session response size');
          }
          resolve(JSON.parse(body).value);
        } catch {reject();}
      });
      req.on('error',reject);
      req.end(payload);
    });
  } catch {throw Error('Appium read failed. Check the existing loopback XCUITest session.');}
}

export async function captureIOS(options) {
  const meta=requireTarget(options);
  const {port=4723,session,app}=options;
  if (typeof session!=='string' || !/^[a-z0-9_-]{1,128}$/i.test(session) || !integer(port,1024,65535))
    throw Error('Invalid local Apple test session');
  const verify=async()=>{
    const active=await readAppium(options,'activeAppInfo');
    if (active?.bundleId!==app) throw Error('Offline test application must be in the foreground.');
  };
  await verify();
  const rect=await readAppium(options);
  const status=await readAppium(options,'batteryInfo');
  await verify();
  const level=status?.level;
  return {...meta,platform:'ios',frameMs:[],
    ...(Number.isFinite(rect?.width) && Number.isFinite(rect?.height) &&
        {width:Math.round(rect.width),height:Math.round(rect.height)}),
    ...(Number.isFinite(level) && level>=0 && level<=1 && {batteryPct:Math.round(level*100)})};
}
