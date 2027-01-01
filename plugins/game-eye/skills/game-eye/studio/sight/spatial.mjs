import {redact} from '../context.mjs';

function name(v){
 return typeof v==='string'&&/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,63}$/u.test(v)&&
    v.trim()===v&&!['unknown','patch'].includes(v)&&redact(v)===v;
}
const coords=(v,len)=>Array.isArray(v)&&v.length===len&&v.every(n=>Number.isFinite(n)&&Math.abs(n)<1e9);
export function validLandmark(o){
 return !!o&&name(o.worldId)&&name(o.label)&&coords(o.world,3)&&
   Object.keys(o).every(k=>['worldId','label','world','worldSize','scope'].includes(k))&&
   (o.scope===undefined||['encounter','mission'].includes(o.scope))&&
   (o.worldSize===undefined||coords(o.worldSize,3)&&o.worldSize.every(n=>n>0));
}
const sizes=[64,128,256,512,1024];
const planes={identity:Uint32Array,last:Uint32Array,classification:Uint16Array,depth:Uint16Array,
 vx:Int16Array,vy:Int16Array,vz:Int16Array,confidence:Uint8Array,visibility:Uint8Array};
const visibility=[null,'observed','inferred','hidden'];
const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
const speed=(v,scale)=>Number.isFinite(v)?clamp(Math.round(v*scale),-32767,32767):-32768;
const motion=(v,scale)=>v===-32768?null:v/scale;
function symbol(id){
 let text='';
 for(let n=id;n>0;n=Math.floor((n-1)/26))text=String.fromCharCode(65+(n-1)%26)+text;
 return text;
}

function allocate(n,BufferType){
 const buffer=new BufferType(n*20);
 let offset=0;
 const grid={stamp:new Uint16Array(new BufferType(n*2)),active:new Uint32Array(n),count:0};
 for(const [name,Type] of Object.entries(planes)){
   grid[name]=new Type(buffer,offset,n);
   offset+=n*Type.BYTES_PER_ELEMENT;
 }
 return grid;
}
function decode(g,i,scale){
 const identity=g.identity[i];
 return {identity,symbol:symbol(identity),classification:g.classification[i],visibility:visibility[g.visibility[i]],
   confidence:g.confidence[i]/255,depth:g.depth[i]?g.depth[i]/100:null,
   vx:motion(g.vx[i],scale),vy:motion(g.vy[i],scale),vz:motion(g.vz[i],scale),
   lastObservation:g.last[i]===0xffffffff?null:g.last[i]/1000};
}

function rank(a,b){
 return a.visibility-b.visibility||((a.depth||Infinity)-(b.depth||Infinity))||
   b.confidence-a.confidence||a.identity-b.identity;
}

function raster(g,items,resolution,generation,scale){
 g.count=0;
 if(generation===1)g.stamp.fill(0);
 for(const o of items.sort(rank)){
   if(g.count===g.stamp.length)break;
   const left=Math.max(0,Math.floor(o.x-o.w/2)),right=Math.min(resolution,Math.ceil(o.x+o.w/2));
   const top=Math.max(0,Math.floor(o.y-o.h/2)),bottom=Math.min(resolution,Math.ceil(o.y+o.h/2));
   const depth=o.depth>0?clamp(Math.round(o.depth*100),1,65535):0;
   const vx=speed(o.vx,scale),vy=speed(o.vy,scale),vz=speed(o.vz,scale);
   const certainty=clamp(Math.round(o.confidence*255),0,255);
   for(let y=top;y<bottom;y++)for(let x=left,i=y*resolution+x;x<right;x++,i++){
     if(g.stamp[i]===generation)continue;
     g.stamp[i]=generation;
     g.active[g.count++]=i;
     g.identity[i]=o.identity;g.classification[i]=o.classification;
     g.vx[i]=vx;g.vy[i]=vy;g.vz[i]=vz;
     g.last[i]=o.last;g.visibility[i]=o.visibility;
     g.confidence[i]=certainty;g.depth[i]=depth;
   }
 }
}
function point(space,col,row,resolution){
 if(!['screen','world'].includes(space)||![col,row].every(n=>Number.isInteger(n)&&n>=0&&n<resolution))
   throw Error('Invalid grid coordinates');
 return row*resolution+col;
}

// A single writer owns the grids. Readers retry on an odd or changing sequence.
export function sampleShared(view,space,col,row){
 const {resolution,control,grids}=view;
 const i=point(space,col,row,resolution),g=grids[space];
 for(let attempt=0;attempt<8;attempt++){
   const before=Atomics.load(control,0);
   if(before&1)continue;
   const generation=Atomics.load(control,1);
   const result=generation&&g.stamp[i]===generation?decode(g,i,space==='screen'?8:100):null;
   if(before===Atomics.load(control,0))return result;
 }
 throw Error('Spatial writer busy, retry the sample');
}

