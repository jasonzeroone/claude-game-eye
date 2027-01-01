import {scene,graph} from './scene.js';
import {scenarioBuilder} from './scenarios.js';

const $=id=>document.getElementById(id);
function el(tag,text,cls){
  const element=document.createElement(tag);
  if(text!==undefined)element.textContent=text;
  if(cls)element.className=cls;
  return element;
}
function action(text,fn){
  const button=el('button',text);
  button.onclick=fn;
  return button;
}
function note(text=''){
  $('notice').textContent=text;
  $('notice').hidden=!text;
}
function date(value){return new Date(value).toLocaleString(undefined,{dateStyle:'short',timeStyle:'short'})}
function metric(value){return Number.isFinite(value)?Number(value.toFixed(2)):'—'}
function choices(node,rows,value){
  node.replaceChildren(...rows.map(([id,title])=>new Option(title,id)));
  node.value=value;
}
function buttonState(type,active){
  for(const button of document.querySelectorAll('[data-'+type+']'))
    button.classList.toggle('active',button.dataset[type]===active);
}
function detail(label,value){
  const row=el('div',undefined,'line');
  row.append(el('span',label,'key'),el('b',value));
  return row;
}
function summary(label,value){
  const box=el('div');
  box.append(el('small',label),el('b',value));
  return box;
}

let project=0,view,session,live,sample=[],selected,revision=0,mode='bounds',tab='findings',polling=false;
let jobs={},latest,preview,showSchedule,controlsPending=false;
const call=(type,input={})=>window.gameEye({project,type,...input});
const model=scene($('scene'),choose);
const builder=scenarioBuilder({call,load,note});
$('scenarios').onclick=()=>builder.open(view.plan.name,session.allowPlay);
const sceneData=()=>live??view.scene;
const rows=()=>sceneData().objects;
const active=()=>view.report?.findings??[];
const current=f=>!['resolved','unverified'].includes(f.status);
function linked(f,o){
  if(live)return view.report?.session===live.session&&f.module==='live'&&f.id.startsWith('native.'+o.id+'.');
  if(f.module==='live')return false;
  return f.id.endsWith('.'+o.id)||f.id.startsWith('world.overlap.'+o.id+'.');
}
function choose(id){
  selected=id;
  if(mode==='preview')switchMode('bounds');
  drawScene();
}
function drawScene(){
  const objects=rows();
  const issues=new Set(objects.filter(o=>o.flagged||o.issues?.length).map(o=>o.id));
  for(const f of active().filter(current)){
    const object=objects.find(o=>linked(f,o));
    if(object)issues.add(object.id);
  }
  let pick=objects.find(o=>o.id===selected)??objects.find(o=>o.id===live?.selected)??
    objects.find(o=>issues.has(o.id))??objects[0];
  selected=pick?.id;
  $('counter').textContent=objects.length+' objects'+(live?.truncated?' · Partial':'');
  const selector=$('object');
  const options=objects.map(o=>[o.id,(issues.has(o.id)?'●  ':'')+o.name]);
  const token=JSON.stringify(options);
  if(selector.dataset.items!==token){
    choices(selector,options,selected);
    selector.dataset.items=token;
  }
  selector.value=selected;
  selector.disabled=!pick;
  $('select').disabled=!pick;
  const details=$('details');
  details.replaceChildren();
  if(pick){
    for(const issue of pick.issues??[])details.append(el('p',issue,'warning'));
    if(!live)for(const f of active().filter(f=>current(f)&&linked(f,pick)))details.append(el('p',f.title,f.severity));
    if(pick.kind)details.append(detail('Type',pick.kind));
    if(pick.parent)details.append(detail('Parent',pick.parent));
    details.append(detail('Center · m',pick.center.map(metric).join('  /  ')),
      detail('Size · m',pick.size.map(metric).join('  ×  ')));
    if(Number.isFinite(pick.triangles))details.append(detail('Triangles',pick.triangles.toLocaleString()));
    for(const variable of pick.variables??[])details.append(detail(variable.name,variable.value));
  }else details.append(el('p','Choose a plan with a scene snapshot or connect an editor.'));
  const raw=live?'Live · '+live.engine+' / '+live.scene+' · Frame '+live.frame:
    view.scene.run?'World graph / '+view.scene.run:'Current plan / '+view.plan.name;
  $('caption').textContent=mode==='bounds'?raw:'Latest camera capture';
  $('empty').hidden=mode==='bounds'?!!objects.length:!!preview;
  $('empty').textContent=mode==='bounds'?(view.scene.error||'No scene bounds available.'):'Waiting for a fresh camera capture from a connected editor.';
  $('hint').hidden=mode!=='bounds'||!pick;
  if(mode==='bounds')model.render(objects,selected,issues,sceneData().links??[]);
}

