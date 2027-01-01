import {number,requireValue,vector,distance,index,entries,list,id} from './checks.mjs';

function motion(actor,previous,dt,b,flag){
  const note=(type,title,what)=>flag(type,title,actor.id+' / '+what);
  vector(actor.position);
  requireValue(actor.hardCut==null||typeof actor.hardCut==='boolean','Expected a hardCut flag');
  if(previous&&distance(actor.position,previous.position)>dt*b.speedMps)
    note('movement','Sudden root motion','root exceeded '+b.speedMps+' m/s');
  if(actor.state!=null)id(actor.state);
  const weights=entries(actor.weights);
  if(weights.length){
    let sum=0,invalid=false;
    for(const [name,w] of weights){
      id(name);sum+=number(w);invalid||=w<0||w>1;
    }
    if(invalid||Math.abs(sum-1)>b.weightError)note('blend','Invalid blend weights','normalized layer totals '+sum);
    if(previous?.state&&actor.state&&previous.state!==actor.state&&!actor.hardCut){
      const before=previous.weights?.[previous.state],after=actor.weights?.[actor.state];
      if(before>.99&&number(actor.weights[previous.state]??0)<.01&&after>0&&dt*1000<=b.blendMs)
        note('transition','Abrupt animation transition',previous.state+' to '+actor.state+' with no sampled overlap');
    }
  }
  for(const [joint,pos] of entries(actor.pose)){
    id(joint);vector(pos);
    if(previous?.pose&&Object.hasOwn(previous.pose,joint)&&distance(pos,previous.pose[joint])>dt*b.jointMps)
      note('pose','Abrupt local pose change',joint+' exceeded '+b.jointMps+' m/s');
  }
  for(const [name,foot] of entries(actor.feet)){
    id(name);
    const [x,y,z]=vector(foot.position);
    requireValue(typeof foot.planted==='boolean','Expected a planted flag');
    if(y<number(foot.groundY)-b.penetrationM)note('penetration','Foot below ground',name);
    const last=previous?.feet?.[name];
    if(last?.planted===true&&foot.planted&&Math.hypot(x-last.position[0],z-last.position[2])>dt*b.slideMps)
      note('sliding','Planted foot moved',name);
  }
  for(const contact of list(actor.intersections,250))
    if(number(contact.depthM,0)>b.penetrationM)note('clipping','Clothing or equipment intersection',id(contact.part)+' / '+contact.depthM+' m');
}

export function reviewFrames(frames,env){
  const {summary:s,budget:b,note,seq}=env;
  let previous,lastActors=new Map();
  s.frames=frames.length;s.distanceM=0;s.cuts=0;s.cameraSamples=0;s.actorSamples=0;
  for(const f of frames){
    const ms=number(f.ms,0,seq.durationMs),delta=ms-(previous?.ms??0);
    requireValue(!previous||delta>0,'Frames must be strictly chronological');
    if(f.cut!=null)requireValue(typeof f.cut==='boolean','Expected a cut flag');
    if(f.cut)s.cuts++;
    const compare=previous&&!f.cut&&delta<=b.gapMs;
    const flag=(key,title,detail)=>note(key,ms,title,detail);
    if(delta>b.gapMs||!previous&&ms>0)flag('unverified.gap','Missing timeline samples',delta+' ms gap');
    const c=f.camera;
    if(c){
      s.cameraSamples++;
      vector(c.position);
      if(compare&&previous.camera){
        const length=distance(c.position,previous.camera.position);
        s.distanceM+=length;
        if(length>b.cameraMps*delta/1000)flag('cameraMotion','Camera speed above budget',length.toFixed(2)+' m between frames');
      }
      if(c.subject!=null&&vector(c.subject,2).some(v=>v<b.safeInset||v>1-b.safeInset))
        flag('framing','Subject outside safe frame','Check the subject center and intended composition');
      if(c.occluded!=null)requireValue(typeof c.occluded==='boolean','Expected camera occlusion flag');
      if(c.occluded)flag('occlusion','Subject obstructed','Camera line of sight blocked');
    }
    const actors=index(f.actors);
    s.actorSamples+=actors.size;
    for(const [name,actor] of actors)motion(actor,compare?lastActors.get(name):undefined,delta/1000,b,flag);
    lastActors=actors;previous=f;
  }
  requireValue(!frames.length||s.cameraSamples||s.actorSamples,'Frame track contains no actor or camera observations');
  if(previous&&seq.durationMs>previous.ms)note('unverified.tail',previous.ms,'Sequence tail missing','Record through the end of the sequence');
  if(s.cameraSamples>0&&s.cameraSamples<frames.length)
    note('unverified.camera',0,'Incomplete camera track','Missing camera samples');
}
