// Numeric signal diagnostics only. No sample data is returned or copied to reports.
function inspectWave(id,b) {
  const fail=()=>{throw Error('Use an uncompressed RIFF WAV with PCM 8/16/24/32 or 32-bit float samples.');};
  if (b.length<44||b.toString('latin1',0,4)!=='RIFF'||b.toString('latin1',8,12)!=='WAVE') fail();
  const end=b.readUInt32LE(4)+8;
  if (end>b.length) fail();
  let fmt,data;
  for (let i=12;i+8<=end;) {
    const name=b.toString('latin1',i,i+4),n=b.readUInt32LE(i+4);
    if (i+8+n>end) fail();
    if (name==='fmt ') fmt=b.subarray(i+8,i+8+n);
    if (name==='data') data=b.subarray(i+8,i+8+n);
    i+=8+n+(n&1);
  }
  if (!data?.length||!fmt||fmt.length<16) fail();
  const type=fmt.readUInt16LE(),channels=fmt.readUInt16LE(2),rate=fmt.readUInt32LE(4);
  const stride=fmt.readUInt16LE(12),bits=fmt.readUInt16LE(14),width=bits/8;
  if (![1,3].includes(type)||![8,16,24,32].includes(bits)||type===3&&bits!==32||!channels||channels>32||
    !rate||stride!==channels*width||data.length%stride) fail();
  const frames=data.length/stride;
  let sum=0,peak=0,saturated=0,longest=0,maxSeam=0,dc=0;
  for (let channel=0;channel<channels;channel++) {
    let start=0,last=0,bias=0,run=0;
    for (let frame=0,i=channel*width;frame<frames;frame++,i+=stride) {
      const v=type===3?data.readFloatLE(i):bits===8?(data[i]-128)/128:data.readIntLE(i,width)/2**(bits-1);
      if (!Number.isFinite(v)) fail();
      if (!frame) start=v;
      last=v; peak=Math.max(peak,Math.abs(v)); sum+=v*v; bias+=v;
      if (Math.abs(v)>=(type===3?1:1-1/2**(bits-1))) { saturated++; longest=Math.max(longest,++run); }
      else run=0;
    }
    dc=Math.max(dc,Math.abs(bias/frames));
    maxSeam=Math.max(maxSeam,Math.abs(start-last));
  }
  const rms=Math.sqrt(sum/frames/channels);
  return {id,rate,bits,channels,durationMs:frames*1000/rate,peak,rmsDB:rms?20*Math.log10(rms):null,
    maxSeam,dc,saturated,longest,pcmBytes:data.length,floatBytes:frames*channels*4};
}

const xyz=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
function matchRequired(sorted,required,tolerance,measurements,env) {
  if (!Array.isArray(required)||required.length>200000||!Number.isFinite(tolerance)||tolerance<0)
    throw Error('Expected at most 200000 required cues and a nonnegative toleranceMs.');
  const byClip=new Map(),ids=new Set();
  for (const event of sorted) {
    if (!byClip.has(event.clip)) byClip.set(event.clip,{times:[],cursor:0});
    byClip.get(event.clip).times.push(event.startMs);
  }
  measurements.expected=required.length;
  measurements.matched=0;
  let missing=0;
  // Ordered matching with equal tolerance uses each observed event at most once.
  for (const cue of required.slice().sort((a,b)=>a.timeMs-b.timeMs)) {
    if (typeof cue.id!=='string'||!cue.id||ids.has(cue.id)||typeof cue.clip!=='string'||!cue.clip||
        !Number.isFinite(cue.timeMs)||cue.timeMs<0) throw Error('Each required cue needs a unique id, clip and timeMs.');
    ids.add(cue.id);
    const observed=byClip.get(cue.clip);
    if (observed) {
      while (observed.times[observed.cursor]<cue.timeMs-tolerance) observed.cursor++;
      if (observed.times[observed.cursor]<=cue.timeMs+tolerance) {
        observed.cursor++;
        measurements.matched++;
        continue;
      }
    }
    if (++missing<=500) env.issue('audio.unheard.'+cue.id,'Expected cue absent from events',
      cue.clip+' was expected within '+tolerance+' ms of '+cue.timeMs+' ms. Check the trigger and event capture.');
  }
  if (missing>500) env.limitations.push('Only the first 500 unmatched cues are listed.');
}

