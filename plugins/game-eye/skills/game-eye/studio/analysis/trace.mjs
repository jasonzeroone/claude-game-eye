// Input files are exported measurements. Never open a native profiler database.
const key=text=>text.trim().toLowerCase().replace(/[^a-z0-9]/g,'');
const aliases=new Map(Object.entries({
  frametime:'frameMs',frametimems:'frameMs',framems:'frameMs',durationms:'frameMs',
  gamethreadms:'cpuMs',cputimems:'cpuMs',cpums:'cpuMs',gpums:'gpuMs',gputimems:'gpuMs',
  allocatedmb:'allocatedMB',memorymb:'allocatedMB',usedmb:'allocatedMB',texturemb:'textureMB',
  drawcalls:'drawCalls',triangles:'triangles',gcbytes:'gcBytes',streamms:'streamMs',loadms:'loadMs',
  shaderms:'shaderMs',particles:'particles',x:'x',z:'z',object:'object',objectms:'objectMs',
}));

function fields(line) {
  const cells=[];
  let quoted=false,value='';
  for (let i=0;i<line.length;i++) {
    const ch=line[i];
    if (quoted&&ch==='"'&&line[i+1]==='"') { value+='"';i++; }
    else if (ch==='"') quoted=!quoted;
    else if (ch===','&&!quoted) { cells.push(value.trim());value=''; }
    else value+=ch;
  }
  if (quoted) throw Error('Unclosed CSV field.');
  cells.push(value.trim());
  return cells;
}

function number(s) {
  if (!s||!Number.isFinite(+s)) throw Error('Expected numeric trace sample.');
  return +s;
}

const timers=new Map(Object.entries({
  gameframe:'frameMs',frame:'frameMs',gamethread:'cpuMs',gpu:'gpuMs',gpuframe:'gpuMs',
  shadercompile:'shaderMs',levelstreaming:'streamMs',loadtime:'loadMs',
}));

function eventsToFrames(events) {
  if (!Array.isArray(events)||events.length>1000000) throw Error('Expected up to one million timing events.');
  const samples=events.filter(e=>e.ph==='X'&&timers.has(key(String(e.name)))&&Number.isFinite(e.ts)&&e.dur>=0&&Number.isFinite(e.dur))
    .sort((a,b)=>a.ts-b.ts);
  const frames=samples.filter(e=>timers.get(key(e.name))==='frameMs')
    .map(e=>({start:e.ts,end:e.ts+e.dur,frameMs:e.dur/1000}));
  if (!frames.length) throw Error('Trace requires complete Frame or GameFrame duration events.');
  if (frames.some((f,i)=>i&&f.start<frames[i-1].end)) throw Error('Overlapping Frame events. Export one frame track.');
  let n=0;
  for (const event of samples) {
    const metric=timers.get(key(event.name));
    if (metric==='frameMs') continue;
    while (n<frames.length&&event.ts>=frames[n].end) n++;
    if (n===frames.length) break;
    if (event.ts<frames[n].start) continue;
    // Maximum scope by start timestamp avoids counting nested regions twice.
    frames[n][metric]=Math.max(frames[n][metric]??0,event.dur/1000);
  }
  return frames;
}

export function readTrace(file,env) {
  const text=env.read(file).toString('utf8').trim();
  if (/\.json$/i.test(file)) {
    const data=JSON.parse(text);
    if (Array.isArray(data.frames)) return data.frames;
    return eventsToFrames(data.traceEvents??data);
  }
  if (!/\.csv$/i.test(file)) throw Error('Export a profiler CSV or Chrome Trace JSON file first.');
  const lines=text.split(/\r?\n/).filter(s=>s.trim().length);
  if (!lines.length||lines.length>500001) throw Error('Invalid number of CSV rows.');
  const header=fields(lines.shift()).map(key);
  const timer=header.indexOf('timername'),start=header.indexOf('starttime'),dur=header.indexOf('duration');
  if (timer>=0&&start>=0&&dur>=0) return eventsToFrames(lines.map(fields).map(row=>({
    name:row[timer],ts:number(row[start])*1e6,dur:number(row[dur])*1e6,ph:'X',
  })));
  const keys=header.map(k=>aliases.get(k));
  if (!keys.includes('frameMs')) throw Error('Expected a frameMs column or Unreal timing event columns.');
  return lines.map(line=>{
    const row=fields(line),sample={};
    if (row.length!==keys.length) throw Error('Unexpected CSV row length.');
    keys.forEach((k,i)=>{
      if (k&&row[i]!=='') sample[k]=k==='object'?row[i].slice(0,160):number(row[i]);
    });
    return sample;
  });
}
