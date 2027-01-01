import { createHash } from 'node:crypto';
import { matches, identifier } from './contract.mjs';
import { checkRule } from './replay.mjs';

function keyOf(stage) {
  if (!identifier(stage.area) || !Array.isArray(stage.actions) || stage.actions.length>64 ||
      stage.actions.some(action=>!identifier(action.id) || ['reset','restore'].includes(action.id)) ||
      new Set(stage.actions.map(a=>a.id)).size!==stage.actions.length)
    throw Error('Invalid game observation. Use a stable area ID and up to 64 unique action IDs.');
  return createHash('sha256').update(JSON.stringify([stage.area,stage.state,
    stage.actions.map(a=>a.id).sort(),!!stage.terminal])).digest('hex');
}

const focus = {
  fighter:['combat','attack','enemy'], collector:['inventory','equipment','loot'],
  explorer:['explore','move'], quest:['tutorial','quest','mission'], cautious:['defend','heal'],
};

// Depth-first traversal with seeded tie breaking. Priority hints guide the search,
// but a goal is credited only when the state actually satisfies its predicate.
function choose(stage, options, key) {
  const {goals,profile,seed}=options;
  return stage.actions.map(({id,tags=[]})=>{
    const tie = createHash('sha256').update(seed+key+id).digest().readUInt32BE()/2**32;
    const preferred = tags.some(tag=>focus[profile].includes(tag));
    const goal = goals.some(g=>!g.inputs && tags.includes(g.path));
    return {id, priority: tie + (preferred?2:0) + (goal?4:0)};
  }).sort((a,b)=>a.priority-b.priority);
}

function path(node) {
  const inputs=[];
  for (let n=node;n.parent;n=n.parent) inputs.push(n.input);
  return inputs.reverse();
}

// Find strongly connected components iteratively, so a lengthy playtest can't
// blow the call stack. Loops with an exit are legitimate alternate routes.
function closedCycles(nodes) {
  const seen=new Set(), order=[], traps=[];
  for (const start of nodes) {
    if (seen.has(start)) continue;
    const jobs=[{node:start,i:0}];
    seen.add(start);
    while (jobs.length) {
      const job=jobs.at(-1);
      const next=job.node.links[job.i++];
      if (next) {
        if (!seen.has(next)) {
          seen.add(next);
          jobs.push({node:next,i:0});
        }
      } else {
        order.push(job.node);
        jobs.pop();
      }
    }
  }
  for (const first of order.reverse()) {
    if (!seen.delete(first)) continue;
    const component=new Set([first]);
    for (const node of component)
      for (const from of node.sources) if (seen.delete(from)) component.add(from);
    if (first.links.length && [...component].every(n=>n.links.every(to=>component.has(to))))
      traps.push({area:first.area,count:component.size});
  }
  return traps;
}

export async function explore(game,options) {
  const {seed,goals,expectedAreas,budget,seconds} = options;
  const deadline = Date.now()+seconds*1000;
  const areas = new Set(), visited = new Map(), stack=[], findings=[];
  const cases=[], checked=new Set();
  let steps=0, restores=0, current, frame;
  async function visit(stage,parent,input) {
    const key = keyOf(stage);
    frame=await game.mark(stage,input ?? 'reset',frame);
    const node=visited.get(key) ?? {key,parent,input,area:stage.area,links:[],sources:[],frame};
    if (parent) {
      parent.links.push(node);
      node.sources.push(parent);
    }
    current=node;
    if (visited.has(key)) return;
    visited.set(key,node);
    areas.add(stage.area);
    for (const goal of goals) if (!goal.inputs && matches(stage.state,goal)) goal.inputs=path(node);
    for (const rule of options.rules) {
      const pass=checkRule(stage,rule);
      if (pass===null) continue;
      checked.add(rule.id);
      if (!pass && !cases.some(c=>c.rule?.id===rule.id)) {
        findings.push({id:'rule.'+rule.id,severity:'error',title:'Invariant failed · '+rule.id,
          detail:rule.path+' failed '+rule.op+' at '+stage.area+', frame '+frame+'.'});
        cases.push({kind:'rule',rule,area:stage.area,inputs:path(node)});
      }
    }
    if (stage.terminal) return;
    if (!stage.actions.length) {
      if (!cases.some(c=>c.kind==='softlock' && c.area===stage.area))
        cases.push({kind:'softlock',area:stage.area,inputs:path(node)});
      findings.push({id:'softlock.'+stage.area,title:'Possible progression blocker',severity:'error',
        detail:stage.area+' has no legal actions and is not marked terminal.'});
      return;
    }
    const choices=choose(stage,options,key);
    if (choices.length>1) node.saved=await game.checkpoint();
    stack.push({node,choices});
  }
  await visit(await game.reset(seed));
  const diverged=()=>findings.push({id:'play.diverged',severity:'error',title:'Checkpoint diverged',
    detail:'Could not restore the recorded state or its legal actions at frame '+frame+'. Check reset, random number state and checkpoint data.'});
  search: while (stack.length && steps<budget && Date.now()<deadline) {
    const {node,choices}=stack.at(-1);
    if (current!==node) {
      let start;
      if (node.saved) {
        start=await node.saved.restore();
        restores++;
      } else {
        start=await game.reset(seed);
        frame=await game.mark(start,'reset');
        for (const id of path(node)) {
          if (Date.now()>=deadline) break search;
          if (!start.actions.some(action=>action.id===id)) { diverged(); break search; }
          start=await game.act(id);
          frame=await game.mark(start,id,frame);
        }
      }
      if (node.saved) frame=await game.mark(start,'restore',node.frame);
      if (keyOf(start)!==node.key) { diverged(); break; }
      if (Date.now()>=deadline) break;
    }
    const {id}=choices.pop();
    if (!choices.length) {
      stack.pop();
      await node.saved?.dispose();
      node.saved=null;
    }
    steps++;
    await visit(await game.act(id),node,id);
  }
  const exhaustive = !stack.length;
  if (exhaustive) for (const trap of closedCycles(visited.values()))
    findings.push({id:'cycle.'+trap.area,title:'Closed progression loop',severity:'warning',
      detail:trap.area+' enters a set of '+trap.count+' state(s) with no exposed exit.'});
  const miss = (name,kind) => findings.push({
    id:(exhaustive?'unreached.':'unverified.')+name, severity:exhaustive?'warning':'info',
    title:kind+' not reached',detail:name+(exhaustive?' was absent in the exposed state graph.':' was not reached before the search stopped.'),
  });
  for (const goal of goals) if (!goal.inputs) miss(goal.path,'Goal');
  for (const area of expectedAreas) if (!areas.has(area)) miss(area,'Area');
  return {summary:{seed,steps,restores,goalsReached:goals.filter(g=>g.inputs).length,exhaustive},
    goals,areas:[...areas],findings:[...findings,...options.rules.filter(r=>!checked.has(r.id)).map(rule=>({
      id:'unverified.rule.'+rule.id,title:'Invariant not checked',severity:'warning',
      detail:rule.path+' had no applicable observation.',
    }))],cases};
}