export function audioReport({clips=[],events=[],required=[],toleranceMs=80},env,budgets={}) {
  if (!Array.isArray(clips)||clips.length>256||!Array.isArray(events)||events.length>200000)
    throw Error('Expected at most 256 sound clips and 200000 timed events.');
  const measurements=env.measurements.audio={clips:[],events:events.length,unknownDuration:0,peakVoices:0,floatBytes:0};
  const byID=new Map(),groups=new Map(),issued=new Set();
  function note(key,title,detail) {
    if (!issued.has(key)) env.issue('audio.'+key,title,detail);
    issued.add(key);
  }
  for (const clip of clips) {
    const id=clip.id;
    if (typeof id!=='string'||!id||byID.has(id)) throw Error('Each audio clip needs a unique ID.');
    const stats=inspectWave(id,env.read(clip.file));
    byID.set(id,stats); measurements.clips.push(stats);
    measurements.floatBytes+=stats.floatBytes;
    if (stats.longest>=3||stats.peak>1) note('clip.'+id,'Possible clipping',id+' has a peak of '+stats.peak.toFixed(3)+
      ' and '+stats.longest+' consecutive full-scale samples. Check gain.');
    if (stats.peak<.0001) note('silent.'+id,'Near-silent clip',id+' peaks below 0.0001. Check the export.');
    if (stats.dc>.05) note('dc.'+id,'DC offset',id+' has an absolute channel mean over 5% of full scale.');
    if (clip.loop&&stats.maxSeam>.08)
      note('loop.'+id,'Possible loop discontinuity',id+' endpoint difference '+stats.maxSeam.toFixed(3)+'. Check the loop seam by ear.');
    if (clip.group&&stats.rmsDB!==null) {
      const levels=groups.get(clip.group)??[];
      levels.push(stats.rmsDB);
      groups.set(clip.group,levels);
    }
  }
  for (const [group,levels] of groups)
    if (Math.max(...levels)-Math.min(...levels)>8)
      note('level.'+group,'Uneven RMS levels',group+' spans more than 8 dB RMS. Check intended dynamics.');
  const changes=[],tails=new Map(),channels=new Map();
  const sorted=events.map((e,index)=>({...e,index})).sort((a,b)=>a.startMs-b.startMs);
  for (const e of sorted) {
    const stats=byID.get(e.clip);
    if (typeof e.clip!=='string'||!e.clip||!Number.isFinite(e.startMs)||e.startMs<0)
      throw Error('Expected a clip and nonnegative audio startMs.');
    if (!stats && !e.external) note('missing.'+e.clip,'Unlisted cue',e.clip+' has no matching clip in this analysis.');
    if (Number.isFinite(e.expectedMs)&&Math.abs(e.startMs-e.expectedMs)>80)
      note('sync.'+e.index,'Check cue synchronization',e.clip+' starts '+(e.startMs-e.expectedMs)+' ms from its animation or dialogue cue.');
    if (xyz(e.actorPosition)&&xyz(e.sourcePosition)&&Math.hypot(...e.actorPosition.map((v,i)=>v-e.sourcePosition[i]))>.5)
      note('spatial.'+e.index,'Sound source displaced',e.clip+' is over 0.5 m from its actor at '+e.startMs+' ms.');
    const duration=e.durationMs??stats?.durationMs;
    if (!Number.isFinite(duration)||duration<=0) { measurements.unknownDuration++; continue; }
    const end=e.startMs+duration;
    changes.push([e.startMs,1],[end,-1]);
    if (tails.get(e.clip)>e.startMs&&!e.allowOverlap)
      note('overlap.'+e.clip,'Repeated overlapping cue',e.clip+' plays over itself at '+e.startMs+' ms. Check voice limits.');
    tails.set(e.clip,Math.max(tails.get(e.clip)??0,end));
    if (e.bus) {
      const tail=channels.get(e.bus);
      if (tail!==undefined&&Number.isFinite(e.expectedGapMs)&&Math.abs(e.startMs-tail-e.expectedGapMs)>40)
        note('transition.'+e.index,'Unexpected transition',e.bus+' has a '+(e.startMs-tail)+' ms gap before '+e.clip+'. Negative values indicate overlap.');
      channels.set(e.bus,Math.max(tail??0,end));
    }
  }
  if (measurements.unknownDuration)
    env.limitations.push('Events without duration or measured WAV length were skipped for voice, overlap and transition checks.');
  matchRequired(sorted,required,toleranceMs,measurements,env);
  let voices=0;
  for (const [,delta] of changes.sort((a,b)=>a[0]-b[0]||a[1]-b[1]))
    measurements.peakVoices=Math.max(measurements.peakVoices,voices+=delta);
  env.summary.audioClips=clips.length;
  const memory=measurements.floatBytes/1048576;
  if (memory>budgets.audioMB) note('memory','Audio memory budget exceeded',memory.toFixed(2)+' MiB if all clips are decoded to float at once.');
  if (measurements.peakVoices>budgets.voices) note('voices','Voice budget exceeded',measurements.peakVoices+' potential simultaneous voices.');
  env.limitations.push('Waveform checks flag possible distortion and seam artifacts. Voice and memory estimates omit codec overhead and runtime mixing. A missing cue means absent from supplied data.');
}
