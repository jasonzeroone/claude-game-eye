import {normalize} from '../adapters/index.mjs';
import {identifier} from '../play/contract.mjs';
import {readJSON} from '../context.mjs';
import {num,count,id,unique,list,strict,flag} from '../sandbox5/common.mjs';

const coord=n=>num(n,-1e8,1e8,'coordinate');
const pair=values=>list(values,2,2).map(coord);
export const read=(value,ctx)=>typeof value==='string'?readJSON(ctx.resolveFile(value)):value;

export function geometry(input,ctx,warn,report){
  const grid=read(input.grid,ctx);
  let w,h,mask;
  if(Array.isArray(grid)){
    h=list(grid,512).length;
    w=count(grid[0].length,1,512,'grid width');
    if(!grid.every(row=>typeof row==='string'&&row.length===w&&/^[.#]+$/.test(row)))throw Error('Use equal rows of . and # cells');
    mask=Uint8Array.from(grid.join(''),c=>c==='#'?1:0);
  }else{
    strict(grid,['width','height']);
    w=count(grid.width,1,512,'width');h=count(grid.height,1,512,'height');
    mask=new Uint8Array(w*h);
  }
  const n=w*h,origin=pair(input.origin??[0,0]),cellSize=num(input.cellSize??1,.0001);
  const at=cell=>{
    const [x,y]=pair(cell);
    return count(y,0,h-1,'row')*w+count(x,0,w-1,'column');
  };
  const heights=read(input.heights,ctx);
  if(heights!==undefined&&input.ground!==undefined)throw Error('Supply heights or ground');
  const floor=heights===undefined?new Float64Array(n).fill(coord(input.ground??0)):
    Float64Array.from(list(heights,h,h).flatMap(row=>list(row,w,w).map(coord)));
  const locations=unique(input.locations,512).map(p=>{
    strict(p,['id','kind','cell','resource','amount']);
    const kind=p.kind??'poi';
    if(!['spawn','resource','interior','poi'].includes(kind))throw Error('Unknown location type');
    const point={id:p.id,kind,at:at(p.cell),cell:p.cell};
    if(kind==='resource'){
      point.resource=id(p.resource);
      point.amount=num(p.amount??1,.0001);
    }else if(p.resource!==undefined||p.amount!==undefined)throw Error('Only a resource node has a supply');
    return point;
  });
  const starts=locations.filter(p=>p.kind==='spawn');
  list(starts,16,1,'spawns');
  const density=new Uint16Array(n),supplies=new Float64Array(n);
  for(const p of locations){
    density[p.at]++;
    if(p.amount)supplies[p.at]+=p.amount;
  }
  const map={w,h,n,origin,cellSize,mask,floor,starts,locations,density,supplies,at,
    maxStep:num(input.maxStep??.5),xy:k=>[k%w,Math.floor(k/w)]};
  const sources=['snapshot','editor','unreal'].filter(key=>input[key]!==undefined);
  if(sources.length>1)throw Error('Choose one geometry capture');
  if(!sources.length&&input.selection!==undefined)throw Error('Selection requires a geometry source');
  if(sources.length){
    const key=sources[0],source=read(input[key],ctx);
    const rows=bounds(source,key,input.selection,report,warn);
    rasterize(map,rows,input,warn,report);
  }
  return map;
}

function bounds(source,key,selection,report,warn){
  const all=list(key==='unreal'?source.actors:source.objects,20000,0);
  const kept=selection===undefined?null:new Set(list(selection,all.length).map(n=>count(n,0,all.length-1,'object index')));
  if(kept&&kept.size!==selection.length)throw Error('Duplicate selection index');
  const include=(item,i)=>!kept||kept.has(i);
  if(kept)report.limitations.push('Placement and routing use explicitly selected bounds only.');
  const xyz=v=>[v?.x,v?.y,v?.z];
  let data=key==='snapshot'?{...source,objects:all.filter(include)}:source;
  if(key==='editor'){
    if(!source.summary)throw Error('Expected a Unity Editor scan');
    const objects=all.map((o,i)=>{
      if(!include(o,i)||!o.active||!o.mesh)return null;
      const center=xyz(o.boundsCenter),size=xyz(o.boundsSize);
      const groundY=o.hasTerrainSample?center[1]-size[1]/2-coord(o.clearance):undefined;
      return {id:'mesh-'+i,center,size,groundY,visible:o.rendererEnabled!==false,solid:o.solid};
    }).filter(Boolean);
    data={engine:'Unity',objects};
  }
  if(key==='unreal'){
    if(source.engine!=='Unreal'||source.units!=='cm')throw Error('Expected an Unreal actor capture in cm');
    const objects=all.map((o,i)=>{
      if(!include(o,i)||!o.size?.every(x=>x>0))return null;
      const parts=list(o.components??[],10000,0);
      const visible=!o.hidden&&(!parts.length||parts.some(c=>c.visible!==false&&c.mesh));
      const collisions=parts.filter(c=>Number.isInteger(c.collision));
      const solid=o.collision===false?false:collisions.length?collisions.some(c=>c.collision>0):o.collision;
      return {id:'actor-'+i,center:o.center,size:o.size,visible,solid};
    }).filter(Boolean);
    data={engine:'Unreal',unitsPerMeter:100,up:'z',objects};
  }
  if(source.truncated){
    report.summary.exhaustive=false;
    warn('unverified.geometry.truncated','Incomplete export','Inspect a smaller region or export more objects.');
  }
  const rows=normalize(data).world.objects;
  report.summary.engine=id(data.engine);
  const unknown=rows.filter(o=>o.solid===undefined).length;
  if(unknown)warn('unverified.geometry.colliders','No collision declaration',unknown+' bounds affect density only. Supply a collision grid or solid flags for blocking tests.');
  if(!rows.length)warn('unverified.geometry.empty','No usable bounds','No geometry projected from this export.');
  report.summary.bounds=rows.length;
  report.summary.excluded=all.length-rows.length;
  return rows;
}

function rasterize(map,rows,input,warn,report){
  const {w,h,n,mask,cellSize,density,floor}=map;
  const tolerance=num(input.tolerance??.1),height=num(input.agentHeight??1.8,.01);
  const layers=new Int32Array(n).fill(-1);
  let visits=0,unchecked=0;
  for(const [i,obj] of rows.entries()){
    const [x,y,z]=obj.center.map(coord),[a,b,c]=obj.size.map(coord);
    const solid=flag(obj.solid??false),visible=flag(obj.visible??true);
    const label=identifier(obj.id)?obj.id:'bounds-'+i;
    const note=(key,title,detail)=>warn('geometry.'+key+'.'+label,title,label+' · '+detail);
    const left=Math.floor((x-a/2-map.origin[0])/cellSize),right=Math.ceil((x+a/2-map.origin[0])/cellSize);
    const top=Math.floor((z-c/2-map.origin[1])/cellSize),bottom=Math.ceil((z+c/2-map.origin[1])/cellSize);
    if(left<0||right>w||top<0||bottom>h)note('outside','Bounds outside the level','Check position and declared map extent.');
    if(left>=w||top>=h||right<=0||bottom<=0||!a||!c||!b)continue;
    const low=y-b/2,high=y+b/2;
    let lo=Infinity,hi=-Infinity,projected=false,overlap=false;
    for(let v=Math.max(0,top);v<Math.min(h,bottom);v++){
      for(let u=Math.max(0,left);u<Math.min(w,right);u++){
        if(++visits>8e6)throw Error('Split bounds into smaller maps');
        const k=v*w+u,ground=obj.groundY==null?floor[k]:coord(obj.groundY);
        lo=Math.min(ground,lo);hi=Math.max(ground,hi);
        density[k]++;
        if(!solid||high<=ground||low>=ground+height)continue;
        projected=true;mask[k]=1;
        if(layers[k]!==-1)overlap=true;
        layers[k]=i;
      }
    }
    if(input.heights===undefined&&input.ground===undefined&&obj.groundY==null)unchecked++;
    else if(low-hi>tolerance)note('floating','Bounds above terrain','Minimum gap '+(low-hi).toFixed(2)+' m.');
    else if(high<lo-tolerance)note('buried','Bounds entirely below terrain','Check vertical placement.');
    else if(low<hi-tolerance)note('terrain','Bounds intersect terrain','Deepest penetration '+(hi-low).toFixed(2)+' m.');
    if(!visible&&projected)note('invisible','Invisible collision volume','Confirm the blocker has a visual cue.');
    if(overlap)note('overlap','Solid footprints share a cell','Check placement and raster resolution.');
  }
  if(unchecked){
    report.summary.unmeasuredGround=unchecked;
    warn('unverified.geometry.ground','Missing terrain evidence',unchecked+' bounds use an assumed zero floor for routing only.');
  }
  report.limitations.push('Axis-aligned bounds project to a single walking layer. Shared cells are placement candidates. Bridges, hollow meshes and precise collisions need engine replay.');
}
