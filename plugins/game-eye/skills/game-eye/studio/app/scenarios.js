const $=id=>document.getElementById(id);
const modes={action:'Action',key:'Key',pointer:'Mouse',touch:'Touch',pad:'Gamepad',wait:'Wait'};
const icons={
  action:'M13 2 4 14h7l-1 8 10-12h-8z',
  key:'M2 5h20v14H2z M6 9h.5 M10 9h.5 M14 9h.5 M18 9h.5 M7 15h10',
  pointer:'M5 3 20 13l-7 1 4 6-3 2-4-7-5 5z',
  touch:'M8 12V5a2 2 0 0 1 4 0v6l5 1q4 1 3 6l-1 4H9l-6-8q2-3 5 0z M4 6q0-4 4-5',
  pad:'M6 6h12q3 0 4 11 0 5-6-1H8q-6 6-6 1Q3 6 6 6z M6 11h4 M8 9v4 M15 11h.5 M18 9h.5',
  wait:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 7v5l4 2',
  up:'M6 15l6-6 6 6',down:'M6 9l6 6 6-6',
  copy:'M8 8h12v13H8z M15 5V3H3v13h2',
  remove:'M3 6h18 M6 6l1 15h10l1-15 M10 10v7 M14 10v7 M9 6V3h6v3',
  grip:'M9 6h.1 M15 6h.1 M9 12h.1 M15 12h.1 M9 18h.1 M15 18h.1',
};
function node(tag,cls,text){
  const out=document.createElement(tag);
  if(cls)out.className=cls;
  if(text!==undefined)out.textContent=text;
  return out;
}
function icon(name,size=16){
  const ns='http://www.w3.org/2000/svg';
  const svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
  svg.setAttribute('width',size);svg.setAttribute('height',size);
  svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
  path.setAttribute('d',icons[name]??icons.pointer);
  svg.append(path);
  return svg;
}
function tool(name,description,cls,fn,disabled=false){
  const button=node('button',cls);
  button.setAttribute('aria-label',description);
  button.title=description;
  button.disabled=disabled;
  button.append(icon(name));
  button.onclick=fn;
  return button;
}
const example=()=>({name:'first-lesson',seed:1,steps:[
  {kind:'action',id:'learn',mechanic:'tutorial',delay:0,expect:[{path:'tutorial.done',op:'eq',value:true}]}
]});
const fresh=kind=>({kind,delay:kind==='wait'?500:0,expect:[],...({
  action:{id:'learn'},key:{code:'Space',phase:'press'},pointer:{x:.5,y:.5,button:'left',phase:'tap'},
  touch:{x:.5,y:.5,finger:0,phase:'tap'},pad:{control:'button',index:0,value:1}
})[kind]});
const keyCodes=['Space','Enter','Escape','Tab','Backspace','ArrowUp','ArrowDown','ArrowLeft','ArrowRight',
  'ShiftLeft','ShiftRight','ControlLeft',...Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ',v=>'Key'+v),
  ...Array.from('0123456789',v=>'Digit'+v)];
const idPattern='[A-Za-z0-9][a-zA-Z0-9._\\-]{0,63}';
const rule=()=>({path:'tutorial.done',op:'eq',value:true});
const pair=(a,b)=>{const row=node('div','fieldPair');row.append(a,b);return row};
const count=(n,title)=>n+' '+title+(n===1?'':'s');

