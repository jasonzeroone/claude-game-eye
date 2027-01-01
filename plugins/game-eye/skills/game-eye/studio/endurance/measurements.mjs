import {join,posix} from 'node:path';
import {readFileSync,writeFileSync,statSync} from 'node:fs';
import {readJSON,digest} from '../context.mjs';

// Small recordings keep the single-file schema. Long sessions can exceed
// the workspace JSON size limit when several players report every second.
const rowsPerPart=10000;
export function saveMeasurements(folder,output) {
  const {samples,...meta}=output;
  if(samples.length>rowsPerPart){
    const parts=[];
    for(let at=0;at<samples.length;at+=rowsPerPart){
      const name='samples-'+parts.length+'.json';
      const chunk=JSON.stringify(samples.slice(at,at+rowsPerPart));
      writeFileSync(join(folder,name),chunk,{flag:'wx'});
      parts.push({name,sha256:digest(chunk)});
    }
    output={...meta,parts,sampleCount:samples.length};
  }
  writeFileSync(join(folder,'measurements.json'),JSON.stringify(output),{flag:'wx'});
}

export function loadMeasurements(ctx,file) {
  const data=readJSON(ctx.resolveFile(file));
  if(data.parts===undefined)return data;
  const directory=posix.dirname(file.replaceAll('\\','/'));
  if(!Array.isArray(data.parts)||!data.parts.length||data.parts.length>10||data.samples!==undefined)
    throw Error('Invalid sample parts');
  const samples=[];
  for(const [i,part] of data.parts.entries()){
    if(part.name!=='samples-'+i+'.json')throw Error('Unexpected sample part');
    const path=ctx.resolveFile(posix.join(directory,part.name));
    if(statSync(path).size>16*1024*1024)throw Error('Oversized sample part');
    const bytes=readFileSync(path);
    if(digest(bytes)!==part.sha256)throw Error('Changed sample part');
    const chunk=JSON.parse(bytes);
    if(!Array.isArray(chunk)||!chunk.length||chunk.length>rowsPerPart)throw Error('Invalid sample part');
    samples.push(...chunk);
  }
  if(samples.length!==data.sampleCount)throw Error('Missing sample part');
  return {...data,samples};
}
