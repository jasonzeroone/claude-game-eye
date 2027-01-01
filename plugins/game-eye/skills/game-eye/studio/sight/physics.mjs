const round=n=>Math.round(n*1e5)/1e5+0; // Normalize negative zero for JSON.
const triplet=(values,min)=>Array.isArray(values)&&values.length===3&&
  [0,1,2].every(i=>Number.isFinite(values[i])&&values[i]>min&&values[i]<1e9);
const difference=(a,b,dt=1)=>a.map((v,i)=>(v-b[i])/dt);
const at=(p,v,a,dt)=>p.map((n,i)=>n+dt*(v[i]+a[i]*dt/2));

// The velocity between two samples is the instantaneous velocity at the
// midpoint under constant acceleration. Fit against actual sample times.
function fit(history,prior){
  const origin=history[0].t;
  const slopes=history.slice(1).map(({p,t},i)=>({
    p:difference(p,history[i].p,t-history[i].t),t:((t-origin)+(history[i].t-origin))/2
  }));
  const v=slopes.at(-1);
  const a=slopes.slice(1).map(({p,t},i)=>difference(p,slopes[i].p,t-slopes[i].t));
  const stable=a.length>=2&&Math.hypot(...difference(a[1],a[0]))<=.15*Math.hypot(...a[1]);
  const acceleration=stable?a[1]:v.p.map(()=>0);
  const recalled=!!(prior&&slopes.length<3&&v.p[1]*prior.ay>0);
  if(recalled)acceleration[1]=prior.ay;
  const age=(history.at(-1).t-origin)-v.t;
  return {recalled,acceleration,velocity:v.p.map((n,i)=>n+acceleration[i]*age)};
}

const inside=(p,h)=>p.every((n,i)=>Math.abs(n)<=h[i]+1e-7);

// Relative motion reduces a pair of moving boxes to one point crossing
// expanded bounds. Entry can only happen at a face, even between frames.
function entry(p,v,a,h,dt){
  if(inside(p,h))return null;
  let earliest=null;
  function check(t){
    if(t>=0&&t<=dt+1e-9&&(earliest===null||t<earliest)&&inside(at(p,v,a,t),h))earliest=t;
  }
  for(let i=0;i<p.length;i++){
    for(const face of [-h[i],h[i]]){
      const c=p[i]-face,b=v[i];
      if(Math.abs(a[i])<1e-9){
        if(b!==0)check(-c/b);
      }else{
        const d=b*b-2*a[i]*c;
        if(d<0)continue;
        const q=-b-(b<0?-1:1)*Math.sqrt(d);
        check(q/a[i]);
        if(q!==0)check(2*c/q);
      }
    }
  }
  return earliest;
}

function compare(a,b,action,report){
  if(!a.velocity||!b.velocity||a.space!==b.space||!a.size||!b.size)return;
  const {space}=a,ids=[a.id,b.id];
  if(space==='screen'&&a.depth>0&&b.depth>0&&
      Math.max(a.depth,b.depth)>1.05*Math.min(a.depth,b.depth))return;
  const tag=ids.join(' and ')+(space==='screen'?' projected':' world bounds');
  const h=a.size.map((n,i)=>(n+b.size[i])/2);
  const p=difference(a.p,b.p),old=difference(a.history.at(-2).p,b.history.at(-2).p);
  const crossed=p.some((n,i)=>Math.abs(n)>h[i]&&Math.abs(old[i])>h[i]&&n*old[i]<0);
  if(crossed&&entry(old,difference(p,old),p.map(()=>0),h,1)!==null){
    report.contacts.push({ids,space,kind:'crossing'});
    report.inferences.push(tag+' possible pass-through between samples');
  }
  if(a.history.length>=3&&b.history.length>=3){
    const before=difference(a.history.at(-3).p,b.history.at(-3).p);
    const eps=space==='screen' ? .5 : .001;
    const face=old.findIndex((n,i)=>Math.abs(Math.abs(n)-h[i])<=eps&&
      old.every((v,j)=>i===j||Math.abs(v)<h[j]-eps));
    if(face>=0){
      const sign=Math.sign(old[face]);
      const gap=r=>r[face]*sign-h[face];
      if(gap(before)>eps&&gap(p)>eps){
        const incoming=(before[face]-old[face])/(a.history.at(-2).t-a.history.at(-3).t);
        const outgoing=(p[face]-old[face])/(a.t-a.history.at(-2).t);
        const speedRatio=round(outgoing/incoming);
        report.contacts.push({ids,space,kind:'rebound',speedRatio});
        report.inferences.push(tag+' possible rebound, speed ratio '+speedRatio);
      }else if(face===1&&[before,p].every(r=>Math.abs(gap(r))<=eps&&
          r.every((v,j)=>j===1||Math.abs(v)<h[j]-eps))){
        report.contacts.push({ids,space,kind:'support'});
        report.inferences.push(tag+' possible support at a shared edge');
      }
    }
  }
  if(!a.next||!b.next)return;
  const seconds=entry(p,difference(a.velocity,b.velocity),difference(a.acceleration,b.acceleration),h,action.dt);
  if(seconds!==null){
    report.contacts.push({ids,space,kind:'approach',seconds:round(seconds)});
    report.predictions.push(tag+' may touch in '+round(seconds)+' s');
  }
}

