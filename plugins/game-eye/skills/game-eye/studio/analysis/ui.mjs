function luminance(hex) {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return null;
  const rgb=hex.slice(1).match(/../g).map(c=>parseInt(c,16)/255)
    .map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
  return .2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2];
}

function inspectFocus(ui,controls,env) {
  const byId=new Map(controls.map(c=>[c.id,c]));
  const start=ui.start??controls[0]?.id;
  if (!byId.has(start)) throw Error('Unknown initial controller target');
  if (!controls.every(c=>Array.isArray(c.controllerLinks))) {
    env.limitations.push('Controller reachability needs outgoing links for every enabled control.');
    return;
  }
  const reached=new Set([start]);
  const reverse=new Map(controls.map(c=>[c.id,[]]));
  for (const id of reached) {
    for (const target of byId.get(id).controllerLinks) {
      if (!byId.has(target)) env.issue('ui.link.'+id+'.'+target,'Missing focus target',id+' points to unavailable '+target+'.');
      else { reached.add(target); reverse.get(target).push(id); }
    }
  }
  for (const c of controls) if (!reached.has(c.id))
    env.issue('ui.controller.'+c.id,'Unreachable controller target',c.id+' cannot be reached from '+start+'. Add a directional focus link.');
  if (ui.returnTo!==undefined) {
    if (!byId.has(ui.returnTo)) throw Error('Unknown return target.');
    const returns=new Set([ui.returnTo]);
    for (const id of returns) for (const source of reverse.get(id)) returns.add(source);
    for (const id of reached) if (!returns.has(id))
      env.issue('ui.trap.'+id,'No controller return path',id+' cannot navigate back to '+ui.returnTo+'.');
  }
  return [...reached];
}

function tabOrder(ui,controls,env) {
  if (!controls.every(c=>Number.isInteger(c.tabIndex))) {
    env.limitations.push('Keyboard order needs a tabIndex on every enabled control.');
    return;
  }
  const priority=c=>c.tabIndex===0?Infinity:c.tabIndex;
  const order=controls.filter(c=>c.tabIndex>=0).sort((a,b)=>priority(a)-priority(b)).map(c=>c.id);
  if (ui.keyboardOrder) {
    if (!Array.isArray(ui.keyboardOrder)) throw Error('Use an array for keyboardOrder.');
    if (ui.keyboardOrder.length!==order.length||order.some((id,i)=>ui.keyboardOrder[i]!==id))
      env.issue('ui.order','Unexpected keyboard order','The estimated tab sequence differs from keyboardOrder. Confirm with Tab and Shift+Tab.');
  }
  return order;
}

function controlMap(width,height,[t,r,b,l],controls,env) {
  const warnings=new Set(env.findings.map(f=>f.rect).filter(Boolean));
  const areas=controls.map(c=>{
    const [x,y,w,h]=c.rect;
    const color=warnings.has(c.rect)?'#fa7568':'#66ddc4';
    const label=c.id.replace(/[<>&\x00-\x1f]/g,'_');
    return '<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" fill="'+color+'" stroke="'+color+'"><title>'+label+'</title></rect>';
  });
  env.write('Control geometry and safe area','controls.svg','<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+width+' '+height+'">'+
    '<title>Red indicates a control warning. The dashed line is the safe area.</title>'+
    '<rect width="100%" height="100%" fill="#142738"/><rect x="'+l+'" y="'+t+'" width="'+(width-l-r)+'" height="'+(height-b-t)+
    '" fill="none" stroke="#e1f75e" stroke-dasharray="5 5"/><g fill-opacity=".4">'+areas.join('')+'</g></svg>');
}

function importUI(options,env) {
  const {capture,frame}=options;
  const text=env.read(capture).toString('utf8').trim();
  let data;
  if (/\.jsonl$/i.test(capture)) {
    if (!Number.isSafeInteger(frame)||frame<0) throw Error('Select a nonnegative UI frame from timeline.jsonl.');
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const row=JSON.parse(line);
      if (row.frame===frame && row.ui) { data=row.ui; break; }
    }
    if (!data) throw Error('No recorded UI frame with that number.');
    env.summary.uiFrame=frame;
  } else {
    data=JSON.parse(text).ui;
    if (!data) throw Error('Expected a device capture with UI observations.');
  }
  for (const key of ['safe','textScale','keyboardOrder','expected','start','returnTo'])
    if (Object.hasOwn(options,key)) data[key]=options[key];
  return data;
}

