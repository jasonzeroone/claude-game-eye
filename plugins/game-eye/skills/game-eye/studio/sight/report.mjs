import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {redact} from '../context.mjs';

const source=file=>readFileSync(new URL(file,import.meta.url),'utf8').replaceAll('\r\n','\n');
const css=source('./report.css'),body=source('./report.html');
const hash=text=>createHash('sha256').update(text).digest('base64');
const clean=text=>typeof text==='string'?redact(text):'';
function region({id,x,y,w,h}){
  return {id:clean(id),x,y,w,h};
}
function retention(value){
  if(!value||!['seconds','encounter','mission','persistent','pinned','until-resolved'].includes(value.lifetime)||
     !Number.isFinite(value.score)||value.score<0||value.score>1)return null;
  return {lifetime:value.lifetime,score:value.score};
}
function memory(value,tracks){
  const valid=grid=>Array.isArray(grid)&&grid.length===1024&&grid.every(n=>[0,1,2,3].includes(n))&&grid.join('').length===1024;
  if(!value||![64,128,256,512,1024].includes(value.resolution)||
      !valid(value.screenPreview)||!valid(value.worldPreview))return null;
  const count=n=>Number.isInteger(n)&&n>=0&&n<=value.resolution**2?n:0;
  const symbols=Array.isArray(value.symbols)?value.symbols.slice(0,64)
    .filter(s=>s&&tracks.has(s.id)&&typeof s.symbol==='string'&&/^[A-Z]{1,8}$/.test(s.symbol))
    .map(s=>({id:clean(s.id),symbol:s.symbol})):[];
  return {resolution:value.resolution,screen:count(value.screen),world:count(value.world),
    screenPreview:value.screenPreview.join(''),worldPreview:value.worldPreview.join(''),
    recalled:count(value.recalled),remembered:count(value.remembered),recycled:count(value.recycled),symbols};
}
function record({frame,t,width,height,image,observed=[],inferred=[],predictions=[],lines,spatial}){
  if(typeof image!=='string'||!/^frame-\d+\.png$/.test(image))throw Error('Invalid sight image name');
  if(![frame,width,height].every(n=>Number.isSafeInteger(n)&&n>0)||!Number.isFinite(t)||
     !Array.isArray(lines)||lines.length!==5||!lines.every(s=>typeof s==='string'))throw Error('Invalid sight frame');
  return {frame,t,width,height,image,lines:lines.map(clean),
    spatial:memory(spatial,new Set([...observed,...inferred].map(o=>o.id))),
    observed:observed.map(o=>({...region(o),source:clean(o.source),score:Number.isFinite(o.score)?o.score:null,
      retention:retention(o.retention),layer:clean(o.layer),vx:o.vx,vy:o.vy})),
    inferred:inferred.map(o=>({...region(o),status:clean(o.status)})),predictions:predictions.map(region)};
}

