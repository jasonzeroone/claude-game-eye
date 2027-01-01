import {issue} from '../evidence.mjs';
import {artifacts} from './atlas.mjs';
import {navigation} from './navigation.mjs';
import {evaluate} from './sweep.mjs';
import {strict} from '../sandbox5/common.mjs';
import {geometry,read} from './geometry.mjs';

const keys=['grid','origin','cellSize','agentHeight','tolerance','ground','heights','maxStep',
  'locations','snapshot','editor','unreal','selection','fairnessRatio','resourceRadius','maxTravel','maxEmpty','events','sweep'];

export function analyze(input,ctx){
  return inspectMap(input,ctx).report;
}

export function runSeeds(input,generate){
  if(typeof generate!=='function'||!input.sweep)throw Error('Supply sweep settings and a trusted local generator');
  return inspectMap(input,undefined,generate).report;
}

export async function runRoutes(input,replay){
  if(typeof replay!=='function')throw Error('Supply a trusted movement adapter');
  const {m,report,warn}=inspectMap(input);
  let attempts=0,failures=0,work=0;
  for(const check of report.checks){
    if(!check.reachable)continue;
    const path=await replay(structuredClone(check));
    if(!Array.isArray(path)||(work+=path.length)>1e6)throw Error('Expected bounded replay paths');
    attempts++;
    let last=null,reason=null;
    for(const step of path){
      const k=m.at(step);
      if(m.mask[k])reason='Entered blocked cell';
      else if(last===null&&k!==m.at(check.origin))reason='Unexpected starting cell';
      else if(last!==null){
        const [x,y]=m.xy(last);
        if(Math.abs(x-step[0])+Math.abs(y-step[1])>1)reason='Skipped steps';
        if(Math.abs(m.floor[k]-m.floor[last])>m.maxStep)reason='Exceeded step height';
      }
      last=k;
      if(reason)break;
    }
    if(!reason&&last!==m.at(check.target))reason='Did not arrive';
    check.replay={passed:!reason,reason,samples:path.length};
    if(reason){
      failures++;
      warn('replay.'+check.from+'.'+check.to,'Movement replay diverged',reason+' on '+check.from+' to '+check.to,'error');
    }
  }
  report.summary.replays=attempts;report.summary.replayFailures=failures;
  if(attempts)report.kind='geometry and supplied replays';
  return report;
}

function inspectMap(input,ctx,generate){
  const plan=read(input.file??input,ctx);
  if(input.file!==undefined)strict(input,['file']);
  strict(plan,keys);
  const report={summary:{},findings:[],limitations:[],artifacts:[],kind:'geometry inspection'};
  const seen=new Set();
  const warn=(id,title,detail,severity)=>{
    if(seen.has(id))return;
    if(seen.size>=2000)throw Error('Split maps with over 2,000 findings');
    seen.add(id);report.findings.push(issue(id,title,detail,severity));
  };
  const m=geometry(plan,ctx,warn,report);
  const layers={blocked:Array.from(m.mask),density:Array.from(m.density),resources:Array.from(m.supplies)};
  report.map={width:m.w,height:m.h,cellSize:m.cellSize,origin:m.origin,locations:m.locations,layers};
  Object.assign(report.summary,{cells:m.n,starts:m.starts.length});
  navigation(m,plan,ctx,report,warn);
  if(plan.sweep!==undefined)evaluate(plan,m,ctx,report,warn,generate);
  if(ctx?.out)report.artifacts=artifacts(ctx,report);
  return {report,m,warn};
}
