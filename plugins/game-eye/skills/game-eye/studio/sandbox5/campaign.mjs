import {count,id,num,strict,list,unique} from './common.mjs';

function names(items=[]){
  const result=list(items,30,0).map(id);
  if(new Set(result).size!==result.length)throw Error('Duplicate campaign reference');
  return result;
}
function stock(input={}){
  if(!input||typeof input!=='object'||Array.isArray(input))throw Error('Expected stock table');
  const result=Object.create(null);
  for(const [key,n] of list(Object.entries(input),32,0))result[id(key)]=count(n,0,1e9,'resource');
  return result;
}
function quest(source){
  strict(source,['id','kind','minutes','next','cost','reward','requires','flags','unlock']);
  const kind=source.kind??'quest';
  if(!['quest','dialogue','ending','story'].includes(kind))throw Error('Invalid quest type');
  const next=names(source.next);
  if(kind==='ending'&&next.length)throw Error('An ending cannot have successors');
  return {id:source.id,kind,minutes:num(source.minutes??1),next,cost:stock(source.cost),
    reward:stock(source.reward),requires:names(source.requires),flags:names(source.flags),unlock:names(source.unlock)};
}
function prepare(profile){
  strict(profile,['id','stock','flags']);
  return {stock:stock(profile.stock),flags:new Set(names(profile.flags)),route:[],minutes:0};
}
function blocker(node,state){
  if(!node)return 'missing destination';
  if(state.route.includes(node.id))return 'already completed';
  for(const key of node.requires)if(!state.route.includes(key))return 'needs quest '+key;
  for(const key of node.flags)if(!state.flags.has(key))return 'needs unlock '+key;
  for(const [key,cost] of Object.entries(node.cost))
    if((state.stock[key]??0)<cost)return 'requires '+cost+' '+key;
  return null;
}
function advance(node,state){
  const next=Object.assign(Object.create(null),state.stock);
  for(const [k,n] of Object.entries(node.cost))next[k]=(next[k]??0)-n;
  for(const [k,n] of Object.entries(node.reward))next[k]=(next[k]??0)+n;
  return {stock:next,route:[...state.route,node.id],flags:new Set([...state.flags,...node.unlock]),minutes:state.minutes+node.minutes};
}
function traceLinks(nodes,warn){
  const edges=[],processed=new Set(),chain=new Set();
  function visit(node){
    if(!node||processed.has(node.id))return;
    if(chain.has(node.id)){
      warn('campaign.cycle.'+node.id,'Circular quest requirements',node.id+' requires a path back to itself.','error');
      return;
    }
    chain.add(node.id);
    for(const dependency of node.requires)visit(nodes.get(dependency));
    chain.delete(node.id);processed.add(node.id);
  }
  for(const node of nodes.values()){
    visit(node);
    for(const key of ['next','requires']){
      for(const to of node[key]){
        edges.push({from:node.id,to,kind:key});
        if(nodes.has(to))continue;
        const code=node.kind==='dialogue'&&key==='next'?'dialogue':'missing';
        warn('campaign.'+code+'.'+node.id+'.'+to,'Broken '+code+' reference',node.id+' points to missing '+to,'error');
      }
    }
  }
  return edges;
}

// Completed nodes are one-shot. A route's inventory and unlocks are a
// function of the visited set, so order-equivalent states can be merged.
function explore(nodes,entry,profile,limit,warn){
  const queue=[{state:prepare(profile),next:[entry]}];
  const seen=new Set(),reached=new Map(),blocked=new Map(),deadlocks=[];
  let visits=0,truncated=false;
  search:while(queue.length){
    const {state,next}=queue.pop();
    let legal=0;
    for(const key of next){
      const node=nodes.get(key),why=blocker(node,state);
      if(why){blocked.set(key,why);continue}
      legal++;
      const signature=JSON.stringify([key,state.route.slice().sort()]);
      if(seen.has(signature))continue;
      if(visits>=limit){truncated=true;break search}
      visits++;seen.add(signature);
      const result=advance(node,state);
      if(!reached.has(key)||reached.get(key).minutes>result.minutes)
        reached.set(key,{id:key,minutes:result.minutes,route:result.route});
      if(node.kind!=='ending')queue.push({state:result,next:node.next});
    }
    if(!legal){
      const point=state.route.at(-1)??'start';
      if(deadlocks.length<30)deadlocks.push({point,route:state.route,blocked:next.map(to=>({to,reason:blocked.get(to)}))});
      warn('campaign.deadlock.'+profile.id+'.'+point,'No legal continuation',
        profile.id+' stops at '+point+'. '+(next.map(k=>k+' '+blocked.get(k)).join(', ')||'No successor or ending.'),'error');
    }
  }
  const milestones=[...reached.values()].sort((a,b)=>a.minutes-b.minutes);
  const endings=milestones.filter(m=>nodes.get(m.id).kind==='ending');
  if(truncated)warn('unverified.campaign.'+profile.id,'Exploration budget reached','Increase maxStates for '+profile.id+' or split the campaign.');
  else if(!endings.length)warn('campaign.noEnding.'+profile.id,'No reachable ending',profile.id+' cannot finish the story.','error');
  return {id:profile.id,visits,truncated,milestones,endings,deadlocks,
    blocked:[...blocked].filter(([k])=>!reached.has(k)).map(([to,reason])=>({to,reason}))};
}

