const vector=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
const minus=(a,b)=>a.map((n,i)=>n-b[i]);
const length=v=>Math.hypot(...v);

function character({id,samples,bones=[],height,expectedHeight},env) {
  if (!id||!Array.isArray(samples)||!samples.length||samples.length>100000)
    throw Error('Each character needs an ID and up to 100000 motion samples.');
  const faults=new Map();
  const coverage={bonePairs:0,plantPairs:0,groundChecks:0,rootChecks:0,contacts:0,lipChecks:0};
  let time=0,distance=0,changes=0,previous,maxSpeed=0;
  function flag(rule,title,detail) {
    const item=faults.get(rule);
    if (item) { item.count++; return; }
    faults.set(rule,{title,detail,firstMs:time,count:1});
  }
  if (height>0&&expectedHeight>0&&Math.abs(height/expectedHeight-1)>.1)
    flag('height','Unexpected character height',height+' m compared with '+expectedHeight+' m. Check scale and proportions.');
  for (const frame of samples) {
    time=frame.timeMs;
    if (!Number.isFinite(time)||time<0||previous&&time<=previous.timeMs)
      throw Error('Motion samples need increasing timeMs.');
    const dt=previous?(time-previous.timeMs)/1000:0;
    if (previous&&!frame.teleport) {
      if (vector(frame.position)&&vector(previous.position)) {
        const delta=minus(frame.position,previous.position);
        const travel=Math.hypot(delta[0],delta[2]),speed=travel/dt;
        distance+=travel; maxSpeed=Math.max(speed,maxSpeed);
        if (Number.isFinite(frame.speed)&&Math.abs(speed-frame.speed)>Math.max(.2,.15*frame.speed))
          flag('speed','Stride speed mismatch',speed.toFixed(2)+' m/s observed against '+frame.speed+' m/s authored.');
        if (vector(frame.rootDelta)) {
          coverage.rootChecks++;
          if (length(minus(frame.rootDelta,delta))>.08)
            flag('root','Root motion mismatch','Root displacement differs from actor displacement by more than 8 cm.');
        }
      }
      if (frame.state&&previous.state&&frame.state!==previous.state) {
        changes++;
        if (frame.transitionMs===0||frame.poseJump>.25)
          flag('transition','Abrupt animation transition','Check pose continuity or intended cuts between states.');
      }
    }
    const planted=(frame.feet??[]).filter(f=>f.planted&&vector(f.point));
    for (const f of planted) {
      const old=previous?.feet?.find(o=>o.id===f.id&&o.planted&&vector(o.point));
      if (old&&!frame.teleport) {
        coverage.plantPairs++;
        const slide=minus(f.point,old.point);
        const relative=vector(f.floorDelta)?minus(slide,f.floorDelta):slide;
        const offset=Math.hypot(relative[0],relative[2]);
        if (offset>.015&&offset/dt>.12)
          flag('slide.'+f.id,'Planted foot is moving',f.id+' moved '+offset.toFixed(3)+' m horizontally. Check IK and moving ground.');
      }
      if (Number.isFinite(f.groundY)) {
        coverage.groundChecks++;
        if (f.point[1]<f.groundY-.04)
          flag('clip.'+f.id,'Foot penetrates ground','Check foot offset at '+f.id+'.');
      }
      if (vector(f.normal)&&vector(f.up)&&length(f.up)&&length(f.normal)) {
        const cos=f.up.reduce((s,v,i)=>s+v*f.normal[i],0)/(length(f.up)*length(f.normal));
        if (cos<Math.cos(Math.PI/6))
          flag('alignment.'+f.id,'Foot tilts away from ground',f.id+' differs from its contact normal by over 30 degrees.');
      }
    }
    if (frame.grounded&&planted.length&&planted.every(f=>Number.isFinite(f.groundY)&&f.point[1]-f.groundY>.08))
      flag('float','Possible floating character','All planted foot anchors are more than 8 cm above ground.');
    for (const bone of bones) {
      const a=frame.bones?.[bone.from],b=frame.bones?.[bone.to];
      if (!vector(a)||!vector(b)||!(bone.length>0)) continue;
      coverage.bonePairs++;
      if (Math.abs(length(minus(a,b))/bone.length-1)>.1)
        flag('deformation.'+bone.to,'Joint distance changed',bone.to+' varies by more than 10% from the reference bone length.');
    }
    if (frame.ragdoll&&(frame.angularSpeed>35||frame.jointError>.1))
      flag('ragdoll','Review ragdoll stability','Check joint limits and solver settings for fast spin or displaced joints.');
    for (const c of frame.contacts??[]) {
      coverage.contacts++;
      if (['equipment','limb'].includes(c.kind)&&c.depth>.025&&!c.expected)
        flag(c.kind+'.'+c.id,'Possible clipping',c.id+' penetrates by '+c.depth+' m. Check attachments and pose.');
    }
    if (vector(frame.interaction)&&vector(frame.target)&&length(minus(frame.interaction,frame.target))>.1)
      flag('interaction','Interaction anchor mismatch','Actor and target anchors are more than 10 cm apart.');
    if ([frame.speechMs,frame.visemeMs].every(Number.isFinite)) {
      coverage.lipChecks++;
      if (Math.abs(frame.speechMs-frame.visemeMs)>100)
        flag('lip-sync','Speech and mouth timing differ','Speech and viseme markers differ by over 100 ms.');
    }
    previous=frame;
  }
  for (const [key,f] of faults) env.issue('motion.'+id+'.'+key,f.title,id+' at '+f.firstMs+' ms · '+f.detail+
    ' Occurrences: '+f.count+'.','warning',{timeMs:f.firstMs});
  return {id,samples:samples.length,changes,distance,maxSpeed,coverage};
}

export function motionReport(characters,env) {
  if (!Array.isArray(characters)||new Set(characters.map(c=>c.id)).size!==characters.length)
    throw Error('Expected an array of unique characters.');
  env.measurements.characters=characters.map(actor=>character(actor,env));
  env.summary.characters=characters.length;
  env.limitations.push('Motion checks consume timestamped pose and contact telemetry. Missing channels stay unmeasured. Review intentional stylization and moving platforms.');
}
