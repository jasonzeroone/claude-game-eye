import {relative,isAbsolute,join} from 'node:path';
import {statSync,readFileSync,writeFileSync} from 'node:fs';
import {redact,digest} from './context.mjs';

function optionsFor(message){
  if(/CS1002/.test(message))return ['Append the missing semicolon if this is a complete statement.',
    'Check for a missing delimiter or unfinished multiline expression on the previous line.'];
  if(/nullreference|undefined|nullptr/i.test(message))return ['Initialize the dependency before the failing callback.',
    'Guard optional objects and unsubscribe disposed owners before the next tick.'];
  if(/missing|not found|cannot open/i.test(message))return ['Restore the missing file or import.',
    'Update the reference after checking path case and the build manifest.'];
  return [advice(message),'Isolate the first failing call in a minimal scene and compare with the last working build.'];
}
const rules=[
  [/CS1002|expected ['"]?;|missing semicolon/i,'Check the statement terminator and the preceding line.'],
  [/nullreference|nullptr|undefined|cannot read properties/i,'Check object lifetime and initialization order at the reported frame.'],
  [/missing|not found|cannot open/i,'Check the reference, import path, case and build dependencies.'],
  [/timeout|blocked|stall/i,'Replay the preceding input. Inspect event delivery and the transition guard.'],
  [/memory|allocation/i,'Compare allocation samples and retained objects across repeated cycles.'],
  [/collision|overlap|clip/i,'Check bounds and coordinate spaces on the affected frame.'],
];
export function advice(text){
  return rules.find(([re])=>re.test(text))?.[1]??'Reproduce the checkpoint and compare the nearest changed source and measured state.';
}
const pathPattern=/((?:[A-Za-z]:[\\/])?[\w@. /\\-]+\.(?:cs|cpp|cc|h|hpp|mjs|ts|js|gd|gml|lua|luau|tsx|jsx))(?:(?:[:(])(\d+)(?:[:,]\d+)?\)?)/i;
function target(context,file) {
  const path=file.trim();
  const source=(isAbsolute(path)?relative(context.root,path):path).replaceAll('\\','/');
  try {
    const resolved=context.resolveFile(source);
    if(statSync(resolved).size>2e6)return;
    return {source,lines:readFileSync(resolved,'utf8').split(/\r?\n/)};
  }catch{return}
}

export function analyze({logs=[],links={}},context){
  if(!Array.isArray(logs)||(!logs.length&&!Object.keys(links).length))throw Error('Supply diagnostic logs or source mappings');
  const rows=new Map(),proposals=[];
  let unmapped=0;
  for(const log of logs){
    const file=context.resolveFile(log);
    if(statSync(file).size>32e6) throw Error('Use a shorter diagnostic log');
    const lines=readFileSync(file,'utf8').split(/\r?\n/);
    let recent='';
    for(const [index,raw] of lines.entries()) {
      const line=raw.slice(0,4096);
      const match=line.match(pathPattern);
      const fault=line.match(/\b(?:fatal(?: error)?|error|warning|assertion failed|\w*exception)\b(?:\s+([A-Z]{1,6}\d{3,6}))?/i);
      const unlinked=()=>{
        if(!fault)return;
        const severity=/warning/i.test(fault[0])?'warning':'error';
        const id=digest(log+'#'+index+fault[0]).slice(0,16);
        rows.set(id,{id,severity,title:'Unlinked '+severity+(fault[1]?' '+fault[1]:''),
          detail:'Inspect diagnostic log '+(logs.indexOf(log)+1)+' at line '+(index+1)+'. Source not established.'});
      };
      if(!match) {
        if(fault){recent=fault[0];unlinked();}
        continue;
      }
      const found=target(context,match[1].replace(/^\s*at\s+/,''));
      const n=Number(match[2]);
      if(!found || n<1 || n>found.lines.length){unmapped++;unlinked();continue;}
      const {source}=found;
      const message=redact((line.slice(match.index+match[0].length).replace(/^[:\s]+/,'') || recent || 'Stack frame').slice(0,320));
      const id=digest(source+'#'+n+':'+message).slice(0,16);
      if(rows.has(id)){rows.get(id).occurrences++;continue;}
      const fn=found.lines.slice(Math.max(0,n-80),n).reverse()
        .map(l=>l.match(/(?:function|void|func|class|int|bool|float|string|Task)\s+(\w+)\s*[({:]/)?.[1]).find(Boolean);
      const detail=message+' '+advice(message);
      rows.set(id,{id,title:'Inspect '+source+':'+n+(fn?' · '+fn:''),
        source,line:n,severity:/warn/i.test(message)?'warning':'error',detail,occurrences:1,alternatives:optionsFor(message)});
      const anchor=found.lines[n-1];
      if(/CS1002/.test(message) && /(?:=|return |[(]).*[^;{}]\s*$/.test(anchor) &&
        !anchor.includes('//') && redact(anchor)===anchor && found.lines.filter(l=>l===anchor).length===1)
        proposals.push({file:source,find:anchor,replace:anchor.trimEnd()+';',issue:id});
      recent='';
    }
  }
  for(const [id,hint] of Object.entries(links)){
    const found=target(context,hint.file);
    if(!found || !Number.isInteger(hint.line) || !found.lines[hint.line-1])throw Error('Check source mapping for '+id);
    rows.set(id,{id,source:found.source,line:hint.line,severity:'info',title:'Developer source link · '+id,detail:advice(id)});
  }
  const artifacts=[];
  if(context.out)for(const patch of proposals.slice(0,100)){
    const path='proposal-'+patch.issue+'.json';
    writeFileSync(join(context.out,path),JSON.stringify(patch,null,2),{flag:'wx',mode:0o600});
    artifacts.push({label:'Review candidate for '+patch.file,path});
  }
  return {findings:[...rows.values()],summary:{logs:logs.length,linked:[...rows.values()].filter(r=>r.source).length,
    unmapped,proposals:proposals.length},artifacts,proposals,
    limitations:['Locations come from diagnostics or explicit mappings. Suggested causes and candidate edits require developer review.']};
}