function switchMode(next){
  mode=next;
  buttonState('mode',mode);
  $('scene').hidden=document.querySelector('.hud').hidden=mode!=='bounds';
  $('camera').hidden=mode!=='preview'||!preview;
  drawScene();
}
function performanceView(){
  const frames=live?sample:view.scene.frames;
  $('sample').textContent=live?'Live samples':frames.length+' '+(view.scene.frameSource||'plan')+' samples';
  const values=frames.map(f=>f.frameMs).filter(n=>Number.isFinite(n)&&n>=0).sort((a,b)=>a-b);
  const mean=values.reduce((a,b)=>a+b,0)/values.length;
  const p95=values[Math.ceil(.95*values.length)-1];
  $('stats').replaceChildren(summary('Avg FPS',mean>0?Math.round(1000/mean):'—'),
    summary('P95 · ms',metric(p95)),summary('Peak · ms',metric(values.at(-1))));
  graph($('graph'),frames);
  const keys=[['frameMs','Frame','green'],['cpuMs','CPU','blue'],['gpuMs','GPU','warning']];
  const valid=keys.filter(([key])=>frames.some(row=>Number.isFinite(row[key])&&row[key]>=0));
  $('legend').replaceChildren(...valid.map(([,label,color])=>el('span',label+' · ms',color)));
  if(!valid.length)$('legend').textContent='No timing measurements';
}

function renderRows(){
  const report=view.report;
  buttonState('tab',tab);
  const list=$('rows'),headline=$('headline');
  list.replaceChildren();
  headline.replaceChildren();
  $('search').hidden=['runs','recordings'].includes(tab);
  if(report){
    const {pass,errors,warnings}=report.gate;
    headline.append(el('b',pass?'✓  Checks passed':'!  Review needed',pass?'pass':'error'),
      el('span',report.id+' · '+date(report.created)),
      el('span',errors+' error'+(errors===1?'':'s')+' · '+warnings+' warning'+(warnings===1?'':'s')),
      el('span',active().filter(f=>f.status==='unverified').length+' unverified'));
    if(report.count>active().length)headline.append(el('span','First 1,000 findings shown'));
  }else headline.append(el('span','Ready for your first inspection'));
  if(['runs','recordings'].includes(tab)){
    for(const run of view.history.filter(r=>tab==='runs'||r.recording)){
      const line=el('article');
      const review=tab==='runs'?action('Review',()=>load(run.id)):action('Watch',()=>{
        list.querySelector('video')?.remove();
        const video=el('video');
        video.controls=true;
        video.src='/media/'+project+'/'+run.id;
        line.after(video);
        video.scrollIntoView({block:'nearest'});
        video.play().catch(()=>note('Recording unavailable or too large.'));
      });
      line.append(el('span',run.pass?'Passed':'Failed','tag '+(run.pass?'pass':'error')),
        el('div',run.name+' · '+run.id),el('span',date(run.created)+' · Errors '+run.errors+' · Warnings '+run.warnings,'meta'),review);
      list.append(line);
    }
    if(!list.childElementCount)list.append(el('p',tab==='runs'?'No runs yet.':'No recorded playtests in the latest runs.'));
    return;
  }
  const query=$('search').value.toLowerCase();
  for(const f of active().filter(f=>tab==='findings'||current(f))){
    if(![f.key,f.title,f.detail].join(' ').toLowerCase().includes(query))continue;
    const line=el('article');
    const title=el('div');
    title.append(el('b',f.title),el('div',f.module+' / '+f.status+(f.source?' · '+f.source:''),'meta'));
    line.append(el('span',f.severity,'tag '+f.severity),title,el('span',tab==='tasks'?f.recommendation:f.detail,'meta'));
    if(tab==='tasks'){
      const status=el('select');
      status.setAttribute('aria-label','Task status for '+f.title);
      choices(status,['Open','Working','Review','Done'].map(v=>[v,v]),view.triage[f.key]??'Open');
      status.onchange=async()=>{
        const target=view;
        status.disabled=true;
        try{target.triage=await call('triage',{run:report.id,key:f.key,stage:status.value})}
        catch(e){note(e.message);status.value=target.triage[f.key]??'Open'}
        finally{status.disabled=false}
      };
      line.append(status);
    }else{
      const obj=rows().find(o=>linked(f,o));
      line.append(obj?action('Locate',()=>{choose(obj.id);$('scene').scrollIntoView({block:'nearest'})}):
        action('Details',()=>{
          $('found').textContent=[f.detail,f.recommendation].filter(Boolean).join(' ');
          $('about').querySelector('h2').textContent=f.title;
          $('about').querySelector('p+p').hidden=true;
          $('about').showModal();
        }));
    }
    list.append(line);
  }
  if(!list.childElementCount)list.append(el('p',report?'No matching '+tab+'.':'Run checks to collect evidence.'));
}

