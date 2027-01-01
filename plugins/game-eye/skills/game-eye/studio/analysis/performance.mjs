const round = n=>+n.toFixed(3);
const rules = {
  frameMs:'Profile the slow frames and compare CPU and GPU timings.',
  cpuMs:'Inspect script, physics and garbage collection samples.',
  gpuMs:'Inspect shading, overdraw and render scale on the target GPU.',
  allocatedMB:'Compare snapshots after the same workload and cleanup.',
  gcBytes:'Reuse buffers and review per-frame allocations.',
  drawCalls:'Check batching, instancing and repeated materials.',
  triangles:'Inspect overdraw, LOD transitions and distant geometry.',
  textureMB:'Check mips, pixel formats and texture residency.',
  loadMs:'Profile asset dependencies, decompression and initialization.',
  shaderMs:'Identify graphics variants compiled during play.',
  streamMs:'Inspect level transitions and prefetch time.',
  particles:'Check emitter bounds and lifetime limits.',
};

function stats(series) {
  const sorted=series.slice().sort((a,b)=>a-b);
  const avg=series.reduce((sum,n)=>sum+n,0)/series.length;
  return {count:series.length,mean:round(avg),p95:round(sorted[Math.ceil(.95*sorted.length)-1]),max:sorted.at(-1)};
}

function trend(values) {
  const size=Math.floor(values.length/4);
  if (size<5) return null;
  const quartiles=Array.from({length:4},(_,i)=>stats(values.slice(size*i,size*(i+1))).mean);
  const total=quartiles[3]-quartiles[0];
  return {quartiles,growthMB:round(total),rising:total>Math.max(16,.05*quartiles[0]) &&
    quartiles.slice(1).every((n,i)=>n>quartiles[i])};
}

function heatmap(frames,target,env) {
  const cells=new Map();
  let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity;
  for (const f of frames) {
    if (![f.x,f.z,f.frameMs].every(Number.isFinite) || f.frameMs<0) continue;
    left=Math.min(left,f.x); right=Math.max(right,f.x);
    top=Math.min(top,f.z); bottom=Math.max(bottom,f.z);
  }
  if (!Number.isFinite(left)) return;
  for (const f of frames) {
    if (![f.x,f.z,f.frameMs].every(Number.isFinite) || f.frameMs<0) continue;
    const x=Math.floor(39*(f.x-left)/(right-left||1));
    const y=Math.floor(23*(f.z-top)/(bottom-top||1));
    const key=y*40+x, old=cells.get(key);
    if (!old || f.frameMs>old.ms) cells.set(key,{x,y,ms:f.frameMs});
  }
  const dots=Array.from(cells.values(),({x,y,ms})=>
    '<rect x="'+(20+x*20)+'" y="'+(55+y*20)+'" width="19" height="19" fill="'+
    (ms>target*2?'#f56960':ms>target?'#f8c35b':'#65d6b6')+'"><title>'+ms+' ms</title></rect>');
  env.write('Frame time by position','frame-times.svg',
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 840 570"><rect width="840" height="570" fill="#10212b"/>'+
    '<text x="20" y="32" fill="#eef" font-family="sans-serif">Worst frame per cell · green ≤ '+target+
    ' ms · gold ≤ '+round(2*target)+' ms · red above</text>'+dots.join('')+
    '<text x="20" y="558" fill="#eef" font-family="sans-serif">X '+left+' to '+right+' · Z '+top+' to '+bottom+' (down)</text></svg>');
}

export function verifyCounters(budgets={},env) {
  for(const key of Object.keys(budgets)){
    if(!Object.hasOwn(rules,key))continue;
    if(!Number.isFinite(budgets[key])||budgets[key]<0)throw Error('Invalid budget for '+key);
    if(!env.measurements.performance?.[key])env.issue('unverified.performance.'+key,'Missing '+key+' counter',
      'The requested budget cannot be evaluated. Capture this counter on the target device.');
  }
}

