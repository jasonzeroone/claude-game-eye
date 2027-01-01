import { parseArgs } from 'node:util';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { workspaceContext, readJSON, redact } from '../context.mjs';
import { captureAndroid, captureIOS } from './native.mjs';
import { simulate } from './browser.mjs';
import { analyze } from './index.mjs';

const string={type:'string'}, flag={type:'boolean'};
const device={app:string,label:string,hz:string,'offline-test-device':flag,simulator:flag};
const modes={
  browser:{plan:string,'allow-play':flag},
  android:{...device,serial:string,adb:string},
  ios:{...device,session:string,port:string},
};

export async function run([mode,...args]) {
  if (!Object.hasOwn(modes,mode)) throw Error('Choose browser, android or ios. See studio/devices/README.md.');
  const {values}=parseArgs({args,options:{root:string,...modes[mode]}});
  if (mode==='browser' && (!values['allow-play'] || !values.plan))
    throw Error('Trusted browser builds require --plan and --allow-play.');
  if (mode!=='browser' && !values['offline-test-device'])
    throw Error('Attached test devices require --offline-test-device and a foreground disposable build.');
  const context=workspaceContext(values.root??'.');
  const options={...values,offlineTestDevice:values['offline-test-device'],
    port:Number(values.port??4723),targetHz:Number(values.hz??60)};
  const folder=()=>mkdtempSync(join(context.directory('.eye/devices',true),'run-'));
  let data,out;
  if (mode==='browser') {
    const plan=readJSON(context.resolveFile(values.plan));
    out=folder();
    data=await simulate(plan,{...context,out});
  } else {
    const capture=mode==='ios'?captureIOS:captureAndroid;
    data={results:[await capture(options)]};
    out=folder();
  }
  const report=await analyze(data,context);
  const save=(name,value)=>writeFileSync(join(out,name),JSON.stringify(value,null,2)+'\n',{flag:'wx'});
  save('measurements.json',{results:data.results});
  save('report.json',report);
  if (data.layouts) for (const {label,ui} of data.layouts) save(label+'.ui.json',{ui});
  return {file:'.eye/devices/'+basename(out)+'/measurements.json',report};
}

if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {
    const {file,report}=await run(process.argv.slice(2));
    console.log(JSON.stringify({file,...report.summary,findings:report.findings},null,2));
    if (report.findings.some(item=>item.severity==='error')) process.exitCode=1;
  } catch (error) {
    console.error(redact(String(error.message).split('\n')[0]));
    process.exitCode=2;
  }
}