export function uiReport(ui,env) {
  if (ui.capture) ui=importUI(ui,env);
  const {controls,width,height,textScale=1,safe=[0,0,0,0]}=ui;
  if (!Array.isArray(controls) || controls.length>5000 || ![width,height,textScale].every(n=>Number.isFinite(n)&&n>0) ||
      !Array.isArray(safe)||safe.length!==4||!safe.every(n=>Number.isFinite(n)&&n>=0))
    throw Error('Expected positive viewport dimensions, four insets and up to 5000 controls.');
  const [top,right,bottom,left]=safe;
  if (top+bottom>=height||left+right>=width) throw Error('Insets exceed UI dimensions.');
  const active=controls.filter(c=>!c.disabled);
  const contrast=Object.create(null), actions=new Map(), sizes=new Map();
  const result=env.measurements.ui={enabled:active.length,contrast};
  env.summary.controls=controls.length;
  if (new Set(active.map(c=>c.id)).size!==active.length) throw Error('Expected unique control IDs');
  if (active.length) result.controllerReachable=inspectFocus(ui,active,env);
  else env.limitations.push('No enabled UI controls were supplied.');
  for (const c of active) {
    if (typeof c.id!=='string'||!c.id||!Array.isArray(c.rect)||c.rect.length!==4||!c.rect.every(Number.isFinite))
      throw Error('Each control needs an ID and [left,top,width,height].');
    const [x,y,w,h]=c.rect, cw=c.contentWidth??w, ch=c.contentHeight??h;
    if (w<0||h<0) throw Error('Expected nonnegative control dimensions.');
    const warn=(key,title,detail)=>env.issue('ui.'+key+'.'+c.id,title,c.id+'. '+detail,'warning',{rect:c.rect});
    if (Math.min(w,h)<24) warn('target','Small tap target','Review spacing around '+w+' × '+h+' px.');
    if (x<left || y<top || x+w>width-right || y+h>height-bottom)
      warn('safe','Outside safe area','Check scroll position, insets and screen cutouts.');
    if (c.tabIndex<0 && !c.keyboardAlternative) warn('tab','Outside tab order','Check keyboard access or composite navigation.');
    if (c.labelled===false) warn('unlabelled','Missing control label','Supply an accessible name.');
    if (c.blockedBy) warn('blocked','Blocked control','Check which layer receives input.');
    if (c.fontSize<14) warn('small','Small text','Review readability at '+c.fontSize+' px.');
    const fg=luminance(c.fg),bg=luminance(c.bg);
    if (fg!==null&&bg!==null) {
      const ratio=(Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05);
      contrast[c.id]=+ratio.toFixed(2);
      if (ratio<(c.fontSize>=24||c.bold&&c.fontSize>=18.67?3:4.5))
        warn('contrast','Low contrast','Foreground and background ratio '+contrast[c.id]+'. Increase separation.');
    }
    if (c.textWidth>cw+.5 || c.textHeight>ch+.5 || c.truncated)
      warn('overflow','Content overflow','Check wrapping, truncation and available space.');
    else if (textScale>1 && (c.textWidth*textScale>cw+.5||c.textHeight*textScale>ch+.5))
      warn('scale','Text enlargement may clip','Test the layout at '+Math.round(textScale*100)+'% text size.');
    for (const [locale,pixels] of Object.entries(c.localeWidths??{})) if (pixels>cw+.5)
      env.issue('ui.locale.'+c.id+'.'+locale,'Localized text may overflow',
        c.id+' in '+locale+' needs '+pixels+' px within '+cw+' px. Review wrapping.');
    if (c.action) {
      if (actions.has(c.action)) warn('duplicate','Repeated action','Shares an action with '+actions.get(c.action)+'. Check menu clarity.');
      actions.set(c.action,c.id);
    }
    if (c.role && c.fontSize) {
      const group=sizes.get(c.role)??new Set();
      group.add(c.fontSize); sizes.set(c.role,group);
    }
  }
  for (const [role,group] of sizes) if (group.size>3)
    env.issue('ui.consistency.'+role,'Mixed text sizes',role+' uses '+group.size+' different sizes. Review typography.','info');
  for (const [name,target] of Object.entries(ui.expected??{}))
    if (ui.settings?.[name]!==target) env.issue('ui.setting.'+name,'Setting missing or different',name+' did not match the requested setting.');
  result.unmeasuredContrast=active.length-Object.keys(contrast).length;
  if (active.length) {
    result.keyboardOrder=tabOrder(ui,active,env);
    controlMap(width,height,safe,active,env);
  }
  env.limitations.push('Contrast uses reported opaque colors. Keyboard checks use tab order, and controller checks use supplied focus links. Confirm actual operation with input tests.');
}
