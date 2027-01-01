import {parseArgs} from 'node:util';
import {workspaceContext,readJSON,redact} from '../context.mjs';
import {collect} from './collect.mjs';
import {analyze} from './index.mjs';

try {
  const flag={type:'boolean'},string={type:'string'};
  const {values:v}=parseArgs({options:{root:string,plan:string,'allow-play':flag,'offline-test-device':flag,
    adb:string,serial:string,session:string,port:string,app:string,label:string,hz:string,simulator:flag}});
  const deviceTarget={adb:v.adb,serial:v.serial,session:v.session,port:Number(v.port??4723),app:v.app,
    label:v.label,targetHz:Number(v.hz??60),simulator:v.simulator};
  const ctx=workspaceContext(v.root??'.');
  const abort=new AbortController();
  process.once('SIGINT',()=>abort.abort());
  const output=await collect(readJSON(ctx.resolveFile(v.plan)),ctx,{allowPlay:v['allow-play'],
    offlineTestDevice:v['offline-test-device'],deviceTarget,signal:abort.signal});
  const {summary,metrics,findings}=analyze(output,ctx);
  console.log(JSON.stringify({file:output.file,summary,metrics,findings},null,2));
  if(findings.some(f=>f.severity==='error'||f.id.startsWith('unverified.')))process.exitCode=1;
} catch(error){console.error(redact(error.message));process.exitCode=2}
