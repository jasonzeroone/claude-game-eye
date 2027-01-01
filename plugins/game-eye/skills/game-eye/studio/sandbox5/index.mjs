import {readJSON} from '../context.mjs';
import {issue} from '../evidence.mjs';
import {strict} from './common.mjs';
import {combat} from './combat.mjs';
import {campaign} from './campaign.mjs';
import {population} from './population.mjs';
import {market} from './market.mjs';
import {rts} from './rts.mjs';
import {review} from './review.mjs';

const labs={combat,campaign,population,market,rts};
export function runCombat(plan,simulate){
  if(typeof simulate!=='function')throw Error('Supply a trusted local duel implementation');
  return experiment({combat:plan},undefined,simulate);
}

export function analyze(input,ctx){
  return experiment(input,ctx);
}

export async function runCampaign(plan,replay){
  if(typeof replay!=='function'||plan.observed!==undefined)throw Error('Supply a trusted local replay and a plan without observations');
  const planned=analyze({campaign:plan});
  const profiles=plan.profiles??[{id:'fresh'}],observed=[];
  for(const p of planned.campaign.profiles){
    for(const {route,id:expected} of p.endings){
      const profile=profiles.find(row=>row.id===p.id);
      const steps=await replay(structuredClone({profile,route}));
      observed.push({steps,profile:p.id,expected});
    }
  }
  if(!observed.length)throw Error('No campaign route to test');
  return analyze({campaign:{...plan,observed}});
}

function experiment(input,ctx,simulate){
  strict(input,Object.keys(labs));
  const report={kind:'simulation',summary:{},findings:[],limitations:[],artifacts:[]};
  const seen=new Set();
  const warn=(key,title,description,severity)=>{
    if(seen.has(key))return;
    if(seen.size>=1000)throw Error('Over 1000 distinct findings. Inspect a smaller scenario.');
    seen.add(key);
    report.findings.push(issue(key,title,description,severity));
  };
  for(const [name,run] of Object.entries(labs)){
    if(!Object.hasOwn(input,name))continue;
    const plan=typeof input[name]==='string'?readJSON(ctx.resolveFile(input[name])):input[name];
    report[name]=run(plan,report,warn,simulate);
  }
  if(!Object.keys(report.summary).length)throw Error('Choose a gameplay experiment');
  if(ctx?.out)report.artifacts.push(review(ctx,report));
  return report;
}