function updateStatus(status){
  jobs=status;
  const busy=!!(jobs.running||jobs.next);
  $('state').textContent=jobs.next?'Next '+date(jobs.next)+' · '+jobs.remaining+' left':jobs.state;
  $('start').hidden=$('schedule').hidden=busy;
  $('stop').hidden=!busy;
  $('start').disabled=$('schedule').disabled=!view.plan.planId;
}

async function load(run){
  const here=++revision;
  try{
    const data=await call('view',{run});
    if(here!==revision)return;
    $('setup').hidden=true;
    if(!data.plan.planId){
      const {canSetup}=await call('routes').catch(()=>({canSetup:false}));
      if(here!==revision)return;
      $('setup').hidden=!canSetup;
    }
    $('scenarios').disabled=false;
    note($('setup').hidden?data.plan.error:'Set up this project to create game-eye.json and enable local checks.');
    view=data;
    session.projects[project]=view.plan;
    $('project').options[project].textContent=view.plan.name;
    selected=null;
    latest=view.history[0]?.id;
    drawScene();renderRows();performanceView();
    const status=await call('status');
    if(here===revision)updateStatus(status);
  }catch(e){if(here===revision)note(e.message)}
}

async function poll(){
  if(polling||!view)return;
  const here=revision;
  polling=true;
  try{
    const result=await call('poll');
    if(here!==revision||!view)return;
    const changed=result.live?.session!==live?.session;
    const complete=result.status.completed&&result.status.completed!==jobs.completed;
    updateStatus(result.status);
    const previous=live;
    live=result.live;
    if(changed){sample=[];selected=null}
    if(live&&(changed||previous?.frame!==live.frame)){
      // Keep timings only. Holding on to object graphs for 300 samples can exhaust the window.
      const {frameMs,cpuMs,gpuMs}=live;
      sample.push({frameMs,cpuMs,gpuMs});
      if(sample.length>300)sample.shift();
    }
    $('connection').textContent=live?live.engine+(live.paused?' paused':' connected'):result.message;
    $('connection').className=live?'live':'';
    $('native').hidden=!(session.allowControl&&live?.disposable);
    $('pause').textContent=live?.paused?'Resume':'Pause';
    $('arm').textContent=live?.armed?'Disarm':'Break on fault';
    $('overlay').textContent=live?.overlay?'Hide overlay':'Show overlay';
    if(live?.fault)note('Frame '+live.faultFrame+' · '+live.fault);
    if(result.preview!==preview){
      preview=result.preview;
      if(preview)$('camera').src='/media/'+project+'/preview?t='+preview;
      else $('camera').removeAttribute('src');
      $('camera').hidden=mode!=='preview'||!preview;
    }
    if(complete&&result.status.completed!==latest)await load();
    else if(changed||live){drawScene();performanceView();if(changed)renderRows()}
  }catch(e){note(e.message)}
  finally{polling=false}
}

