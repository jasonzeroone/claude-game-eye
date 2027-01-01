import {issue,series,rounded} from './evidence.mjs';
import {identifier} from './play/contract.mjs';

function median(times){
  if(!times.length)return null;
  const sorted=times.slice().sort((a,b)=>a-b),i=Math.floor(times.length/2);
  return rounded((sorted[i]+sorted[sorted.length-1-i])/2);
}

export function analyze({sessions,feedback=[],targetSeconds=45,tutorial='tutorial'},ctx){
  if(!Array.isArray(sessions)||!sessions.length||sessions.length>200||!Number.isFinite(targetSeconds)||targetSeconds<=0)
    throw Error('Supply up to 200 sessions and a positive objective time target');
  if(!Array.isArray(feedback)||feedback.some(r=>r.consent!==true||!identifier(r.objective)||!Number.isInteger(r.rating)||r.rating<1||r.rating>5))
    throw Error('Only explicitly consented, anonymous 1–5 ratings may be compared');
  const stats=new Map(),findings=[];
  let events=0;
  for(const source of sessions){
    const local=new Map();
    let recent=[],last='',count=0;
    for(const row of series(ctx,source)){
      const {area,ms,action,objective=tutorial}=row;
      if(++events>200000||!identifier(area)||!identifier(objective)||!Number.isFinite(ms))throw Error('Use anonymous area and objective IDs with elapsed milliseconds');
      const s=local.get(objective)??{start:ms,actions:0,errors:0,longest:0,returns:0};
      local.set(objective,s);
      if(action==='reset'||action==='restore'){recent=[];last='';count=0;continue;}
      if(s.end!=null)continue;
      if(action){
        if(!identifier(action))throw Error('Expected action ID');
        s.actions++;
        count=last===action?count+1:1;
        last=action;s.longest=Math.max(s.longest,count);
      }
      if(row.failed===true)s.errors++;
      if(recent.at(-1)!==area&&recent.at(-2)===area)s.returns++;
      recent=[recent.at(-1),area];
      if(row.done===true||row.state?.[objective]?.done===true)s.end=ms;
    }
    for(const [id,s] of local){
      const a=stats.get(id)??{id,sessions:0,completions:[],attempts:0,errors:0,longest:0,returns:0};
      a.sessions++;a.errors+=s.errors;a.attempts+=s.actions;a.returns+=s.returns;
      a.longest=Math.max(a.longest,s.longest);
      if(s.end!=null)a.completions.push((s.end-s.start)/1000);
      stats.set(id,a);
    }
  }
  const objectives=[];
  for(const [id,s] of stats){
    const duration=median(s.completions),completion=rounded(s.completions.length/s.sessions);
    const rating=median(feedback.filter(r=>r.objective===id).map(r=>r.rating));
    const clues=[];
    function warn(key,title,detail){clues.push(key);findings.push(issue(key+'.'+id,title,id+' · '+detail))}
    if(s.returns>=3*s.sessions)warn('menu','Repeated navigation reversals',s.returns+' returns. Check whether the next destination is clear.');
    if(s.longest>=5)warn('repetition','Repeated input',s.longest+' consecutive attempts. Inspect response and feedback.');
    if(s.errors>=Math.max(2,s.attempts*.4)||completion<.6)warn('difficulty','High failure or abandonment rate',s.errors+' errors and '+Math.round(completion*100)+'% completion.');
    if(duration>targetSeconds)warn('delay','Slow objective completion',duration+' s median. Check instructions and travel distance.');
    const flagged=clues.length>0;
    if(rating!==null&&(rating<=2)!==flagged)warn('disagreement','Feedback and observed behavior differ','Review the session with a human tester.');
    objectives.push({id,sessions:s.sessions,medianSeconds:duration,completion,feedback:rating,clues});
  }
  return {summary:{sessions:sessions.length,events,objectives:objectives.length,ratings:feedback.length,
    tutorialCompletion:objectives.find(o=>o.id===tutorial)?.completion??null},objectives,findings,
    limitations:['Elapsed time and repeated actions are signals to review. They cannot determine comprehension or frustration. Use independent, anonymous sessions.']};
}
