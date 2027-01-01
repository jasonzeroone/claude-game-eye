import {bounded,count} from '../balance.mjs';
import {analyze as inspectCapture} from '../analysis/index.mjs';

const round=n=>Number(n.toFixed(3));
const label=s=>typeof s==='string'&&s.trim().length>0&&s.length<=160;
function validate(run){
  if(!run||![run.device,run.workload,run.settings].every(label)||!Array.isArray(run.resolution)||
    run.resolution.length!==2||!Array.isArray(run.samples)||!run.samples.length||run.samples.length>100000||
    !run.samples.every(f=>Number.isFinite(f.frameMs)&&f.frameMs>0&&f.frameMs<=3600000))
    throw Error('Expected a named workload, device, settings, resolution and positive frameMs samples');
  run.resolution.forEach(x=>count(x,1,32768,'resolution'));
  const objects=run.objects??[];
  if(!Array.isArray(objects)||objects.length>20000||!objects.every(o=>label(o.id))||
    new Set(objects.map(o=>o.id)).size!==objects.length)throw Error('Provide up to 20,000 uniquely named objects');
  const counters=['gpuMs','cpuMs','textureSize','maxPixels','diameterM','triangles','lodCount',
    'physicsMs','shaderMs','particles','drawCalls'];
  for(const object of objects)for(const field of counters){
    if(object[field]!==undefined)bounded(object[field],0,1e10,'object counter');
  }
  return objects;
}

export async function optimize({before,after,verticalFov=60},report){
  const objects=validate(after);
  const old=new Map((before?validate(before):[]).map(o=>[o.id,o]));
  const comparable=!!before && before.samples.length>=30 && ['device','workload','settings'].every(k=>before[k]===after[k])&&
    before.resolution.every((n,i)=>n===after.resolution[i])&&before.samples.length===after.samples.length;
  if(before&&!comparable)report.findings.push({id:'unverified.optimization.comparison',
    title:'Unmatched profiling runs',severity:'warning',
    detail:'Use the same device, workload, settings, resolution and equal samples with at least 30 frames per capture.'});
  const delta={};
  if(comparable){
    const previous=(await inspectCapture({frames:before.samples})).measurements.performance;
    for(const [key,metric] of Object.entries(report.measurements.performance)){
      const initial=previous[key]?.p95;
      if(!Number.isFinite(initial)||!Number.isFinite(metric?.p95)||
        previous[key].count!==before.samples.length||metric.count!==after.samples.length)continue;
      const p95=round(metric.p95-initial);
      delta[key]={p95,percent:initial===0?null:round(100*p95/initial),before:initial,after:metric.p95};
    }
  }
  const ranked=[];
  const warn=(id,title,detail)=>report.findings.push({id:'optimization.'+id,title,detail,severity:'warning'});
  for(const [key,d] of Object.entries(delta)){
    if(d.p95>Math.max(.1,d.before*.1))
      warn('regression.'+key,'Higher p95 '+key,'Increased by '+d.p95+' over the matched capture. Check with repeated runs.');
  }
  const groups=new Map();
  const focal=1/(2*Math.tan(bounded(verticalFov,1,170,'field of view')*Math.PI/360));
  for(const o of objects){
    const {id,gpuMs,cpuMs,textureSize,maxPixels,diameterM,triangles,lodCount}=o;
    const {physicsMs,shaderMs,particles,drawCalls,material,mesh}=o;
    const item={id,gpuMs,cpuMs,physicsMs,shaderMs,particles,drawCalls};
    if(o.visible===false&&(drawCalls>0||gpuMs>0))warn('culled.'+id,'Invisible draw cost',
      id+' incurred rendering work. Check reflections, shadow passes and visibility masks.');
    if(physicsMs>2)warn('physics.'+id,'Costly physics update',id+' used '+physicsMs+' ms. Check sleeping bodies, layer filters and collider complexity.');
    if(shaderMs>2)warn('shader.'+id,'Expensive shading',id+' used '+shaderMs+' ms. Compare a lower sample count and reduced transparent coverage.');
    if(particles>5000)warn('particles.'+id,'Dense particle emitter',id+' has '+particles+' particles. Trial a half-rate distant emitter and measure fill cost.');
    if(o.materialMissing===true)warn('material.'+id,'Unassigned material',id+' has a missing slot. Verify intended placeholder use.');
    if(o.uv!==undefined){
      if(!Array.isArray(o.uv)||!o.uv.length||o.uv.length>256)throw Error('Use up to 256 UV samples per object');
      item.maxStretch=1;
      for(const {surfaceM,texturePx} of o.uv){
        if(![surfaceM,texturePx].every(v=>Array.isArray(v)&&v.length===2&&v.every(n=>Number.isFinite(n)&&n>0&&n<=1e7)))
          throw Error('Expected two positive edge lengths and occupied texel lengths');
        const ratio=(texturePx[0]/surfaceM[0])/(texturePx[1]/surfaceM[1]);
        if(!Number.isFinite(ratio)||!Number.isFinite(1/ratio))throw Error('Invalid UV ratio');
        item.maxStretch=Math.max(item.maxStretch,ratio,1/ratio);
      }
      if(item.maxStretch>2)warn('stretch.'+id,'Uneven texel density',id+' has '+round(item.maxStretch)+'× density anisotropy. Check the UV island against a square grid.');
    }
    if(o.static===true&&label(material)&&label(mesh)&&drawCalls>0){
      const key=JSON.stringify([mesh,material]);
      const group=groups.get(key)??{mesh,material,ids:[],drawCalls:0};
      group.ids.push(id);group.drawCalls+=drawCalls;groups.set(key,group);
    }
    if(comparable&&Number.isFinite(gpuMs)&&Number.isFinite(old.get(id)?.gpuMs))
      item.deltaGpuMs=round(gpuMs-old.get(id).gpuMs);
    if(maxPixels>0&&textureSize>0){
      const target=Math.max(32,2**Math.ceil(Math.log2(maxPixels*1.25)));
      if(target<textureSize){
        item.textureTarget=target;
        warn('texture.'+id,'Texture larger than observed coverage',
          id+' peaked at '+maxPixels+' pixels. Trial '+target+' px on the long edge and inspect close-ups.');
      }
    }
    if(diameterM>0&&triangles>50000&&lodCount===1) {
      item.lodSwitchM=Number((diameterM*focal/.2).toFixed(2));
      warn('lod.'+id,'High detail at distance',id+' has one LOD. Trial a lower mesh beyond '+item.lodSwitchM+' m and verify the silhouette.');
    }
    ranked.push(item);
  }
  ranked.sort((a,b)=>Math.max(b.gpuMs??0,b.cpuMs??0)-Math.max(a.gpuMs??0,a.cpuMs??0));
  const batches=[...groups.values()].filter(g=>g.ids.length>1).sort((a,b)=>b.drawCalls-a.drawCalls);
  for(const g of batches.slice(0,20))warn('batch.'+g.ids[0],'Repeated static mesh and material',
    g.ids.length+' instances of '+g.mesh+' with '+g.material+' account for '+g.drawCalls+' draw calls. Check instancing compatibility and test again.');
  report.summary.profiledObjects=objects.length;
  report.summary.batches=batches.length;
  report.limitations.push('Object costs come from supplied counters. Ranking uses the larger of CPU and GPU. Projection estimates assume perspective and unique texture coverage. Validate changes on device.');
  return {comparable,delta,ranked,batches};
}
