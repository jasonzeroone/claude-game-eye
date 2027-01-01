const xyz=v=>[v?.x,v?.y,v?.z];
const cmToMetres=([x,y,z])=>[x/100,z/100,y/100];

function actor(row) {
  const samples=row.poses.map((pose,i)=>{
    const previous=row.poses[i-1];
    const sample={timeMs:pose.timeMs,position:xyz(pose.position),state:pose.state,
      feet:pose.feet?.map(f=>({id:f.id,point:xyz(f.point),normal:xyz(f.normal),up:xyz(f.up),
        groundY:f.groundY,planted:f.planted}))};
    if (previous && previous.state!==pose.state && pose.hasState && previous.hasState &&
        !pose.inTransition&&!previous.inTransition) sample.transitionMs=0;
    if (pose.hasRootDelta && previous && pose.frame===previous.frame+1) sample.rootDelta=xyz(pose.rootDelta);
    return sample;
  });
  return {id:row.path,samples};
}

export function adaptNative(input,env) {
  const kind=input.editor?'editor':'unreal';
  if (input.unreal&&input.editor) throw Error('Use one engine scan per analysis.');
  if (input.frames||input.trace||input.world?.objects) throw Error('Supply engine objects and timings from one source.');
  const file=JSON.parse(env.read(input[kind]).toString('utf8').replace(/^\uFEFF/,''));
  if (kind==='editor' && (!file.summary||!Array.isArray(file.objects))) throw Error('Expected a Game Eye Unity Editor scan.');
  if (kind==='unreal' && (file.units!=='cm'||file.engine!=='Unreal'||!Array.isArray(file.actors)))
    throw Error('Expected an Unreal actor capture in centimetres.');
  const original=kind==='editor'?file.objects:file.actors;
  const objects=[];
  for (const row of original) {
    if (kind==='editor'&&(!row.active||!row.mesh||row.rendererEnabled===false)||kind==='unreal'&&row.hidden) continue;
    const size=kind==='editor'?xyz(row.boundsSize):cmToMetres(row.size);
    if (!size.every(s=>s>0&&Number.isFinite(s))) continue;
    const center=kind==='editor'?xyz(row.boundsCenter):cmToMetres(row.center);
    const obj={id:row.path??row.id,size,center,triangles:row.triangles};
    if (kind==='editor') {
      if (row.hasTerrainSample) obj.groundY=center[1]-size[1]/2-row.clearance;
      obj.materialMissing=row.materialMissing;
      obj.lodCount=row.lodCount;
    }
    if (kind==='unreal') {
      const components=row.components?.filter(c=>c.mesh||Number.isInteger(c.collision))??[];
      if (row.components?.length&&!components.some(c=>c.visible!==false||c.collision>0)) continue;
      obj.solid=row.collision!==false&&(!components.length||components.some(c=>c.collision!==0));
      const meshes=components.filter(c=>c.mesh&&c.visible!==false);
      if (meshes.length) {
        obj.triangles=meshes.reduce((n,c)=>n+(Number.isFinite(c.triangles)?c.triangles:0),0);
        obj.materialMissing=meshes.some(c=>c.materials?.some(m=>!m?.asset));
        if (meshes.every(m=>m.lods===1)) obj.lodCount=1;
      }
    }
    objects.push(obj);
  }
  env.summary.engine=kind==='editor'?'Unity':'Unreal';
  env.summary.omittedObjects=original.length-objects.length;
  if (file.nullRhi) env.limitations.push('Unreal ran with rendering disabled. Frame times omit the rendered workload.');
  if (file.truncated) env.limitations.push('Engine capture was truncated. Inspect smaller regions.');
  if (kind==='unreal') env.limitations.push('Unreal cost sums captured LOD0 triangle counts of visible mesh components. Non-spatial components are omitted.');
  for (const issue of file.findings??[]) {
    if (typeof issue.id!=='string'||typeof issue.title!=='string'||typeof issue.detail!=='string') continue;
    env.issue(kind+'.'+issue.id,issue.title,issue.detail,['warning','error','info'].includes(issue.severity)?issue.severity:'warning');
  }
  const frames=file.frames?.map(f=>{
    const sample={...f,allocatedMB:f.allocatedMB??f.usedMB};
    if(kind==='unreal'&&Number.isFinite(f.gameMs)) sample.cpuMs??=f.gameMs;
    if (kind==='editor'&&f.hasCamera) {
      sample.x=f.cameraPosition.x;
      sample.z=f.cameraPosition.z;
    }
    return sample;
  });
  if (kind==='unreal' && frames?.some(f=>Number.isFinite(f.gameMs)))
    env.limitations.push('Unreal gameMs supplies the game thread cost for CPU checks. Other threads may run concurrently.');
  if (kind==='editor' && frames?.length)
    env.limitations.push('Unity CPU time covers the main thread excluding Present wait. CPU and GPU counters can arrive late or be unavailable. Frame positions use the main camera.');
  if (!frames?.length) env.limitations.push('No sampled engine frames. Capture a Play Mode profile or a development trace.');
  env.limitations.push('Only active or visible objects with three positive bounds dimensions appear on the map. Saved Editor scenes omit runtime construction.');
  const poses=kind==='editor'?file.animations?.filter(row=>row.poses?.length).map(actor):null;
  if (poses?.length) env.limitations.push('Unity pose data uses sampled frames. Planting uses a short ground probe. Confirm abrupt transitions and sliding against actual clips.');
  return {...input,frames:frames?.length?frames:undefined,world:{...input.world,objects},
    characters:input.characters??(poses?.length?poses:undefined)};
}
