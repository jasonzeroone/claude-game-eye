'use strict';
const $=id=>document.getElementById(id);
const local=JSON.parse($('data').textContent);
const library=[local];
let report=local;
const el=(tag,text,cls)=>{
  const node=document.createElement(tag);
  if(text!=null)node.textContent=String(text);
  if(cls)node.className=cls;
  return node;
};
const link=(text,url)=>{
  const a=el('a',text);
  a.href=url;
  a.rel='noopener noreferrer';
  return a;
};
const row=(label,value,cls)=>{
  const line=el('div',null,'row');
  line.append(el('span',label,'spacer'),el('b',value,cls));
  return line;
};
const date=value=>new Date(value).toLocaleString(undefined,{dateStyle:'short',timeStyle:'short'});
const entries=x=>Object.entries(x||{});
const pretty=x=>x.replace(/([a-z])([A-Z])/g,'$1 $2').replace(/^./,l=>l.toUpperCase());
const group=(title,open=false)=>{
  const d=el('details');
  d.append(el('summary',title));
  d.open=open;
  return d;
};
const series=(values,color,label)=>{
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 320 84');
  svg.setAttribute('role','img');
  svg.setAttribute('aria-label',label);
  const max=Math.max(1,...values);
  const width=306/values.length;
  values.forEach((v,i)=>{
    const rect=document.createElementNS(svg.namespaceURI,'rect');
    const h=Math.max(2,66*v/max);
    for(const [key,val] of entries({x:7+i*width,y:75-h,width:Math.max(1,width-3),height:h,fill:color,rx:2}))
      rect.setAttribute(key,val);
    const title=document.createElementNS(svg.namespaceURI,'title');
    title.textContent=String(v);
    rect.append(title);
    svg.append(rect);
  });
  return svg;
};
function findings() {
  const q=$('search').value.toLowerCase().trim(),state=$('status').value,sev=$('severity').value;
  const selected=report.findings.filter(f=>
    (!sev||sev===f.severity)&&
    (!state||(state==='active'?!['resolved','unverified'].includes(f.status):state===f.status))&&
    (!q||[f.title,f.detail,f.source,f.key,f.recommendation].join(' ').toLowerCase().includes(q)));
  const rank={error:0,warning:1,info:2};
  selected.sort((a,b)=>rank[a.severity]-rank[b.severity]);
  $('issues').replaceChildren();
  $('count').textContent=selected.length+' of '+report.findings.length;
  if(!selected.length)$('issues').append(el('p',report.findings.length?'No matches in this view. Check the other states.':'No issues reported by these checks.'));
  for(const [i,f] of selected.slice(0,300).entries()){
    const d=group('',i===0);
    d.firstChild.append(el('span',f.severity,'badge '+f.severity),el('b',f.title));
    d.append(el('span',f.module+' / '+f.status,'chip'),el('p',f.detail));
    if(f.source)d.append(el('code',f.source+(f.line?':'+f.line:'')));
    d.append(el('div',f.recommendation));
    if(Array.isArray(f.alternatives)){
      const list=el('ul');
      for(const text of f.alternatives)list.append(el('li',text));
      d.append(list);
    }
    const a=el('button','Copy task');
    a.onclick=async()=>{
      const text=[f.key,f.title,f.detail,f.source,f.recommendation,'Reproduce and re-run the same checks.'].filter(Boolean).join('\n');
      try{await navigator.clipboard.writeText(text);a.textContent='Copied'}catch{a.replaceWith(el('pre',text))}
    };
    d.append(el('p',f.key),a);
    $('issues').append(d);
  }
  if(selected.length>300)$('issues').append(el('p','Showing 300 results. Narrow the search or export JSON.'));
}
function evidence(){
  $('modules').replaceChildren();
  $('performance').replaceChildren();
  for(const [key,m] of entries(report.results)){
    const d=group(pretty(key)+' · '+m.kind+' · '+(m.findings||[]).length+' findings',!!m.artifacts?.length);
    for(const [k,v] of entries(m.summary))d.append(row(pretty(k),typeof v==='object'?JSON.stringify(v):v));
    const perf=m.measurements?.performance;
    if(perf?.frameMs){
      $('performance').append(el('h3',pretty(key)+' · '+perf.samples+' frames'));
      const metrics=['frameMs','cpuMs','gpuMs','shaderMs','streamMs'].filter(k=>perf[k]);
      const max=Math.max(...metrics.map(k=>perf[k].max),1);
      for(const k of metrics){
        const meter=el('meter');
        meter.max=max;
        meter.value=perf[k].p95;
        meter.setAttribute('aria-label',pretty(k));
        $('performance').append(row(pretty(k)+' · p95',perf[k].p95),meter);
      }
    }
    const gallery=el('div',null,'gallery');
    if(report===local&&/^[a-z][a-z0-9]*$/.test(key))for(const item of m.artifacts||[]){
      if(!/^(?:[\w-]+\/)*[\w-]+\.(?:svg|png|jpg|jsonl?|webm|html|csv)$/i.test(item.path))continue;
      const href=key+'/'+item.path;
      const box=el('div');
      box.append(link(item.label,href));
      if(/\.(?:svg|png|jpg|webm)$/i.test(href)){
        const media=el(href.endsWith('.webm')?'video':'img');
        media.alt=item.label;
        media.controls=true;
        media.src=href;
        box.append(media);
      }
      gallery.append(box);
    }
    if(gallery.childElementCount)d.append(gallery);
    for(const note of m.limitations||[])d.append(el('p',note));
    const {summary,findings,limitations,artifacts,kind,...other}=m;
    if(entries(other).length){
      const raw=group('Inspect data');
      raw.append(el('pre',JSON.stringify(other,null,2).slice(0,60000)));
      d.append(raw);
    }
    $('modules').append(d);
  }
  const timings=report.history.slice(0,30).map(h=>h.p95FrameMs).filter(Number.isFinite).reverse();
  if(timings.length>1)$('performance').append(el('p','Frame time p95 in ms · newest last'),series(timings,'#82bfff','Frame time p95 by run'));
  if(!$('performance').childElementCount)$('performance').append(el('p','Add a frame trace to compare CPU and GPU costs.'));
}
function show(next){
  report=next;
  $('name').textContent=next.name;
  $('stamp').textContent='Inspection  /  '+next.id;
  $('meta').textContent=[date(next.created),...next.engines,(next.elapsedMs/1000).toFixed(1)+' s',next.baseline?'vs '+next.baseline:'First run'].join('  ·  ');
  const unknown=next.findings.filter(f=>f.status==='unverified').length;
  if(unknown)$('meta').textContent+='  ·  '+unknown+' unverified';
  $('state').textContent=next.gate.pass?'✓  Checks passed':'!  Review needed';
  $('state').className=next.gate.pass?'pass':'fail';
  const cards=[['Errors',next.gate.errors,'error'],['Warnings',next.gate.warnings,'warning'],
    ['New',next.history[0].new,''],['Resolved',next.history[0].resolved,'pass']];
  $('scores').replaceChildren(...cards.map(([label,n,cls])=>{
    const card=el('div');
    card.append(el('div',label,'title'),el('b',n,n?cls:''));
    return card;
  }));
  $('checks').replaceChildren(...next.gate.checks.map(c=>row(c.label,c.pass?'Pass':'Fail',c.pass?'pass':'fail')));
  $('trend').replaceChildren(el('p','Errors and warnings per run · newest last'));
  const history=next.history.slice(0,30);
  if(history.length>1)$('trend').append(series(history.map(r=>r.errors+r.warnings).reverse(),'#61cab5','Issues per run'));
  for(const h of history.slice(0,10)){
    const line=row(date(h.created),h.errors+' E  /  '+h.warnings+' W',h.pass?'pass':'fail');
    if(next===local&&h.id!==local.id&&/^run-[A-Za-z0-9]{6}$/.test(h.id))
      line.firstChild.replaceChildren(link(date(h.created),'../'+h.id+'/index.html'));
    $('trend').append(line);
  }
  findings();
  evidence();
}
for(const id of ['search','status','severity'])$(id).oninput=findings;
$('project').onchange=()=>show(library[$('project').selectedIndex]);
$('import').onchange=async event=>{
  for(const file of event.target.files){
    try{
      if(file.size>64*1024*1024)throw Error();
      const r=JSON.parse(await file.text());
      if(r.schema!==1||!r.history?.[0]||!Array.isArray(r.findings)||!r.gate?.checks)throw Error();
      show(r);
      library.push(r);
      $('project').replaceChildren(...library.map(x=>el('option',x.name+' · '+x.id)));
      $('project').selectedIndex=library.length-1;
      $('project').hidden=false;
      $('message').textContent='Imported data only. Open the original HTML for linked evidence.';
    }catch{show(local);$('message').textContent='Select a valid Game Eye report.json up to 64 MiB.'}
  }
};
$('export').onclick=()=>{
  const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));
  const a=link('Export',url);
  a.download='report.json';
  a.click();
  setTimeout(()=>URL.revokeObjectURL(url),5000);
};
$('print').onclick=()=>window.print();
let printing=[];
window.onbeforeprint=()=>{
  printing=[...document.querySelectorAll('#issues details,#modules>details')].filter(d=>!d.open);
  printing.forEach(d=>d.open=true);
};
window.onafterprint=()=>printing.forEach(d=>d.open=false);
const pair=[$('left'),$('right')];
for(const [i,input] of [$('before'),$('after')].entries()){
  input.onchange=()=>{
    const file=input.files[0];
    if(!file)return;
    URL.revokeObjectURL(pair[i].src);
    pair[i].src=URL.createObjectURL(file);
  };
}
$('reset').onclick=()=>pair.forEach(v=>{v.pause();v.currentTime=0});
$('sync').onclick=async()=>{
  if(!pair.every(v=>v.readyState>0)){$('message').textContent='Choose two local videos first.';return}
  if(pair.some(v=>!v.paused))pair.forEach(v=>v.pause());
  else{pair[1].currentTime=pair[0].currentTime;await Promise.all(pair.map(v=>v.play()))}
  $('sync').textContent=pair[0].paused?'Play together':'Pause both';
};
pair[0].ontimeupdate=()=>{
  if(pair.every(v=>!v.paused)&&Math.abs(pair[0].currentTime-pair[1].currentTime)>.12)
    pair[1].currentTime=pair[0].currentTime;
};
show(local);