export function createSpatial({resolution=256,memory=8,shared=false,cellSize=1,origin=[0,0],landmarks=[]}={}){
 if(!sizes.includes(resolution))throw Error('Choose a supported grid resolution');
 const cells=resolution*resolution;
 const BufferType=shared&&typeof SharedArrayBuffer==='function'?SharedArrayBuffer:ArrayBuffer;
 const control=new Int32Array(new BufferType(8));
 const grids={screen:allocate(cells,BufferType),world:allocate(cells,BufferType)};
 const totalBytes=cells*52+control.byteLength;
 if(!Number.isInteger(memory)||memory<1||memory>30||!coords(origin,2)||
    !Number.isFinite(cellSize)||cellSize<.0001||cellSize>1e6||
    !Array.isArray(landmarks)||landmarks.length>128||!landmarks.every(validLandmark))throw Error('Invalid spatial memory');
 let generation=0,serial=0,last=-Infinity,sensory=null;
 const records=new Map(),byId=new Map(),types=new Map(),saved=new Map(),freeTypes=[];
 const key=d=>d.worldId?'world:'+d.worldId:'view:'+d.id;
 function intern(d){
   const k=key(d);
   if(!types.has(d.label))types.set(d.label,{index:freeTypes.pop()??types.size+1,count:0});
   const type=types.get(d.label);
   type.count++;
   const entry={id:d.id,label:d.label,identity:++serial,classification:type.index,age:0,worldId:d.worldId};
   records.set(k,entry);byId.set(serial,entry);
   return entry;
 }
 function remove(k,o){
   records.delete(k);byId.delete(o.identity);
   const type=types.get(o.label);
   if(!--type.count){freeTypes.push(type.index);types.delete(o.label)}
 }
 for(const land of structuredClone(landmarks)){
   if(saved.has(land.worldId))throw Error('Duplicate landmark');
   saved.set(land.worldId,land);
   Object.assign(intern({...land,id:'prior:'+land.worldId}),land,{last:0xffffffff,confidence:.5});
 }
 function update({width,height,t,observed,inferred=[],physics,action,worldOrigin=origin}){
   if(![width,height].every(n=>Number.isInteger(n)&&n>0&&n<=8192)||!Number.isFinite(t)||t<0||t<=last||
      !coords(worldOrigin,2)||!Array.isArray(observed)||observed.length>64||!Array.isArray(inferred)||inferred.length>128)
     throw Error('Invalid spatial observation');
   const stableKeys=new Set();
   for(const d of [...observed,...inferred]){
     if(!d||typeof d.id!=='string'||typeof d.label!=='string'||![d.x,d.y,d.w,d.h].every(Number.isFinite)||
        d.w<=0||d.h<=0||d.worldId!=null&&(!name(d.worldId)||!coords(d.world,3)||stableKeys.has(d.worldId)))
       throw Error('Invalid spatial target');
     if(d.worldId)stableKeys.add(d.worldId);
   }
   const command=Number.isFinite(action?.dx)&&Number.isFinite(action?.dt)?
     {dx:action.dx,dt:action.dt,...(action.stop?{stop:true}:{})}:null;
   sensory={width,height,t,action:command,observed:observed.map(({id,label,x,y,w,h})=>({id,label,x,y,w,h}))};
   const hidden=new Set(inferred.filter(o=>o.status==='occluded').map(o=>o.id));
   last=t;
   origin=worldOrigin.slice();
   generation=generation%65535+1;
   const screen=[],world=[];
   let recycled=0,recalled=0;
   for(const o of records.values())o.age++;
   for(const d of observed){
     let entry=records.get(key(d));
     if(entry&&entry.label!==d.label){remove(key(d),entry);entry=null}
     if(entry&&(entry.age>1||entry.last===0xffffffff))recalled++;
     if(!entry)entry=intern(d);
     Object.assign(entry,{id:d.id,age:0,confidence:Number.isFinite(d.score)?d.score:1,last:Math.round(t*1000)%0xffffffff});
     const exact=coords(d.world,3);
     const place=exact?d.world:d.position;
     const size=exact?d.worldSize:null;
     entry.world=coords(place,3)?place.slice():undefined;
     entry.worldSize=coords(size,3)&&size.every(n=>n>0)?size.slice():undefined;
     entry.depth=d.depth;
     entry.estimated=!exact;
     entry.span=!exact&&d.size?.[0]>0?d.size[0]:0;
     entry.velocity=physics?.motions?.find(m=>m.id===d.id&&m.space==='world')?.velocity;
     if(d.worldId&&name(d.label)){
       const land={worldId:d.worldId,label:d.label,world:entry.world};
       if(entry.worldSize)land.worldSize=entry.worldSize;
       if(d.role==='enemy')land.scope='encounter';
       if(d.role==='treasure')land.scope='mission';
       if(validLandmark(land)){
         saved.delete(d.worldId);saved.set(d.worldId,land);
         if(saved.size>128)saved.delete(saved.keys().next().value);
       }
     }
   }
   const current=new Map();
   for(const [k,o] of records){
     if(o.age>memory){remove(k,o);recycled++;continue}
     if(!current.has(o.id)||current.get(o.id).age>o.age)current.set(o.id,o);
     if(o.world){
       const [x,,z]=o.world;
       const [vx,vy,vz]=o.age?[]:o.velocity??[];
       const gx=(x-origin[0])/cellSize+resolution/2,gz=(z-origin[1])/cellSize+resolution/2;
       o.visibility=o.age&&hidden.has(o.id)?3:o.age||o.estimated?2:1;
       world.push({...o,confidence:o.confidence*.8**o.age,
         x:o.worldSize||o.span?gx:Math.floor(gx)+.5,y:o.worldSize?gz:Math.floor(gz)+.5,
         w:o.worldSize?o.worldSize[0]/cellSize:o.span?o.span/cellSize:1,h:o.worldSize?o.worldSize[2]/cellSize:1,
         depth:o.age?null:o.depth,vx,vy,vz});
     }
   }
   for(const d of [...observed,...inferred]){
     const entry=current.get(d.id);
     if(!entry||d.status==='out-of-frame')continue;
     screen.push({...entry,visibility:entry.age?d.status==='occluded'?3:2:1,
       confidence:entry.confidence*.8**entry.age,depth:d.depth,
       vx:d.vx,vy:d.vy,x:d.x*resolution/width,y:d.y*resolution/height,
       w:d.w*resolution/width,h:d.h*resolution/height});
   }
   if(shared)Atomics.add(control,0,1);
   raster(grids.screen,screen,resolution,generation,8);
   raster(grids.world,world,resolution,generation,100);
   if(shared){
     Atomics.store(control,1,generation);
     Atomics.add(control,0,1);
   }
   return {generation,resolution,totalBytes,metadataBytes:totalBytes-cells*40,bytesPerCell:20,bytesPerGrid:cells*20,workingBytes:cells*40,
     screen:grids.screen.count,world:grids.world.count,sensoryCount:observed.length,remembered:world.length,recalled,recycled};
 }
 function sample(space,col,row){
   const i=point(space,col,row,resolution),g=grids[space];
   if(!generation||g.stamp[i]!==generation)return null;
   const o=byId.get(g.identity[i]);
   return {...decode(g,i,space==='screen'?8:100),id:o.id,label:o.label,worldId:o.worldId};
 }
 function sampleWorld(x,z){
   if(!coords([x,z],2))throw Error('Invalid world location');
   const matches=[...records.values()].filter(o=>o.world&&
     Math.abs(o.world[0]-x)<=(o.worldSize?.[0]??o.span??0)/2&&Math.abs(o.world[2]-z)<=(o.worldSize?.[2]??0)/2);
   const match=matches.sort((a,b)=>a.age-b.age||b.confidence-a.confidence)[0];
   if(!match)return null;
   return {id:match.id,label:match.label,worldId:match.worldId,world:[...match.world],symbol:symbol(match.identity),
     visibility:visibility[match.visibility]??'inferred'};
 }
 function snapshot(){return structuredClone([...saved.values()])}
 function preview(space,size=32){
   point(space,0,0,resolution);
   if(!Number.isInteger(size)||size<1||size>resolution)throw Error('Invalid preview size');
   const output=Array(size*size).fill(0),g=grids[space];
   for(let j=0;j<g.count;j++){
     const i=g.active[j];
     const k=Math.floor(Math.floor(i/resolution)*size/resolution)*size+Math.floor((i%resolution)*size/resolution);
     if(!output[k]||g.visibility[i]<output[k])output[k]=g.visibility[i];
   }
   return output;
 }
 function legend(){
   return Object.fromEntries([...byId].map(([key,{id,label}])=>[symbol(key),{id,label}]));
 }
 function sharedView(){
   if(!shared||BufferType===ArrayBuffer)throw Error('This grid has no shared storage');
   // Leave the producer-only sparse iteration lists out of worker messages.
   const entries=Object.entries(grids).map(([key,{active,count,...values}])=>[key,values]);
   return {resolution,control,grids:Object.fromEntries(entries)};
 }
 return {update,sample,preview,legend,snapshot,sampleWorld,sharedView,sensory:()=>structuredClone(sensory)};
}