async function submit(){
  const task=showSchedule?'schedule':'start';
  const args={planId:view.plan.planId,play:$('trust').checked};
  if(showSchedule)Object.assign(args,{at:Date.now()+Number($('delay').value)*60000,
    count:Number($('count').value),minutes:Number($('interval').value)});
  try{updateStatus(await call(task,args));note();$('confirm').close()}
  catch(e){$('confirm').close();note(e.message)}
}

function prompt(schedule){
  showSchedule=schedule;
  const gameplay=view.plan.modules.includes('play');
  $('trust').checked=false;
  if(gameplay&&!session.allowPlay)return note('Gameplay disabled. Restart with --allow-play for a trusted offline build.');
  if(!schedule&&!gameplay)return submit();
  $('prompt').textContent=schedule?'Schedule inspections':'Confirm gameplay';
  $('summary').textContent=view.plan.name+' · '+view.plan.modules.join(', ');
  $('permission').hidden=!gameplay;
  $('trust').required=gameplay;
  $('timing').hidden=!schedule;
  $('queue').textContent=schedule?'Schedule checks':'Run checks';
  $('confirm').showModal();
}
async function control(op){
  if(controlsPending||!live)return;
  controlsPending=true;
  try{await call('control',{op,id:selected,session:live.session});note();await poll()}
  catch(e){note(e.message)}
  finally{controlsPending=false}
}
$('pause').onclick=()=>control(live.paused?'resume':'pause');
$('arm').onclick=()=>control(live.armed?'disarm':'arm');
$('overlay').onclick=()=>control(live.overlay?'overlayOff':'overlayOn');
$('select').onclick=()=>control('select');
$('capture').onclick=()=>control('capture');
$('home').onclick=model.home;
$('top').onclick=model.top;
$('minus').onclick=()=>model.zoomBy(.8);
$('plus').onclick=()=>model.zoomBy(1.25);
$('object').onchange=()=>choose($('object').value);
$('search').oninput=renderRows;
$('start').onclick=()=>prompt(false);
$('schedule').onclick=()=>prompt(true);
$('refresh').onclick=()=>load();
$('stop').onclick=async()=>{try{updateStatus(await call('stop'))}catch(e){note(e.message)}};
$('params').onsubmit=e=>{e.preventDefault();submit()};
$('cancel').onclick=()=>$('confirm').close();
$('dismiss').onclick=()=>$('about').close();
$('engines').onclick=()=>{
  const types=session.projects[project].engines.join(', ')||'Unknown';
  const installs=session.installed.map(r=>r.engine+' '+r.version).join(' · ')||'No standard installation found.';
  $('found').textContent='Project · '+types+'\nInstalled · '+installs;
  $('about').querySelector('h2').textContent='Detected engines';
  $('about').querySelector('p+p').hidden=false;
  $('about').showModal();
};
for(const button of document.querySelectorAll('[data-mode]'))button.onclick=()=>switchMode(button.dataset.mode);
for(const button of document.querySelectorAll('[data-tab]'))button.onclick=()=>{tab=button.dataset.tab;renderRows()};
$('project').onchange=async()=>{
  project=Number($('project').value);
  jobs={};live=null;preview=null;view=null;sample=[];tab='findings';
  $('setup').hidden=true;
  $('scenarios').disabled=true;
  buttonState('tab',tab);
  $('start').disabled=$('schedule').disabled=true;
  $('stop').hidden=true;
  $('rows').replaceChildren();
  $('headline').replaceChildren();
  $('camera').removeAttribute('src');
  $('search').value='';
  $('native').hidden=true;
  const requested=project;
  await load();
  if(project!==requested||!view)return;
  switchMode('bounds');
  model.home();
  await poll();
};
new ResizeObserver(()=>{if(view)performanceView()}).observe($('graph'));
try{
  session=await call('list');
  choices($('project'),session.projects.map((p,i)=>[i,p.name]),project);
  $('engines').textContent=session.installed.length+' engines';
  await load();
  await poll();
  setInterval(poll,650);
}catch(e){note(e.message)}
