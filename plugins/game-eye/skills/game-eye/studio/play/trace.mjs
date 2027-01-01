import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join, basename } from 'node:path';
import { createHash } from 'node:crypto';
import { captureUI } from '../analysis/browser.mjs';
import { redact } from '../context.mjs';
import { identifier, snapshotKey } from './contract.mjs';

// Save projected developer telemetry, never the opaque restore handles.
function positions(items) {
  if (!Array.isArray(items)) return [];
  return items.slice(0,128).filter(item=>identifier(item?.id) && Array.isArray(item.pos) &&
    [2,3].includes(item.pos.length) && item.pos.every(Number.isFinite)).map(({id,pos})=>({id,pos}));
}

export function createTrace(page,dir,input) {
  const recent=[], logs=[], frames=[];
  const start=performance.now();
  const elapsed=()=>Math.round(performance.now()-start);
  let sequence=0, bytes=0, browserErrors=0;
  const log=(type,text)=>{
    if (type==='exception' || type==='error') browserErrors++;
    if (logs.length<32) logs.push({type,ms:elapsed(),text:redact(text.slice(0,256))});
  };
  page.on('console',event=>{
    if (['warning','error'].includes(event.type())) log(event.type(),event.text());
  });
  page.on('pageerror',error=>log('exception',error.message));
  async function mark(stage,action,parent) {
    const frame=sequence++;
    frames.push({action,parent,key:snapshotKey(stage)});
    const row={frame,action,parent,ms:elapsed(),area:stage.area,
      state:redact(stage.state),entities:positions(stage.entities),logs:logs.splice(0)};
    if (input.ui) row.ui=await captureUI(page);
    if (frame<250) {
      row.picture='frame-'+frame+'.png';
      await page.screenshot({path:join(dir,row.picture),timeout:5000});
    }
    const encoded=JSON.stringify(row)+'\n';
    bytes+=Buffer.byteLength(encoded);
    if (bytes>128*1024*1024) throw Error('Playtest journal exceeded 128 MiB. Reduce the observation size.');
    appendFileSync(join(dir,'timeline.jsonl'),encoded);
    recent.push(row);
    if (recent.length>2000) recent.shift();
    return frame;
  }
  function interrupt(action) {
    const previous=recent.at(-1);
    const row={frame:sequence++,ms:elapsed(),action,parent:previous?.frame,area:previous?.area ?? 'Unknown',
      interrupted:true,entities:[],state:null,logs:logs.splice(0)};
    row.logs.push({ms:row.ms,type:'exception',text:'Input aborted or renderer unresponsive.'});
    appendFileSync(join(dir,'timeline.jsonl'),JSON.stringify(row)+'\n');
    recent.push(row);
  }
  function finish() {
    const html=readFileSync(new URL('./timeline.html',import.meta.url),'utf8');
    const script=readFileSync(new URL('./timeline.js',import.meta.url),'utf8').replaceAll('\r\n','\n');
    const digest=createHash('sha256').update(script).digest('base64');
    const payload=JSON.stringify({frames:recent,record:input.record,seed:input.seed,profile:input.profile})
      .replaceAll('<','\\u003c');
    const tokens={script,digest,payload};
    writeFileSync(join(dir,'timeline.html'),html.replace(/{{(script|digest|payload)}}/g,(_,name)=>tokens[name]));
    const artifact=(path,label)=>({path:basename(dir)+'/'+path,label});
    writeFileSync(join(dir,'actions.json'),JSON.stringify({version:1,kind:'timeline',seed:input.seed,frames}));
    const artifacts=[artifact('timeline.html','Inspect playtest'),artifact('timeline.jsonl','Timeline journal'),
      artifact('actions.json','Replay or rewind inputs')];
    if (input.record) artifacts.push(artifact('play.webm','Recorded gameplay'));
    return artifacts;
  }
  return {mark,finish,interrupt,get browserErrors() { return browserErrors; }};
}