function viewer(steps){
  const get=id=>document.getElementById(id);
  const photo=get('photo'),svg=get('overlay'),timeline=get('timeline');
  const prev=get('prev'),next=get('next'),play=get('play'),forecast=get('forecast');
  const last=steps.length-1;
  const unknown=get('unlabeled');
  const unnamed=o=>o.id.startsWith('unknown:');
  get('unknown-control').hidden=!steps.some(s=>s.observed.some(unnamed));
  unknown.checked=!steps.some(s=>s.observed.some(o=>!unnamed(o)));
  const shown=o=>unknown.checked||!unnamed(o);
  let index=0,timer;
  timeline.max=last;
  function element(parent,tag,text,style){
    const el=document.createElement(tag);
    if(style)el.className=style;
    if(text!=null)el.textContent=text;
    parent.append(el);
    return el;
  }
  function draw(tag,kind,values){
    const el=document.createElementNS('http://www.w3.org/2000/svg',tag);
    el.setAttribute('class',kind);
    for(const [key,value] of Object.entries(values))el.setAttribute(key,value);
    svg.append(el);
    return el;
  }
  function overlay(){
    const {width,height,observed,inferred}=steps[index];
    svg.replaceChildren();
    svg.setAttribute('viewBox','0 0 '+width+' '+height);
    const scale=width/Math.max(1,photo.clientWidth);
    const labels=[];
    function annotate(id,kind,left,top,bottom){
      const tag=draw('text',kind,{transform:'scale('+scale+')'});
      tag.textContent=id;
      const w=tag.getComputedTextLength()+6;
      const maxX=width/scale-w;
      if(maxX>=3){
        const x=Math.max(3,Math.min(left/scale,maxX));
        for(const y of [top/scale-6,bottom/scale+15,top/scale-25,bottom/scale+34]){
          if(y<14||y>height/scale-5)continue;
          if(labels.some(b=>Math.abs(b.y-y)<19&&b.x<x+w&&x<b.x+b.w))continue;
          tag.setAttribute('x',x);
          tag.setAttribute('y',y);
          labels.push({x,y,w});
          return;
        }
      }
      tag.remove();
    }
    function boxes(items,kind){
      if(!get(kind).checked)return;
      const filtered=items.filter(shown);
      for(const {id,x,y,w,h,status,source} of filtered){
        if(status==='out-of-frame'||![x,y,w,h].every(Number.isFinite)||w<=0||h<=0)continue;
        const left=x-w/2,top=y-h/2;
        if(left>=width||top>=height||left+w<=0||top+h<=0)continue;
        draw('rect',kind,{x:left,y:top,width:w,height:h});
        if(kind==='forecast'){
          const match=observed.find(o=>o.id===id);
          if(match&&Number.isFinite(match.x)&&Number.isFinite(match.y))draw('line',kind,{x1:x,y1:y,x2:match.x,y2:match.y});
        }else if(filtered.length<=12){
          annotate(id+(['model','tentative'].includes(source)?' ?':''),kind,left,top,top+h);
        }
      }
    }
    boxes(observed,'observed');
    boxes(inferred,'inferred');
    if(index)boxes(steps[index-1].predictions,'forecast');
  }
  function spatialView(step){
    const map=step.spatial;
    get('mneme').hidden=!map;
    if(!map)return;
    get('resolution').textContent=map.resolution+' × '+map.resolution+' cells per grid';
    const colors=['#22343d','#c2f8a0','#ffc67e','#b49afa'];
    for(const key of ['screen','world']){
      const canvas=get(key+'-grid');
      const ctx=canvas.getContext('2d');
      const amount=map[key].toLocaleString('en-US')+' occupied';
      get(key+'-count').textContent=amount;
      canvas.setAttribute('aria-label',(key==='world'?'World, X and Z':'Camera, horizontal and vertical')+', '+amount+' cells');
      ctx.fillStyle='#0d1519';ctx.fillRect(0,0,256,256);
      const grid=map[key+'Preview'];
      for(let j=0;j<1024;j++){
        ctx.fillStyle=colors[grid[j]];
        ctx.fillRect(j%32*8,Math.floor(j/32)*8,7,7);
      }
    }
    get('changes').textContent=map.remembered+' remembered · '+map.recalled+' recalled · '+map.recycled+' recycled';
    const previous=steps[index-1]?.spatial;
    const delta=key=>{
      const d=map[key]-previous[key];
      return (d>0?'+':'')+d.toLocaleString('en-US');
    };
    get('effect').textContent=previous?.resolution===map.resolution?
      'Change since the last frame in occupied cells · Camera '+delta('screen')+' · World '+delta('world'):
      'Camera follows the screen. World looks down on X and Z.';
  }
  function show(i){
    index=Math.max(0,Math.min(last,i));
    const step=steps[index];
    prev.disabled=index===0;next.disabled=index===last;
    forecast.disabled=index===0;
    timeline.value=index;
    get('position').textContent='Frame '+step.frame+' / '+steps.length;
    get('time').textContent=step.t.toFixed(2)+' s';
    get('missing').hidden=true;
    photo.alt='Captured frame '+step.frame;
    photo.width=step.width;photo.height=step.height;
    photo.src=step.image;
    overlay();
    spatialView(step);
    const log=get('log');
    log.replaceChildren();
    const labels=['OBSERVED','INFERRED','PREDICTION','CALIBRATION','ACTION'];
    step.lines.forEach((line,i)=>{
      const section=element(log,'div',null,'entry');
      const label='['+labels[i]+']';
      element(section,'strong',label+':','caption '+(['observed','inferred','forecast'][i]||''));
      element(section,'p',line.startsWith(label)?line.slice(label.length).replace(/^\s*:?\s*/,''):line);
    });
    log.scrollTop=0;
    const list=get('objects');
    list.replaceChildren();
    const rows=step.observed.filter(shown);
    get('empty').hidden=rows.length>0;
    get('count').textContent=rows.length===step.observed.length?rows.length:rows.length+' of '+step.observed.length;
    const n=value=>Number.isFinite(value)?Math.round(value*10)/10:'·';
    const columns=document.querySelectorAll('th');
    for(const o of rows){
      const row=element(list,'tr');
      const names={example:'Example',tentative:'Tentative',annotation:'Annotation',model:'Model',palette:'Palette',unknown:'Unlabeled'};
      const origin=Object.hasOwn(names,o.source)?names[o.source]:'Feature';
      const evidence=origin+(o.score!=null&&o.source!=='unknown'?' · '+o.score.toFixed(3):'');
      const symbol=step.spatial?.symbols.find(entry=>entry.id===o.id)?.symbol;
      const cells=[symbol?symbol+' · '+o.id:o.id,evidence,o.layer,n(o.x)+', '+n(o.y),n(o.w)+' × '+n(o.h),n(o.vx)+', '+n(o.vy)];
      cells.forEach((text,col)=>{
        const cell=element(row,'td',text);
        cell.dataset.column=columns[col].textContent;
        if(col===0&&o.retention)element(cell,'small','Keep · '+o.retention.lifetime+' · '+o.retention.score.toFixed(2));
      });
    }
  }
  function pause(){
    clearInterval(timer);
    timer=undefined;
    play.textContent='Play';
  }
  function go(i){pause();show(i)}
  function toggle(){
    if(timer)return pause();
    if(!last)return;
    if(index===last)show(0);
    play.textContent='Pause';
    timer=setInterval(()=>{show(index+1);if(index===last)pause()},950);
  }
  unknown.onchange=()=>show(index);
  prev.onclick=()=>go(index-1);next.onclick=()=>go(index+1);play.onclick=toggle;
  play.disabled=timeline.disabled=!last;
  timeline.oninput=()=>go(timeline.valueAsNumber);
  for(const id of ['observed','inferred','forecast'])get(id).onchange=overlay;
  document.addEventListener('keydown',event=>{
    if(event.metaKey||event.altKey||event.ctrlKey)return;
    if(event.key==='ArrowRight')go(index+1);
    else if(event.key==='ArrowLeft')go(index-1);
    else if(event.code==='Space'&&!event.target.closest('input,button'))toggle();
    else return;
    event.preventDefault();
  });
  photo.onerror=()=>{pause();get('missing').hidden=false;svg.replaceChildren()};
  document.addEventListener('visibilitychange',()=>{if(document.hidden)pause()});
  window.addEventListener('resize',overlay);
  show(0);
}

export function renderSight(steps){
  if(!Array.isArray(steps)||!steps.length)throw Error('Expected sight frames');
  const data=JSON.stringify(steps.map(record)).replaceAll('<','\\u003c');
  const script=('('+viewer.toString()+')('+data+')').replaceAll('\r\n','\n');
  const policy="default-src 'none'; base-uri 'none'; form-action 'none'; img-src 'self'; style-src 'sha256-"+hash(css)+"'; script-src 'sha256-"+hash(script)+"'";
  return '<!doctype html><html lang="en"><meta charset=utf-8><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<meta http-equiv="Content-Security-Policy" content="'+policy+'"><title>Game Eye · Sight</title>'+
    '<style>'+css+'</style><body>'+body+'<script>'+script+'</script></body></html>';
}
