import {statSync,readFileSync} from 'node:fs';
import {decode} from '../../qa/images.mjs';
import {artifact,issue,rounded} from '../evidence.mjs';
import {identifier} from '../play/contract.mjs';
import {page,escape} from './report.mjs';

const color=rgb=>'#'+rgb.map(x=>Math.round(x).toString(16).padStart(2,'0')).join('');
const distance=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]))/441.673;
function measure({width,height,channels,rows}){
 const bins=new Map(),stride=Math.ceil(Math.sqrt(width*height/200000));
 let n=0,sum=0,square=0,edges=0,links=0;
 for(let y=0;y<height;y+=stride){
  let prev;
  for(let x=0;x<width;x+=stride){
   const i=1+y*(1+width*channels)+x*channels;
   if(channels===4&&rows[i+3]<128){prev=null;continue}
   const r=rows[i],g=rows[i+1],b=rows[i+2],key=(r>>5)*64+(g>>5)*8+(b>>5);
   const bin=bins.get(key)??{total:[0,0,0],count:0};
   bin.total[0]+=r;bin.total[1]+=g;bin.total[2]+=b;bin.count++;
   bins.set(key,bin);
   const v=(.2126*r+.7152*g+.0722*b)/255;
   sum+=v;square+=v*v;n++;
   if(prev!=null){links++;if(Math.abs(prev-v)>.15)edges++}
   prev=v;
  }
 }
 if(!n)throw Error('No opaque samples to compare');
 const palette=[...bins.values()].sort((a,b)=>b.count-a.count).slice(0,12).map(b=>{
  const rgb=b.total.map(x=>x/b.count);
  return {rgb,hex:color(rgb),weight:b.count/n};
 });
 return {palette,light:sum/n,contrast:Math.sqrt(Math.max(0,square/n-(sum/n)**2)),detail:edges/Math.max(1,links)};
}
function drift(a,b){
 const score=(x,y)=>x.reduce((v,c)=>v+c.weight*Math.min(...y.map(d=>distance(c.rgb,d.rgb))),0)/x.reduce((s,c)=>s+c.weight,0);
 return {palette:rounded(Math.max(score(a.palette,b.palette),score(b.palette,a.palette))),
   light:rounded(Math.abs(a.light-b.light)),contrast:rounded(Math.abs(a.contrast-b.contrast)),detail:rounded(Math.abs(a.detail-b.detail))};
}
const numeric=['spacing','fontSize','iconSize','textureResolution','cornerRadius','outline','height','scale','headsTall','texelsPerMeter','roughness','shadowAngle','lightIntensity','pixelsPerUnit'];
const categories=['font','iconSet','shader','lineStyle','color','material','artStyle'];
function profileOf(profile={}){
 if(!profile||typeof profile!=='object'||Array.isArray(profile))throw Error('Use an art profile');
 for(const [key,v] of Object.entries(profile)){
  if(numeric.includes(key)?!Number.isFinite(v)||v<0:!categories.includes(key)||typeof v!=='string'||v.length>80)throw Error('Invalid style attribute');
 }
 return profile;
}
function card(row){
 const bars=row.stats.palette.map((p,i,a)=>'<rect width="'+(360/a.length+1)+'" height="36" x="'+360*i/a.length+'" fill="'+p.hex+'"><title>'+p.hex+'</title></rect>').join('');
 return '<section><b>'+escape(row.id)+'</b><p>'+escape(row.description)+'</p><img alt="Style sample" src="data:image/png;base64,'+row.png+'"><p><svg viewBox="0 0 360 36">'+bars+'</svg></p><small>'+row.stats.palette.slice(0,5).map(p=>p.hex).join(' · ')+'</small></section>';
}
export function analyze({references,samples,tolerance={}},ctx){
 if(![references,samples].every(v=>Array.isArray(v)&&v.length&&v.length<=80))throw Error('Use 1–80 approved references and 1–80 samples');
 const limits={palette:.15,light:.17,contrast:.12,detail:.1,relative:.12,shadowAngle:15,...tolerance};
 if(!Object.values(limits).every(x=>Number.isFinite(x)&&x>=0))throw Error('Invalid tolerance');
 let total=0,pixels=0;
 const names=new Set(),findings=[],verified=[],rows=[],cards=[];
 function load({image,profile,id},index){
  id=id??'reference-'+index;
  if(!identifier(id)||names.has(id)||typeof image!=='string'||!/\.png$/i.test(image))throw Error('Use unique names and project PNGs');
  names.add(id);
  const file=ctx.resolveFile(image),stat=statSync(file);
  if(stat.nlink!==1||(total+=stat.size)>24e6)throw Error('Split or resize style captures to 24 MB total');
  const bytes=readFileSync(file),png=bytes.toString('base64'),frame=decode(bytes);
  if((pixels+=frame.width*frame.height)>100e6)throw Error('Split large art reviews');
  return {id,image,profile:profileOf(profile),stats:measure(frame),png};
 }
 const approved=references.map(load);
 for(const r of approved)cards.push(card({...r,description:'Approved reference'}));
 for(const s of samples){
  if(!identifier(s.id))throw Error('Name each sample');
  const current=load(s);
  const matches=approved.filter(r=>!s.reference||s.reference===r.id).map(r=>{
   const delta=drift(current.stats,r.stats);
   return {r,delta,score:Object.values(delta).reduce((a,b)=>a+b)};
  }).sort((a,b)=>a.score-b.score);
  if(!matches.length)throw Error('Unknown art reference');
  const {r,delta}=matches[0],changes=[];
  const compare=(key,ok,reason)=>{
    const id=s.id+'.'+key;
    if(ok)verified.push(id);
    else{changes.push(key);findings.push(issue(id,'Review '+key+' on '+s.id,reason+' · reference '+r.id))}
  };
  for(const [key,n] of Object.entries(delta))compare(key,n<=limits[key],'Measured difference '+n+' exceeds '+limits[key]);
  for(const [key,expected] of Object.entries(r.profile)){
   const v=current.profile[key];
   if(v===undefined){
    findings.push(issue('unverified.'+s.id+'.'+key,'Missing art measurement',s.id+' needs '+key));
    changes.push(key);continue;
   }
   const d=Math.abs(expected-v)%360;
   const ok=key==='shadowAngle'?Math.min(d,360-d)<=limits.shadowAngle:typeof v==='number'?Math.abs(expected-v)<=Math.max(.001,expected*limits.relative):expected===v;
   compare(key,ok,'Check '+v+' against '+expected);
  }
  cards.push(card({...current,description:'Against '+r.id+' · '+(changes.join(', ')||'Within tolerance')}));
  rows.push({id:s.id,reference:r.id,stats:current.stats,delta,changes});
 }
 const html=page(ctx,'style.html','Art direction','<p>Compare approved concepts with captures. Inspect outliers before changing an asset.</p><div class="grid">'+cards.join('')+'</div>');
 return {summary:{compared:rows.length,references:approved.length,outliers:rows.filter(r=>r.changes.length).length},findings,verified,
  artifacts:[html,artifact(ctx,'profile.json','Visual profiles',{references:approved.map(({png,...r})=>r),samples:rows,limits})],
  limitations:['Sampled color, luminance, contrast and horizontal edges are visual indicators. Proportions, UI tokens and material properties need supplied measurements. The gallery embeds the selected images.']};
}
