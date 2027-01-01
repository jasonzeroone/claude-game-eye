import {readJSON} from '../context.mjs';
import {flowReport} from './flow.mjs';
import {automation} from './automation.mjs';
import {systemReport} from './systems.mjs';
import {profile} from './profile.mjs';
import {peers} from './peers.mjs';

export async function analyze(input,ctx){
  const capture=readJSON(ctx.resolveFile(input.capture));
  if(capture.engine!=='Unreal'||capture.deepVersion!==1||!Array.isArray(capture.actors)||!capture.actors.length)
    throw Error('Use a native Game Eye 5 Unreal capture with actors');
  const report={summary:{engine:'Unreal',map:capture.map,actors:capture.actors.length},findings:[],limitations:[],artifacts:[]};
  systemReport(capture,report,input.budget);
  if(input.peer)peers(capture,readJSON(ctx.resolveFile(input.peer)),report,input.budget?.driftCm);
  await profile(input,capture,report,ctx);
  flowReport(capture,report,ctx);
  if(input.automation)report.artifacts.push(automation(input.automation,capture,ctx));
  return report;
}
