import {analyze as inspectUnreal} from '../unreal/index.mjs';
import {issue,rounded} from '../evidence.mjs';

const patterns={nanite:/nanite/i,lumen:/lumen/i,vsm:/virtual[ .:_-]*shadow|\bvsm\b|VSM[A-Z]/i,niagara:/niagara/i};

export async function profile({insights,budget={}},capture,r,ctx){
  r.rendering=capture.rendering;
  r.profile={};
  if(capture.nullRhi)r.limitations.push('NullRHI captured no GPU work. Separate Insights exports cannot establish rendering in this capture.');
  const imported=insights?await inspectUnreal({insights},ctx):undefined;
  if(imported)r.limitations.push(...imported.limitations,'Timer names identify a subsystem, not a CPU or GPU track. Inclusive means are per call, not per frame.');
  else r.limitations.push('Renderer settings are configuration. Supply a TimingInsights.ExportTimerStatistics CSV for measured timings.');
  for(const [family,pattern] of Object.entries(patterns)){
    const timers=r.profile[family]=(imported?.measurements.timers??[]).filter(t=>pattern.test(t.name)).sort((a,b)=>b.meanMs-a.meanMs);
    const limit=budget[family+'Ms'];
    if(limit==null)continue;
    if(!timers.length){
      r.findings.push(issue('unverified.profile.'+family,'No '+family+' timers','Capture the relevant pass and narrow the Insights export interval.'));
    }else if(timers[0].meanMs>limit){
      const {name,meanMs,calls}=timers[0];
      r.findings.push(issue('profile.'+family,'Timer budget exceeded',name+' averaged '+rounded(meanMs)+' ms over '+calls+' calls, budget '+limit+' ms.'));
    }
  }
}
