import {analyze as inspectCapture} from '../analysis/index.mjs';
import {optimize} from './optimization.mjs';
import {inspectSequence} from './sequence.mjs';
import {readJSON} from '../context.mjs';
import {recentTimings} from '../evidence.mjs';

export async function analyze(input,context){
  let measured=false,baseline;
  if(input.file!==undefined){
    if(input.sequence||input.optimization)throw Error('Choose inline evidence or a capture file');
    const current=context.resolveFile(input.file);
    const {optimization,sequence,kind}=readJSON(current);
    measured=kind==='browser';
    if(input.beforeFile!==undefined){
      const prior=context.resolveFile(input.beforeFile);
      if(prior===current)throw Error('Use distinct before and after files');
      const earlier=readJSON(prior);
      if(!optimization?.after||!earlier?.optimization?.after||kind!==earlier.kind)
        throw Error('Use matching optimization capture formats');
      optimization.before=earlier.optimization.after;
      baseline=earlier.sequence;
    }
    input={...input,optimization,sequence};
  }else if(input.beforeFile!==undefined)throw Error('beforeFile also needs file');
  const {optimization,world,characters,visual,budgets}=input;
  if(!optimization&&!world&&!characters&&!visual&&!input.sequence)throw Error('Supply quality evidence');
  // Only the matched, explicit capture pair below can establish a performance change.
  const report=await inspectCapture({world,characters,visual,budgets,frames:optimization?.after?.samples},
    {...context,baseline:undefined});
  if(optimization){
    report.optimization=await optimize(optimization,report);
    report.recentTimings=recentTimings(optimization.after.samples);
  }
  if(input.sequence){
    if(baseline&&report.optimization?.comparable&&baseline.frames?.length!==input.sequence.frames?.length)
      throw Error('Expected matching image checkpoint counts');
    report.sequence=inspectSequence(input.sequence,context,report,report.optimization?.comparable?baseline?.frames:undefined);
  }
  if(measured)report.limitations.push('Browser timings are requestAnimationFrame intervals after the last action. They do not measure GPU time. Checkpoint images are separate shots.');
  return report;
}