export function campaign(plan,report,warn){
  strict(plan,['entry','nodes','profiles','maxStates','observed']);
  const nodes=new Map(unique(plan.nodes,120).map(q=>[q.id,quest(q)]));
  const entry=id(plan.entry),initial=unique(plan.profiles??[{id:'fresh'}],12);
  if(!nodes.has(entry))throw Error('Unknown campaign entry');
  const edges=traceLinks(nodes,warn);
  const limit=count(plan.maxStates??3000,1,30000,'state budget');
  if(limit*initial.length>60000)throw Error('Reduce campaign budget');
  const profiles=initial.map(p=>explore(nodes,entry,p,limit,warn));
  const reached=new Set(profiles.flatMap(p=>p.milestones.map(q=>q.id)));
  const missing=[...nodes.keys()].filter(key=>!reached.has(key));
  const complete=profiles.every(p=>!p.truncated);
  if(!complete)report.summary.exhaustive=false;
  else for(const key of missing)warn('campaign.unreachable.'+key,'Unreachable content',key+' cannot be reached from any configured profile.');
  report.summary.endings=new Set(profiles.flatMap(p=>p.endings.map(q=>q.id))).size;
  report.summary.reachable=reached.size;
  report.limitations.push('Each modeled node grants rewards once. Milestone times sum configured minutes. Reachability covers declared profiles and transitions.');
  const observations=plan.observed===undefined?[]:observe(plan.observed,initial,nodes,entry,warn);
  if(observations.length){
    report.kind='simulation and supplied observations';
    report.summary.campaignRuns=observations.length;
  }
  return {edges,profiles,observations,unreachable:complete?missing:[],unknown:complete?[]:missing};
}

function observe(records,profiles,nodes,entry,warn){
  return list(records,1440).map((record,i)=>{
    strict(record,['profile','steps','expected']);
    const profile=profiles.find(p=>p.id===record.profile);
    if(!profile)throw Error('Unknown campaign profile');
    let state=prepare(profile),next=[entry],matched=0;
    let finished=false;
    for(const step of list(record.steps,120,0)){
      strict(step,['id','flags','stock']);
      const key=id(step.id),node=nodes.get(key),suffix=profile.id+'.'+key;
      if(!next.includes(key)||blocker(node,state)){
        warn('campaign.transition.'+suffix,'Illegal story transition',profile.id+' reached '+key+' without meeting the modeled prerequisites.','error');
        finished=false;break;
      }
      state=advance(node,state);
      next=node.next;finished=node.kind==='ending';
      if(step.flags===undefined||step.stock===undefined){
        warn('unverified.campaign.snapshot.'+suffix,'Missing state snapshot','Include stock and flags for '+key);continue;
      }
      const actual=stock(step.stock),flags=names(step.flags);
      const wrongRewards=[...new Set([...Object.keys(actual),...Object.keys(state.stock)])].filter(k=>(actual[k]??0)!==(state.stock[k]??0));
      const wrongFlags=flags.length!==state.flags.size||flags.some(f=>!state.flags.has(f));
      if(wrongRewards.length)warn('campaign.reward.'+suffix,'Reward balance differs',key+' · '+wrongRewards.join(', '),'error');
      if(wrongFlags)warn('campaign.unlock.'+suffix,'Unlocks differ',key+' · check flag grants and removals.','error');
      if(!wrongRewards.length&&!wrongFlags)matched++;
    }
    if(record.expected!==undefined&&state.route.at(-1)!==id(record.expected)){
      warn('campaign.ending.'+profile.id+'.'+i,'Unexpected ending','The requested ending was '+record.expected+'.','error');
      finished=false;
    }
    if(!finished)warn('unverified.campaign.run.'+i,'Unfinished campaign',profile.id+' did not reach an ending.');
    return {profile:profile.id,matched,finished,steps:record.steps.length,ending:finished?state.route.at(-1):null};
  });
}
