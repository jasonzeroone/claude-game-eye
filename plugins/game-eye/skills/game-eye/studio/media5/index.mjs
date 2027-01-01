import {readJSON,digest} from '../context.mjs';
import {artifact,issue} from '../evidence.mjs';
import {list,number,requireValue,index,entries} from './checks.mjs';
import {reviewFrames} from './motion.mjs';
import {reviewEvents} from './events.mjs';
import {reviewMix} from './mix.mjs';

const defaults={gapMs:120,cameraMps:25,speedMps:12,jointMps:16,safeInset:.05,weightError:.02,
  penetrationM:.02,slideMps:.15,blendMs:100,syncMs:80,maxRepeats:4,repeatMs:1000,sourceM:.5,
  gainErrorDb:1,speechMarginDb:6,charactersPerSecond:20,lipMs:80};
export function analyze(input,ctx){
  const budget={...defaults};
  for(const [key,value] of entries(input.budget)){
    requireValue(Object.hasOwn(defaults,key),'Unknown media budget '+key);
    budget[key]=number(value,key==='repeatMs'?1:0,key==='safeInset'?0.5:1e8);
    if(key==='maxRepeats')requireValue(Number.isInteger(value),'Expected an integer repeat count');
  }
  const sequences=list(typeof input.sequences==='string'?readJSON(ctx.resolveFile(input.sequences)):input.sequences,100);
  requireValue(sequences.length,'Supply at least one sequence');
  const summary={sequences:sequences.length,frames:0,durationMs:0,exhaustive:true};
  const result={summary,findings:[],limitations:['Only submitted tracks are checked. Distances assume meters and Y up. Confirm suspected clipping and cuts on the original footage.'],sequences:[],artifacts:[]};
  const quota={bytes:256*1024*1024};
  for(const [name,seq] of index(sequences)){
    const stats={id:name,durationMs:number(seq.durationMs,1),issues:[],issueCount:0};
    const seen=new Map();
    function note(type,ms,title,detail,severity='warning'){
      if(type.startsWith('unverified.'))summary.exhaustive=false;
      stats.issueCount++;
      if(stats.issues.length<500)stats.issues.push({ms,type,detail});
      const key=type+'.'+digest(JSON.stringify([name,detail])).slice(0,16);
      if(seen.has(key)){seen.get(key).occurrences++;return;}
      if(result.findings.length>=1000){summary.exhaustive=false;return;}
      const finding={...issue(key,title,name+' at '+ms+' ms · '+detail,severity),occurrences:1};
      result.findings.push(finding);seen.set(key,finding);
    }
    const frames=list(typeof seq.frames==='string'?readJSON(ctx.resolveFile(seq.frames)):seq.frames,100000);
    const env={ctx,note,budget,summary:stats,seq};
    const voices=reviewEvents(env);
    reviewMix(env,voices,quota);
    requireValue(frames.length||stats.markers||voices.size||stats.clips?.length,'Supply frames, markers, WAV stems or voices');
    reviewFrames(frames,env);
    summary.frames+=frames.length;
    summary.durationMs+=stats.durationMs;
    result.sequences.push(stats);
  }
  if(result.sequences.some(s=>s.dialogue?.length))result.limitations.push('Speech margins compare aligned stem RMS. Audibility, spoken words and lip quality require listening and viewing.');
  if(result.sequences.some(s=>s.voices))result.limitations.push('Voice lifetimes and triggers describe logged playback. Confirm audible output separately.');
  if(ctx.out)result.artifacts.push(artifact(ctx,'media-review.json','Sequence review',result.sequences));
  return result;
}