export function performanceReport(frames,budgets={},env,prior) {
  if (!Array.isArray(frames) || frames.length>500000) throw Error('Expected up to 500000 profiler frames.');
  const perf=env.measurements.performance={samples:frames.length};
  const limits={frameMs:16.667,shaderMs:8,streamMs:16.667,...budgets};
  for (const [key,suggestion] of Object.entries(rules)) {
    // Negative values are unavailable counters in the Unity Editor.
    const series=frames.map(f=>f[key]).filter(v=>Number.isFinite(v)&&v>=0);
    if (!series.length) continue;
    perf[key]=stats(series);
    const limit=limits[key];
    if (limit!==undefined && (!Number.isFinite(limit)||limit<0)) throw Error('Invalid budget for '+key);
    const metric=key==='frameMs'?'p95':'max';
    if (perf[key][metric]>limit)
      env.issue('performance.'+key,key+' exceeds budget',metric+' '+perf[key][metric]+' exceeds '+limit+'. '+suggestion);
    if (key==='allocatedMB') {
      perf.memory=trend(series);
      if (perf.memory?.rising)
        env.issue('performance.memory-growth','Sustained memory growth',
          'Mean allocation rose '+perf.memory.growthMB+' MiB across four windows. Repeat after warmup and compare retained allocations.');
    }
  }
  if (prior) {
    perf.delta={};
    for (const key of Object.keys(rules)) {
      if (!(perf[key]&&Number.isFinite(prior[key]?.p95))) continue;
      const diff=round(perf[key].p95-prior[key].p95);
      perf.delta[key]=diff;
      if (diff>Math.max(.1,.1*prior[key].p95)) env.issue('performance.regression.'+key,'Higher p95 '+key,
        'Up by '+diff+' from '+prior[key].p95+'. Confirm equivalent workloads, hardware and settings.');
    }
  }
  const byObject=new Map();
  for (const f of frames) if (typeof f.object==='string'&&Number.isFinite(f.objectMs??f.frameMs)) {
    const score=f.objectMs??f.frameMs;
    if (!byObject.has(f.object)||byObject.get(f.object).ms<score)
      byObject.set(f.object,{id:f.object,ms:score,attribution:Number.isFinite(f.objectMs)?'object':'associated frame'});
  }
  perf.expensive=[...byObject.values()].sort((a,b)=>b.ms-a.ms).slice(0,20);
  if (!perf.frameMs) { env.limitations.push('No frame durations were recorded.'); return; }
  env.summary.profiledFrames=perf.frameMs.count;
  env.summary.p95FrameMs=perf.frameMs.p95;
  const values=frames.filter(f=>Number.isFinite(f.frameMs)&&f.frameMs>0);
  const hitch=Math.max(2*limits.frameMs,1.5*perf.frameMs.p95);
  const slow=values.filter(f=>f.frameMs>hitch);
  perf.hitches=slow.length;
  perf.missed=values.filter(f=>f.frameMs>limits.frameMs).length;
  perf.jitterMs=values.length>1?round(values.slice(1).reduce((s,f,i)=>s+Math.abs(f.frameMs-values[i].frameMs),0)/(values.length-1)):null;
  if (slow.length) env.issue('performance.hitch','Long frames detected',
    slow.length+(slow.length===1?' frame':' frames')+' exceeded '+round(hitch)+' ms. Peak '+round(perf.frameMs.max)+' ms. Inspect the trace for blocking work.');
  if (perf.cpuMs && perf.gpuMs) {
    const ratio=perf.cpuMs.p95/Math.max(.001,perf.gpuMs.p95);
    perf.bottleneck=ratio>1.2?'CPU':ratio<1/1.2?'GPU':'balanced';
  }
  heatmap(values,limits.frameMs,env);
  env.limitations.push('Frame costs describe the recorded workload. Relative CPU and GPU timings suggest where to investigate. Growth alone cannot prove a leak.');
}
