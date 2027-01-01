import {offline} from '../sandbox5/offline.mjs';
import {artifact} from '../evidence.mjs';

function drawAtlas(data,{main,add,table,select}){
  const {width:w,height:h,layers,locations,origin,cellSize}=data.map;
  const {checks,summary,sweep}=data;
  add(main,'p',w+' × '+h+' cells · '+cellSize+' m per cell · '+summary.bottlenecks+' cut vertices · '+summary.disconnected+' disconnected cells');
  const labels={routes:'Generated routes',traffic:'Observed traffic',deaths:'Deaths',bottlenecks:'Bottlenecks',unexplored:'Unexplored',
    disconnected:'Disconnected',density:'Objects and markers',resources:'Resources',blocked:'Obstacles'};
  const colors={deaths:[247,117,104],bottlenecks:[242,173,66],unexplored:[113,135,239],disconnected:[244,135,189],resources:[203,172,255]};
  const keys=Object.keys(labels).filter(k=>layers[k]);
  const controls=add(main,'nav');
  const layer=select(controls,'Layer','layer',keys.map(k=>labels[k]));
  const route=select(controls,'Route','route',['No overlay',...checks.map(c=>c.from+' → '+c.to)]);
  const distance=add(main,'p',null,'distance');
  const canvas=add(main,'canvas');
  canvas.tabIndex=0;canvas.setAttribute('aria-label','World grid. Click a cell or use the arrow keys to inspect it.');
  const unit=Math.max(2,Math.min(96,Math.floor(1536/Math.max(w,h))));
  canvas.width=w*unit;canvas.height=h*unit;
  const c=canvas.getContext('2d');
  const cell=add(main,'output',null,'cell');
  add(main,'p','Select a cell or use arrow keys. White circles show starts, diamonds mark resources, squares mark destinations. Dark cells are blocked.');
  if(!layers.traffic)add(main,'p','No visit samples supplied. Observed traffic, unexplored cells and deaths are unavailable.');
  let focus=locations.find(p=>p.kind==='spawn').at;
  function refresh(){
    const key=keys[layer.selectedIndex],values=layers[key],color=colors[key]??[89,221,190];
    const peak=values.reduce((a,b)=>Math.max(a,b),0);
    const selected=checks[route.selectedIndex-1];
    distance.textContent=labels[key]+' · scale 0 to '+peak+(selected?' · '+(selected.reachable?selected.distance+' m · '+(selected.path.length-1)+' steps':'Unreachable'):'');
    c.fillStyle='#1b2a42';c.fillRect(0,0,canvas.width,canvas.height);
    const gap=unit>=10?1:0;
    for(let i=0;i<values.length;i++){
      const alpha=values[i] ? .26+.74*Math.sqrt(values[i]/peak) : 0;
      c.fillStyle=alpha?'rgba('+color.join(',')+','+alpha+')':layers.blocked[i]?'#070c14':'#283a54';
      c.fillRect(i%w*unit,Math.floor(i/w)*unit,unit-gap,unit-gap);
    }
    const point=([x,y])=>[(x+.5)*unit,(y+.5)*unit];
    if(selected){
      c.strokeStyle=selected.reachable?'#ffdd83':'#ff826b';c.lineWidth=Math.max(2,unit*.12);
      c.beginPath();
      if(selected.reachable)for(const p of selected.path)c.lineTo(...point(p));
      else c.arc(...point(selected.target),unit*.46,0,Math.PI*2);
      c.stroke();
    }
    for(const p of locations){
      c.save();c.translate(...point(p.cell));
      c.fillStyle='#f4f8ff';c.strokeStyle='#101622';c.lineWidth=Math.max(1,unit*.04);
      const r=Math.max(2,unit*.19);
      c.beginPath();
      if(p.kind==='spawn')c.arc(0,0,r*1.3,0,Math.PI*2);
      else{if(p.kind==='resource')c.rotate(Math.PI/4);c.rect(-r,-r,2*r,2*r)}
      c.fill();c.stroke();c.restore();
    }
    const x=focus%w,y=Math.floor(focus/w);
    c.strokeStyle='#ffdd83';c.lineWidth=Math.max(1,unit*.06);
    c.strokeRect(x*unit,y*unit,unit,unit);
    const world=origin.map((v,i)=>(v+([x,y][i]+.5)*cellSize).toFixed(2));
    const markers=locations.filter(p=>p.at===focus).map(p=>p.id).join(' + ');
    cell.textContent=[markers,'Cell '+x+', '+y,'Center '+world.join(', ')+' m',labels[key]+' '+values[focus]].filter(Boolean).join(' · ');
  }
  canvas.onclick=e=>{
    const box=canvas.getBoundingClientRect();
    focus=Math.min(w-1,Math.floor((e.clientX-box.left)*w/box.width))+w*Math.min(h-1,Math.floor((e.clientY-box.top)*h/box.height));
    refresh();
  };
  canvas.onkeydown=e=>{
    const dx=Number(e.key==='ArrowRight')-Number(e.key==='ArrowLeft');
    const dy=Number(e.key==='ArrowDown')-Number(e.key==='ArrowUp');
    if(!dx&&!dy)return;
    e.preventDefault();
    focus=Math.max(0,Math.min(w-1,focus%w+dx))+w*Math.max(0,Math.min(h-1,Math.floor(focus/w)+dy));
    refresh();
  };
  layer.onchange=route.onchange=refresh;
  refresh();
  table(main,'Resource access',['Resource','Total','Start','Nearest (m)','Nearby','Reachable'],
    data.resources.flatMap(r=>r.starts.map(p=>[r.resource,r.total,p.spawn,p.nearest,p.nearby,p.reachable])));
  if(sweep){
    add(main,'h2','Seed tests');
    add(main,'p',sweep.model+' · '+sweep.failed+' of '+sweep.total+' failed · longest reachable path '+sweep.longest+' m');
    table(main,'First failures',['Seed','Reasons'],sweep.firstFailures.map(r=>[r.seed,r.flags.join(', ')]));
  }
}

export function artifacts(ctx,report){
  const {map:{width,height,cellSize,origin},checks}=report;
  return [offline(ctx,'atlas.html','Explore world heatmaps','World atlas',report,drawAtlas),
    artifact(ctx,'routes.json','Generated navigation tests',{width,height,cellSize,origin,checks})];
}
