import {mkdtempSync,writeFileSync} from 'node:fs';
import {basename,join} from 'node:path';
import {readJSON} from '../context.mjs';
import {inspect} from '../inspect.mjs';
import {render} from '../dashboard.mjs';
import {manifest} from '../readiness.mjs';
import {prepare} from './index.mjs';
import {play,smoke} from './smoke.mjs';

async function circuit(page,run,snap){
 const wait=(fn,arg)=>page.waitForFunction(fn,arg,{timeout:12000});
 const see=()=>page.evaluate(()=>window.__gameEyeVision());
 const key=code=>page.keyboard.press(code);
 const walk=async (code,axis,sign,target)=>{
  run.step=code;
  await page.keyboard.down(code);
  try{
   await wait(([axis,sign,target])=>sign*window.__gameEyeVision().player[axis]>=sign*target,[axis,sign,target]);
  }finally{await page.keyboard.up(code)}
 };
 const capture=async label=>{
  run.step=label;
  const {order,player}=await see();
  if(!order.includes('tower')||!order.includes('player')||
    (order.indexOf('player')>order.indexOf('tower'))!==(label==='front')||
    Math.abs(player.x)>1.25)throw Error('Unexpected tower crossing');
  await snap(label);
 };
 run.step='vision';
 await key('KeyR');
 await key('F1');
 await wait(()=>window.__gameEyeVision().debug);
 await snap('vision');
 await key('F1');
 await wait(()=>!window.__gameEyeVision().debug);
 await walk('KeyD','x',1,-.4);
 await capture('front');
 await walk('KeyD','x',1,2.5);
 await walk('KeyW','y',-1,-1.85);
 await walk('KeyA','x',-1,.4);
 await capture('behind');
 await walk('KeyA','x',-1,-2.6);
 await walk('KeyS','y',1,1.85);
 run.step='reset';
 await key('KeyR');
 await wait(()=>{const {player,score}=window.__gameEyeVision();return player.x===-3&&player.y===2&&score===0});
 for(const [label,width,height] of [['phone',390,844],['wide',1920,810]]){
   run.step=label;
   await page.setViewportSize({width,height});
   await wait(()=>document.documentElement.scrollWidth<=window.innerWidth);
   await snap(label);
 }
 delete run.step;
}

function receipt(ctx,folder,source){
 if(!/^web-[a-zA-Z0-9_-]+$/.test(folder))throw Error('Smoke needs a starter build receipt');
 const data=readJSON(ctx.resolveFile('.eye/builds/'+folder+'.json'));
 if(data.folder!==folder||data.build!==manifest(ctx,folder).build||data.source!==manifest(ctx,source).build)
   throw Error('Stale starter package. Build it again and use its new folder.');
 return data;
}

export async function run(ctx,options){
 const {op,folder,source,review,smoke:measurement}=options;
 const engineering={folder,source,review,smoke:measurement};
 if(op==='play')return play(ctx,options);
 if(op==='smoke'){
  const data=receipt(ctx,folder,source);
  const flat=data.three===null;
  if(options.flat&&!flat)throw Error('Smoke both views or build a 2D-only package first');
  const result=await smoke(ctx,{...options,flat,sourceDigest:data.source,cleanBuild:true,scenario:circuit});
  receipt(ctx,folder,source);
  return result;
 }
 if(op==='prepare'){
  const plan=prepare(ctx,engineering);
  const dir=mkdtempSync(join(ctx.directory('.eye/engineering',true),'review-'));
  writeFileSync(join(dir,'review.json'),JSON.stringify(plan,null,2)+'\n',{flag:'wx'});
  return {file:'.eye/engineering/'+basename(dir)+'/review.json',build:plan.build,criteria:plan.rows.length};
 }
 if(op!=='verify'||!review||!measurement)throw Error('Verification needs --review FILE and --smoke FILE');
 const report=await inspect(ctx.root,{name:'Game Eye engineering review',modules:{engineering},
  gate:{required:['engineering'],blockUnverified:true}},{render});
 const result=report.results.engineering;
 return {pass:report.gate.pass,summary:result.summary,error:result.error?result.findings[0]?.detail:undefined,
  dashboard:'.eye/studio/'+report.id+'/index.html'};
}