function agreement(priors,label,space,width,height){
  const matches=priors.filter(q=>q?.label===label&&q.space===space&&
    q.width===width&&q.height===height&&Number.isFinite(q.ay)&&
    Math.abs(q.ay)<1e7&&(space==='world'?q.ay<0:q.ay>0));
  if(!matches.length)return null;
  const mean=matches.reduce((sum,q)=>sum+q.ay,0)/matches.length;
  return matches.every(q=>Math.abs(q.ay-mean)<=Math.abs(mean)*.1)?{ay:mean}:null;
}

// Submit one validated tracker step per frame. Screen Y increases downwards,
// engine Y upwards. Only intact measured samples participate. Models describe
// apparent motion and axis-aligned extents, never collision authority.
export function createPhysics({priors=[]}={}){
  let tracks=new Map(),last=-Infinity;
  function observe(step){
    const {observed,t,width,height,action}=step;
    if(!Number.isFinite(t)||t<0||t>1e10||t-last<1e-6||
        !Number.isFinite(action?.dt)||action.dt<.001||action.dt>60)
      throw Error('Use increasing physics sample times and a bounded prediction interval');
    if(!Array.isArray(observed)||observed.length>64)throw Error('Expected at most 64 physical samples');
    const report={inferences:[],predictions:[],calibration:[],motions:[],contacts:[],lessons:[]};
    const current=new Map();
    // Substantial global flow can be a camera pan even with no pose supplied.
    const drift=!step.camera&&step.flow?.samples>=16&&Math.hypot(step.flow.x,step.flow.y)>1.5;
    for(const o of observed){
      const {id,label}=o;
      if(label==='patch'||o.partial||o.reacquired)continue;
      const world=o.world!=null;
      if(world&&!triplet(o.world,-1e9))continue;
      const space=world?'world':'screen',p=world?[...o.world]:[o.x,o.y];
      const units=world?'units':'px',view=world?null:[width,height,step.camera?.x,step.camera?.fx].join('/');
      const prev=tracks.get(id);
      const continuous=prev&&t-last<=60&&t-last>=.001&&(world||!drift)&&
        prev.label===label&&prev.space===space&&view===prev.view&&
        (world||[o.w,o.h].every((n,i)=>Math.abs(n-prev.size[i])<=.2*prev.size[i]));
      const history=[...(continuous?prev.history.slice(-3):[]),{p,t}];
      const track={id,label,space,history,p,view,t,depth:o.depth};
      track.size=world?(triplet(o.worldSize,0)?[...o.worldSize]:null):[o.w,o.h];
      current.set(id,track);
      if(history.length<2)continue;
      const dt=t-prev.t;
      if(prev.next){
        const error=Math.hypot(...difference(p,at(prev.p,prev.velocity,prev.acceleration,dt)));
        if(error>(world ? .01 : 2)){
          report.calibration.push('Visual Calibration Rule · '+id+' '+space+' forecast missed by '+round(error)+' '+units+'. Refit from new samples.');
          if(prev.recalled)track.reject=true;
        }
      }
      track.reject||=prev.reject;
      const unique=label!=='unknown'&&observed.filter(item=>item.label===label).length===1;
      const prior=unique&&!track.reject&&agreement(priors,label,space,world?0:width,world?0:height);
      const {acceleration,velocity,recalled}=fit(history,prior);
      const next=action.stop||(!world&&action.dx)?null:at(p,velocity,acceleration,action.dt);
      Object.assign(track,{velocity,acceleration,recalled,next});
      const motion={id,space,recalled,velocity:velocity.map(round),acceleration:acceleration.map(round),next:next?.map(round)??null};
      report.motions.push(motion);
      const ay=acceleration[1];
      if((world?-ay:ay)>1e-4&&Math.hypot(acceleration[0],acceleration[2]??0)<.1*Math.abs(ay)){
        if(!recalled&&unique&&Math.abs(ay)<1e7)report.lessons.push({label,space,ay:round(ay),width:world?0:width,height:world?0:height});
        report.inferences.push(id+(recalled?' from memory, possible ':' possible ')+space+' ballistic arc, ay='+round(ay)+' '+units+'/s²');
        if(next)report.predictions.push(id+' '+space+' center ('+motion.next.join(', ')+') '+units);
      }
    }
    const visible=[...current.values()];
    for(let i=0;i<visible.length;i++)for(let j=i+1;j<visible.length;j++){
      if(report.contacts.length<64)compare(visible[i],visible[j],action,report);
      else report.truncated=true;
    }
    for(const rows of [report.inferences,report.predictions,report.calibration]){
      if(rows.length>8){rows.length=8;report.truncated=true;}
    }
    last=t;
    tracks=current;
    return report;
  }
  return {observe};
}
