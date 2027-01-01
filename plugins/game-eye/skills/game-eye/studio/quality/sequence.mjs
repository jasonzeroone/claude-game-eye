import {decode,chunk} from '../../qa/images.mjs';
import {deflateSync} from 'node:zlib';
import {statSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';

const round=n=>Number(n.toFixed(3));
const roles=['lighting','shadow','reflection','detail','actor','tile'];

function load(path,ctx,budget){
  const file=ctx.resolveFile(path);
  if(statSync(file).size>48*1024*1024)throw Error('Use a PNG under 48 MiB');
  const bytes=readFileSync(file);
  if(bytes.length<24)throw Error('Truncated capture');
  const w=bytes.readUInt32BE(16),h=bytes.readUInt32BE(20);
  if(w*h>9000000||w*h>budget.pixels)throw Error('Limit frames to 9 MP and the total sequence to 128 MP');
  const {width,height,channels,rows}=decode(bytes);
  if(width!==w||height!==h)throw Error('Inconsistent PNG header');
  budget.pixels-=w*h;
  const gray=new Uint8Array(w*h);
  for(let y=0,i=0,p=0;y<h;y++){
    i++;
    for(let x=0;x<w;x++,p++,i+=channels){
      if(channels===4&&rows[i+3]!==255)throw Error('Composite transparent pixels before comparison');
      gray[p]=Math.round(rows[i]*.2126+rows[i+1]*.7152+rows[i+2]*.0722);
    }
  }
  return {width,height,gray};
}

function mapImage(width,height,mask){
  const header=Buffer.alloc(13),raw=Buffer.alloc(height*(1+3*width));
  header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8;header[9]=2;
  for(let y=0,i=0,p=0;y<height;y++){
    i++;
    for(let x=0;x<width;x++,p++){
      raw[i++]=Math.min(255,12+2*mask[p]);
      raw[i++]=Math.min(255,24+mask[p]*.75);
      raw[i++]=Math.max(20,54-mask[p]);
    }
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),
    chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
}

function areas(regions,width,height){
  if(!Array.isArray(regions)||!regions.length||regions.length>24||new Set(regions.map(r=>r.id)).size!==regions.length)
    throw Error('Use 1–24 unique regions');
  let pixels=0;
  return regions.map(({id,role,rect})=>{
    if(!roles.includes(role)||typeof id!=='string'||!/^[a-zA-Z][a-zA-Z0-9_-]{0,48}$/.test(id)||
      !Array.isArray(rect)||rect.length!==4||!rect.every(n=>Number.isFinite(n)&&n>=0&&n<=1))
      throw Error('Invalid region');
    const [x,y,w,h]=rect;
    const left=Math.floor(x*width),top=Math.floor(y*height);
    const right=Math.ceil((x+w)*width),bottom=Math.ceil((y+h)*height);
    const count=(right-left)*(bottom-top);
    pixels+=count;
    if(right>width||bottom>height||right-left<2||bottom-top<2||pixels>width*height*3)
      throw Error('Regions must fit, be at least 2 × 2 and span at most three screens');
    return {id,role,left,top,right,bottom,count};
  });
}

function measure(a,width,values,ref,mask){
  let total=0,edge=0,difference=0;
  for(let y=a.top;y<a.bottom;y++)for(let x=a.left,p=y*width+x;x<a.right;x++,p++){
    const v=values[p],delta=Math.abs(v-ref[p]);
    total+=v;difference+=delta;
    if(x>a.left)edge+=Math.abs(v-values[p-1]);
    if(y>a.top)edge+=Math.abs(v-values[p-width]);
    mask[p]=Math.max(mask[p],delta);
  }
  return {luma:round(total/a.count),edge:round(edge/a.count),difference:round(difference/a.count)};
}

function wrapDelta(zone,width,gray){
  let across=0,down=0;
  const {left,right,top,bottom}=zone;
  for(let y=top;y<bottom;y++)across+=Math.abs(gray[y*width+left]-gray[y*width+right-1]);
  for(let x=left;x<right;x++)down+=Math.abs(gray[top*width+x]-gray[(bottom-1)*width+x]);
  return round(Math.max(across/(bottom-top),down/(right-left)));
}

function transient(zone,width,first,middle,last) {
  let changed=0;
  for(let y=zone.top;y<zone.bottom;y++){
    for(let x=zone.left,i=y*width+x;x<zone.right;x++,i++){
      if(Math.abs(first[i]-last[i])<15&&Math.abs(first[i]-middle[i])>55&&Math.abs(last[i]-middle[i])>55)changed++;
    }
  }
  return round(100*changed/zone.count);
}

function view(camera,timeMs,warn){
  const {nearM,clearanceM,targetM,hitM,hitId}=camera;
  for(const v of [nearM,clearanceM,targetM,hitM])
    if(v!==undefined && (!Number.isFinite(v)||v<0))throw Error('Use nonnegative camera distances');
  if((nearM===undefined)!==(clearanceM===undefined)||(targetM===undefined)!==(hitM===undefined)||
     nearM===undefined&&targetM===undefined)throw Error('Use paired camera measurements');
  if(clearanceM<nearM)warn('camera.clip','Near plane intersects a surface',
    'Clearance '+clearanceM+' m is below near plane '+nearM+' m at '+timeMs+' ms. Check camera collision.',timeMs);
  if(hitM+.02<targetM)warn('camera.blocked','Camera target obstructed',
    (typeof hitId==='string'?hitId.slice(0,120):'A blocker')+' at '+hitM+' m precedes the target at '+targetM+' m. Verify the ray excludes the target mesh.',timeMs);
}

export function inspectSequence({frames,reference,regions=[{id:'scene',role:'lighting',rect:[0,0,1,1]}]},ctx,report,matched){
  if(!Array.isArray(frames)||!frames.length||frames.length>300||(!reference&&frames.length===1))
    throw Error('Expected an approved reference or a sequence of 2–300 captures');
  const budget={pixels:128000000},baselineBudget={pixels:128000000};
  const ref=load(reference??frames[0].image,ctx,budget);
  const {width,height}=ref,mask=new Uint8Array(width*height);
  const zones=areas(regions,width,height);
  const results=zones.map(a=>({id:a.id,role:a.role,peakDelta:0,reference:measure(a,width,ref.gray,ref.gray,mask),samples:[]}));
  const issues=new Map();
  function warn(id,title,detail,timeMs) {
    if(!issues.has(id))issues.set(id,{id:'sequence.'+id,title,detail,timeMs,severity:'warning'});
  }
  let previousTime=-1,first,middle,cameraSamples=0,motionWindows=0;
  for(const [ix,frame] of frames.entries()){
    const {image,timeMs}=frame;
    if(!Number.isFinite(timeMs)||timeMs<0||timeMs<=previousTime)throw Error('Use increasing capture times in milliseconds');
    previousTime=timeMs;
    const next=!reference&&frame===frames[0]?ref:load(image,ctx,budget);
    const target=matched?load(matched[ix].image,ctx,baselineBudget):ref;
    if(next.width!==width||next.height!==height||target.width!==width||target.height!==height)
      throw Error('Use matching resolutions');
    if(frame.camera!==undefined){view(frame.camera,timeMs,warn);cameraSamples++}
    if(frame.cut!==undefined&&typeof frame.cut!=='boolean')throw Error('Expected a cut flag');
    if(frame.cut||middle&&timeMs-middle.timeMs>100){first=null;middle=null}
    if(first&&middle)motionWindows++;
    for(const [index,zone] of zones.entries()){
      const result=results[index];
      const base=matched?measure(zone,width,target.gray,target.gray,mask):result.reference;
      const sample=measure(zone,width,next.gray,target.gray,mask);
      if(matched)delete result.reference;
      result.samples.push({timeMs,...sample,...matched&&{reference:base}});
      result.peakDelta=Math.max(result.peakDelta,sample.difference);
      const note=(title,reason)=>warn(zone.id,title,zone.id+' at '+timeMs+' ms. '+reason,timeMs);
      if(zone.role==='tile'){
        const delta=wrapDelta(zone,width,next.gray);
        result.samples.at(-1).wrapDelta=delta;
        if(delta>Math.max(25,sample.edge*2))note('Possible texture seam','Check opposite edges of this tile and inspect UV wrapping.');
      }
      if(zone.role==='actor'&&first&&middle){
        const percent=transient(zone,width,first.gray,middle.gray,next.gray);
        result.samples.at(-2).popPercent=percent;
        if(percent>8)warn(zone.id,'Possible one-frame animation pop',zone.id+' changed then reverted across '+percent+
          '% of the region at '+middle.timeMs+' ms. Check pose transitions, flashes and LOD changes.',middle.timeMs);
      }
      if(zone.role==='lighting'&&Math.abs(sample.luma-base.luma)>30)
        note('Exposure shifted','Compare lights, grading and fixed exposure.');
      if(zone.role==='shadow'&&(sample.luma-base.luma>25||base.edge>5&&sample.edge<base.edge*.5))
        note('Shadow region lost darkness or detail','Check the light, caster distance and shadow map.');
      if(zone.role==='reflection'&&sample.difference>25)
        note('Reflection region changed','Verify surface movement, probe refresh and camera alignment.');
      if(zone.role==='detail'&&base.edge>5&&sample.edge<base.edge*.45)
        note('Surface detail missing','Check streaming resolution, texture imports and placeholder art.');
    }
    first=middle;
    middle={timeMs,gray:next.gray};
  }
  if(!motionWindows&&zones.some(a=>a.role==='actor')){
    report.findings.push({id:'unverified.sequence.motion',severity:'warning',title:'No continuous motion samples',
      detail:'Collect three or more frames without a cut. Keep each interval at or below 100 ms.'});
  }
  if(ctx.out){
    writeFileSync(join(ctx.out,'quality-map.png'),mapImage(width,height,mask),{flag:'wx'});
    report.artifacts.push({label:'Largest brightness difference by pixel',path:'quality-map.png'});
  }
  report.findings.push(...issues.values());
  Object.assign(report.summary,{shots:frames.length,cameraSamples,motionWindows});
  if(!cameraSamples)report.limitations.push('No camera ray or near-plane measurements were supplied.');
  report.limitations.push('Brightness comparisons cover the selected regions only. Camera changes, art direction and moving subjects may explain differences.');
  return {width,height,regions:results,reference:matched?'matched capture':reference?'approved':'first frame'};
}