export function scenarioBuilder({call,load,note}){
  let route,selected,dirty,drag,listing,allowPlay,busy,file;
  const dialog=$('builder'),list=$('stepList'),library=$('routeLibrary');
  $('setup').onclick=async()=>{
    $('setup').disabled=$('project').disabled=true;
    try{await call('setup',{confirm:true});await load()}
    catch(err){note(err.message)}
    finally{$('setup').disabled=$('project').disabled=false}
  };
  function status(text,cls){
    $('routeStatus').replaceChildren(node('span',cls,text));
  }
  function update(){
    $('saveRoute').disabled=busy||!route.steps.length;
    $('replayRoute').disabled=!allowPlay||busy||!route.steps.length;
    $('replayRoute').title=allowPlay?'Replay in a separate browser':'Launch Desktop with --allow-play to enable offline replay';
    const checks=route.steps.reduce((sum,s)=>sum+s.expect.length,0);
    $('stepCount').textContent=count(route.steps.length,'step')+' · '+count(checks,'check');
  }
  function pending(active,replaying=false){
    busy=active;
    for(const panel of dialog.querySelectorAll('.builderHead,.builderCore'))panel.inert=active;
    $('replayRoute').hidden=replaying;
    $('stopReplay').hidden=!replaying;
    $('stopReplay').disabled=!replaying;
    update();
    if(replaying)$('stopReplay').focus();
  }
  async function run(task,message,replaying=false){
    if(busy)return;
    pending(true,replaying);
    status(message);
    try{await task()}
    catch(err){status(err.message,'error')}
    finally{
      pending(false);
      if(replaying)$('replayRoute').focus();
    }
  }
  $('stopReplay').onclick=async()=>{
    $('stopReplay').disabled=true;
    status('Stopping replay and closing the test browser…');
    try{await call('stopReplay')}
    catch(err){
      if(!$('stopReplay').hidden){
        $('stopReplay').disabled=false;
        status(err.message,'error');
      }
    }
  };
  function changed(){
    dirty=true;
    status('Unsaved changes. Saving keeps your previous versions.');
    update();
  }
  function start(next,source=''){
    route=next;
    file=source;
    library.value=source;
    dirty=false;
    selected=0;
    $('routeName').value=next.name;
    $('routeSeed').value=next.seed;
    $('routeName').setCustomValidity('');
    $('builder').querySelector('.builderCore').scrollTop=0;
    render();
  }
  function promptReplace(next){
    if(!dirty)return next();
    const d=$('discardDialog');
    d.returnValue='';
    d.onclose=()=>{if(d.returnValue==='discard')next()};
    $('discardEdits').onclick=()=>d.close('discard');
    $('keepEditing').onclick=()=>d.close('keep');
    d.showModal();
  }
  function close(){if(!busy)promptReplace(()=>dialog.close())}
  $('closeBuilder').onclick=close;
  dialog.oncancel=e=>{e.preventDefault();close()};
  function refreshOptions(){
    library.replaceChildren(new Option('Unsaved scenario',''),
      ...listing.routes.map(r=>new Option(r.name+' · '+count(r.steps,'step')+' · '+r.file.split('/').at(-1).slice(0,6),r.file)));
    library.value=file;
  }
  library.onchange=()=>{
    const target=library.value;
    library.value=file;
    if(!target)return $('newRoute').click();
    promptReplace(()=>run(async()=>{
      start(await call('loadRoute',{file:target}),target);
      status('Saved version opened. Changes save as a new version.');
    },'Opening scenario…'));
  };
  $('newRoute').onclick=()=>promptReplace(()=>{
    start({name:'new-scenario',seed:1,steps:[]});
    status('Add the first input, then check the expected game state.');
    $('routeName').select();
  });
  function heading(step){
    const type=modes[step.kind]??'Mouse';
    if(step.kind==='action')return type+' · '+(step.id||'Choose action');
    if(step.kind==='key')return type+' · '+step.code;
    if(step.kind==='pad')return type+' · '+step.control+' '+step.index;
    if(step.kind==='wait')return type+' · '+step.delay+' ms';
    return type+' · '+step.phase;
  }
  function caption(item,step){
    item.querySelector('.stepInfo b').textContent=heading(step);
    const detail=[step.mechanic,step.kind!=='wait'&&step.delay?step.delay+' ms':null,
      step.expect.length?count(step.expect.length,'check'):step.kind==='wait'?'Pause before continuing':'Input only'];
    item.querySelector('.stepInfo span').textContent=detail.filter(Boolean).join(' · ');
  }
  function place(index,step){
    if(route.steps.length>=2000)return status('A scenario supports up to 2,000 steps.','error');
    route.steps.splice(index,0,step);
    selected=index;changed();render();
  }
  function move(from,to){
    if(from===to||to<0||to>=route.steps.length)return;
    route.steps.splice(to,0,route.steps.splice(from,1)[0]);
    selected=to;changed();render();
  }
  function dragging(element,data){
    element.draggable=true;
    element.ondragstart=e=>{
      drag=data;
      e.dataTransfer.setData('text/plain','Game Eye step');
      e.dataTransfer.effectAllowed=drag.kind?'copy':'move';
    };
    element.ondragend=()=>{drag=null;list.querySelector('.dropTarget')?.classList.remove('dropTarget')};
  }
  list.ondragover=e=>{
    if(!drag)return;
    e.preventDefault();
    e.dataTransfer.dropEffect=drag.kind?'copy':'move';
    list.querySelector('.dropTarget')?.classList.remove('dropTarget');
    e.target.closest('li')?.classList.add('dropTarget');
  };
  list.ondrop=e=>{
    if(!drag)return;
    e.preventDefault();
    const pos=e.target.closest('li')?.dataset.position;
    const data=drag;
    drag=null;
    list.querySelector('.dropTarget')?.classList.remove('dropTarget');
    if(data.kind)place(pos===undefined?route.steps.length:Number(pos),fresh(data.kind));
    else move(data.index,pos===undefined?route.steps.length-1:Number(pos));
  };
  for(const [kind,title] of Object.entries(modes)){
    const add=tool(kind,'Add '+title.toLowerCase(),'addStep',()=>place(route.steps.length,fresh(kind)));
    add.append(title);add.dataset.add=kind;
    dragging(add,{kind});
    $('palette').append(add);
  }
  function render(){
    const steps=route.steps;
    const fragment=document.createDocumentFragment();
    steps.forEach((step,index)=>{
      const item=node('li',selected===index?'selected':'');
      item.dataset.kind=step.kind;item.dataset.position=index;
      dragging(item,{index});
      const handle=icon('grip');handle.classList.add('dragHandle');
      const choose=node('button','stepSelect'),info=node('span','stepInfo'),glyph=node('span','stepIcon');
      choose.setAttribute('aria-pressed',String(index===selected));
      choose.setAttribute('aria-keyshortcuts','Alt+ArrowUp Alt+ArrowDown');
      choose.onkeydown=e=>{
        if(!e.altKey||!['ArrowUp','ArrowDown'].includes(e.key))return;
        e.preventDefault();
        move(index,index+(e.key==='ArrowUp'?-1:1));
        list.children[selected].querySelector('.stepSelect').focus({preventScroll:true});
      };
      glyph.append(icon(step.kind,19));
      info.append(node('b'),node('span'));
      choose.append(glyph,info);
      choose.onclick=()=>{
        selected=index;
        render();
        list.children[index].querySelector('.stepSelect').focus({preventScroll:true});
        if(matchMedia('(max-width:740px)').matches)$('routeFields').scrollIntoView({block:'nearest'});
      };
      const tools=node('div','stepTools');
      tools.append(tool('up','Move step '+(index+1)+' up','moveUp',()=>move(index,index-1),!index),
        tool('down','Move step '+(index+1)+' down','moveDown',()=>move(index,index+1),index===steps.length-1),
        tool('copy','Duplicate step '+(index+1),'copyStep',()=>place(index+1,structuredClone(step))),
        tool('remove','Remove step '+(index+1),'removeStep',()=>{
          steps.splice(index,1);
          selected=Math.max(0,Math.min(selected-(index<selected?1:0),steps.length-1));
          changed();render();
        }));
      item.append(handle,node('span','stepIndex',String(index+1).padStart(2,'0')),choose,tools);
      caption(item,step);
      fragment.append(item);
    });
    list.replaceChildren(fragment);
    list.children[selected]?.scrollIntoView({block:'nearest'});
    fields();
    update();
  }
  $('routeName').pattern=idPattern;
  $('routeName').title='Use letters, digits, dots, dashes or underscores. Start with a letter or digit.';
  $('routeName').oninput=()=>{
    route.name=$('routeName').value;
    $('routeName').setCustomValidity($('routeName').validity.patternMismatch?$('routeName').title:'');
    changed();
  };
  $('routeSeed').oninput=()=>{route.seed=$('routeSeed').valueAsNumber;changed()};
  function field(title,value,assign,options={}){
    const {values,min,max,step=1,optional=false,pattern}=options;
    const label=node('label',null,title),control=node(values?'select':'input');
    if(values){
      for(const option of values){
        const [v,text]=Array.isArray(option)?option:[option,option];
        control.add(new Option(text,v));
      }
    }else if(min!==undefined){
      Object.assign(control,{type:'number',min,max,step});
    }else{
      control.spellcheck=false;
      control.maxLength=pattern?64:128;
      if(pattern)control.pattern=idPattern;
    }
    control.setAttribute('aria-label',title);
    control.required=!optional;
    control.value=value??'';
    control.oninput=()=>{
      assign(control.type==='number'?control.valueAsNumber:control.value);
      changed();
      caption(list.children[selected],route.steps[selected]);
    };
    label.append(control);
    return label;
  }
  function fields(){
    const step=route.steps[selected],root=$('routeFields');
    root.replaceChildren();
    $('stepNumber').textContent=step?'Step '+(selected+1):'';
    if(!step){root.append(node('p',null,'Choose an input to begin building your scenario.'));return}
    const set=key=>value=>{step[key]=value};
    const pick=(title,key,values)=>field(title,step[key],set(key),{values});
    const number=(title,key,min,max,increment=1)=>field(title,step[key],set(key),{min,max,step:increment});
    if(step.kind==='action')root.append(field('Action ID',step.id,set('id'),{pattern:true}));
    if(step.kind==='key')root.append(pair(pick('Key','code',keyCodes),pick('Phase','phase',['press','down','up'])));
    if(['pointer','click','touch'].includes(step.kind)){
      root.append(pair(number('X position','x',0,1,'any'),number('Y position','y',0,1,'any')),
        node('p','settingHelp','Use 0 to 1 from the top left of the game view.'),
        pair(pick('Phase','phase',['tap','down','move','up']),step.kind==='touch'?number('Finger','finger',0,9):
          pick('Button','button',['left','right','middle'])));
    }
    if(step.kind==='pad')root.append(pair(pick('Control','control',['button','axis']),number('Index','index',0,63)),
      number('Value','value',-1,1,'any'));
    root.append(pair(field('Mechanic',step.mechanic,v=>{if(v)step.mechanic=v;else delete step.mechanic},
      {pattern:true,optional:true}),number('Delay (ms)','delay',0,30000)));
    root.append(node('p','settingHelp','Label a checked step to measure coverage for that mechanic.'));
    root.append(node('h3','checkSection','Expected state'));
    step.expect.forEach((check,i)=>{
      const card=node('div','stepCheck'),header=node('div','checkHeading');
      header.append(node('small',null,'Check '+(i+1)),tool('remove','Remove check '+(i+1),'removeCheck',()=>{
        step.expect.splice(i,1);changed();render();
      }));
      const type=typeof check.value;
      const path=field('State path',check.path,v=>{check.path=v});
      const kind=field('Type',type,v=>{
        check.value=v==='boolean'?true:v==='number'?0:'';
        if(v!=='number')check.op='eq';
        fields();
      },{values:[['boolean','Boolean'],['number','Number'],['string','Text']]});
      const ops=[['eq','Equals']];
      if(type==='number')ops.push(['gte','At least'],['lte','At most']);
      const match=field('Comparison',check.op,v=>{check.op=v},{values:ops});
      const attrs=type==='boolean'?{values:[['true','True'],['false','False']]}:
        type==='number'?{min:-Number.MAX_VALUE,max:Number.MAX_VALUE,step:'any'}:{pattern:true};
      const value=field('Value',check.value,v=>{check.value=type==='boolean'?v==='true':v},attrs);
      card.append(header,path,pair(kind,match),value);
      root.append(card);
    });
    const add=node('button',null,'+ Add check');
    add.id='addCheck';
    add.disabled=step.expect.length>=32;
    add.onclick=()=>{step.expect.push(rule());changed();render();$('addCheck').scrollIntoView({block:'nearest'})};
    root.append(add);
  }
  function valid(){
    for(const input of dialog.querySelectorAll('input,select')){
      if(!input.reportValidity()){
        status('Complete the highlighted field before continuing.','error');
        return false;
      }
    }
    return true;
  }
  $('saveRoute').onclick=()=>{
    if(!valid())return;
    run(async()=>{
      const saved=await call('saveRoute',{route});
      file=saved.file;
      listing.routes.unshift(saved);
      refreshOptions();
      dirty=false;
      status('Saved '+saved.name+' as a new version.','pass');
    },'Saving scenario…');
  };
  $('replayRoute').onclick=()=>{
    if(!allowPlay||!valid())return;
    if(!route.steps.some(s=>s.mechanic&&s.expect.length)){
      status('Add a mechanic and an expected state to at least one step.','error');
      return;
    }
    $('routeEntry').value=listing.entry??'';
    $('replaySummary').textContent=route.name+' · '+$('stepCount').textContent;
    $('replayTrust').checked=false;
    $('verifyReplay').disabled=true;
    $('confirmReplay').showModal();
  };
  $('replayTrust').onchange=()=>{$('verifyReplay').disabled=!$('replayTrust').checked};
  $('cancelReplay').onclick=()=>$('confirmReplay').close();
  $('verifyReplay').onclick=()=>{
    if(!allowPlay||!$('replayTrust').checked||!$('routeEntry').reportValidity())return;
    const entry=$('routeEntry').value.trim();
    $('confirmReplay').close();
    run(async()=>{
      const result=await call('replay',{route,entry,play:true});
      $('stopReplay').disabled=true;
      if(result.stopped)return status('Replay stopped. The scenario is still editable.');
      const {summary,id,pass}=result;
      const passed=pass&&summary.coveragePct===100&&!summary.failed&&!summary.unstable;
      status([passed?'Passed':'Needs review',count(summary.runs,'run'),summary.coveragePct+'% coverage',
        summary.failed+' failed',summary.unstable+' unstable',summary.confidence,id].join(' · '),passed?'pass':'warning');
      listing.entry=entry;
      await load(id);
    },'Replaying '+route.name+' in a disposable browser…',true);
  };
  async function open(name,canPlay){
    if(dialog.open)return;
    allowPlay=canPlay;
    $('routeProject').textContent=name;
    listing={routes:[]};
    library.replaceChildren();
    start(example());
    dialog.showModal();
    await run(async()=>{
      listing=await call('routes');
      refreshOptions();
      status(listing.skipped?listing.skipped+' saved versions could not be read.':
        canPlay?'Example scenario. Match the action and state path to your game.':'Launch Desktop with --allow-play to enable offline replay.');
    },'Reading saved scenarios…');
  }
  return {open};
}
