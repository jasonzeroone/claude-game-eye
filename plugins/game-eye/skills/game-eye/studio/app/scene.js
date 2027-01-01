const clamp=(x,min,max)=>Math.max(min,Math.min(max,x));

function prepare(canvas){
  const {width:w,height:h}=canvas.getBoundingClientRect();
  const scale=Math.min(devicePixelRatio,2);
  canvas.width=Math.round(w*scale);
  canvas.height=Math.round(h*scale);
  const ctx=canvas.getContext('2d');
  ctx.scale(scale,scale);
  return {ctx,w,h};
}

export function graph(canvas,frames){
  const {ctx,w,h}=prepare(canvas);
  const series=[['frameMs','#cafd71'],['cpuMs','#77d4fd'],['gpuMs','#ffcf80']];
  const ceiling=Math.max(20,...frames.flatMap(row=>series.map(([key])=>row[key]).filter(Number.isFinite)));
  for(let i=1;i<=4;i++){
    ctx.fillStyle='#343b45';
    ctx.fillRect(0,h*i/4-1,w,1);
  }
  for(const [key,color] of series){
    ctx.strokeStyle=color;
    ctx.lineWidth=1.8;
    ctx.beginPath();
    let inSegment=false;
    frames.forEach((row,i)=>{
      const v=row[key];
      if(!Number.isFinite(v)||v<0){inSegment=false;return}
      const x=i*(w-2)/Math.max(1,frames.length-1)+1,y=h-3-v*(h-6)/ceiling;
      if(!inSegment)ctx.moveTo(x,y);
      else ctx.lineTo(x,y);
      if(frames.length===1)ctx.lineTo(x+4,y);
      inSegment=true;
    });
    ctx.stroke();
  }
}

export function scene(canvas,select){
  let objects=[],links=[],pick,flagged=new Set(),yaw,pitch,zoom,pan,hits=[],drag;
  const defaults=()=>{yaw=-.68;pitch=.55;zoom=1;pan=[0,0]};
  defaults();

  function draw(){
    const {ctx,w,h}=prepare(canvas);
    hits=[];
    if(!w||!h||!objects.length)return;
    const min=[Infinity,Infinity,Infinity],max=min.map(n=>-n);
    for(const o of objects)for(let i=0;i<3;i++){
      min[i]=Math.min(min[i],o.center[i]-o.size[i]/2);
      max[i]=Math.max(max[i],o.center[i]+o.size[i]/2);
    }
    const focus=min.map((x,i)=>(x+max[i])/2);
    const extent=max.map((x,i)=>x-min[i]);
    const cx=Math.cos(yaw),sx=Math.sin(yaw),cy=Math.cos(pitch),sy=Math.sin(pitch);
    const far=Math.max(...extent,.1);
    const scale=zoom*Math.min(w*.81/(Math.abs(cx)*extent[0]+Math.abs(sx)*extent[2]+.05),
      h*.72/(Math.abs(sx)*sy*extent[0]+cy*extent[1]+Math.abs(cx)*sy*extent[2]+.05));
    const project=([x,y,z])=>{
      x-=focus[0];y-=focus[1];z-=focus[2];
      const depth=x*sx+z*cx;
      return [w/2+pan[0]+(x*cx-z*sx)*scale,h/2+pan[1]+(depth*sy-y*cy)*scale,depth*cy+y*sy];
    };
    const unit=10**Math.floor(Math.log10(far/3));
    const gridStep=unit*Math.max(1,Math.round(far/(unit*14)));
    const span=gridStep*42;
    ctx.lineWidth=1;
    for(let i=-42;i<=42;i++)for(const horizontal of [true,false]){
      ctx.strokeStyle=i===0?'#4f77886b':i%5===0?'#51798952':'#58768629';
      ctx.beginPath();
      for(const n of [-span,span]){
        const pos=[focus[0]+(horizontal?n:i*gridStep),min[1],focus[2]+(horizontal?i*gridStep:n)];
        const [x,y]=project(pos);
        if(n<0)ctx.moveTo(x,y);else ctx.lineTo(x,y);
      }
      ctx.stroke();
    }
    const palette={
      warning:['#ffbc74','#c47944','#9c552d'],selected:['#d1f998','#8eba5c','#61893c'],
      default:['#9cbfce','#5c869a','#44677c'],low:['#517486','#385166','#2d485a'],
    };
    // Sort the far corners so horizontal ground slabs stay under structures.
    const shapes=objects.map(o=>{
      const origin=project(o.center);
      const depth=origin[2]-(Math.abs(sx)*cy*o.size[0]+sy*o.size[1]+Math.abs(cx)*cy*o.size[2])/2;
      return {o,origin,depth};
    }).sort((a,b)=>a.depth-b.depth);
    const locations=new Map(shapes.map(shape=>[shape.o.id,shape.origin]));
    for(const route of links){
      const [x,y]=locations.get(route.from),[u,v]=locations.get(route.to);
      const angle=Math.atan2(v-y,u-x),mx=(x+u)/2,my=(y+v)/2;
      ctx.strokeStyle=route.passed===false?'#ff8e81':route.passed?'#cafd71':'#7598bb';
      ctx.lineWidth=2;
      ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(u,v);ctx.stroke();
      if(route.oneWay)for(const side of [-.55,.55]){
        ctx.beginPath();ctx.moveTo(mx,my);
        ctx.lineTo(mx-9*Math.cos(angle+side),my-9*Math.sin(angle+side));ctx.stroke();
      }
    }
    const labels=[];
    for(const {o,origin} of shapes){
      const active=o.id===pick,marked=flagged.has(o.id);
      const shade=palette[active?'selected':marked?'warning':o.size[1]<far*.045?'low':'default'];
      const vertices=Array.from({length:8},(_,i)=>project(o.center.map((c,k)=>c+(i&(1<<k)?1:-1)*Math.max(.003,o.size[k])/2)));
      const faces=[sx>=0?[1,3,7,5]:[0,2,6,4],cx>=0?[4,5,7,6]:[0,1,3,2],[2,3,7,6]];
      const paths=[];
      for(let j=0;j<faces.length;j++){
        const path=new Path2D();
        faces[j].forEach((n,i)=>{
          const [x,y]=vertices[n];
          if(i===0)path.moveTo(x,y);else path.lineTo(x,y);
        });
        path.closePath();
        ctx.fillStyle=shade[2-j];
        ctx.strokeStyle=active?'#e7ffc4':'#112534a8';
        ctx.lineWidth=active?1.4:.8;
        ctx.fill(path);ctx.stroke(path);
        paths.push(path);
      }
      hits.push({id:o.id,paths});
      if(active||marked&&labels.length<6)labels.push({active,name:o.name,x:origin[0],y:Math.min(...vertices.map(v=>v[1]))});
    }
    ctx.setTransform(1,0,0,1,0,0);
    const ratio=canvas.width/w;
    ctx.scale(ratio,ratio);
    const used=[];
    for(const {active,name,x,y} of labels.sort((a,b)=>Number(b.active)-Number(a.active))){
      ctx.font='600 12px Segoe UI, sans-serif';
      const label=name.length>22?name.slice(0,21)+'…':name;
      const width=ctx.measureText(label).width+24;
      const left=clamp(x-width/2,8,w-width-8),top=clamp(y-40,34,h-60);
      if(!active&&used.some(([l,t,r])=>Math.abs(t-top)<28&&l<left+width&&r>left))continue;
      used.push([left,top,left+width]);
      ctx.strokeStyle=ctx.fillStyle=active?'#cafd71':'#ffbe76';
      ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(left+width/2,top+22);ctx.stroke();
      ctx.beginPath();ctx.roundRect(left,top,width,23,6);ctx.fill();
      ctx.fillStyle='#182128';ctx.fillText(label,left+12,top+15.5);
    }
  }

  function zoomBy(scale){zoom=clamp(zoom*scale,.25,10);draw()}
  canvas.onpointerdown=e=>{
    drag={x:e.clientX,y:e.clientY,yaw,pitch,pan};
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove=e=>{
    if(!drag)return;
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
    if(e.shiftKey)pan=[drag.pan[0]+dx,drag.pan[1]+dy];
    else {yaw=drag.yaw+dx*.008;pitch=clamp(drag.pitch+dy*.006,.08,Math.PI/2)}
    draw();
  };
  canvas.onpointercancel=()=>{drag=null};
  canvas.onpointerup=e=>{
    if(!drag)return;
    const tap=Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<5;
    drag=null;
    if(!tap)return;
    const rect=canvas.getBoundingClientRect();
    const candidate=hits.findLast(({paths})=>paths.some(path=>canvas.getContext('2d')
      .isPointInPath(path,e.offsetX*canvas.width/rect.width,e.offsetY*canvas.height/rect.height)));
    if(candidate)select(candidate.id);
  };
  canvas.onwheel=e=>{e.preventDefault();zoomBy(e.deltaY<0?1.15:1/1.15)};
  canvas.onkeydown=e=>{
    if(!e.key.startsWith('Arrow'))return;
    e.preventDefault();
    yaw+=e.key==='ArrowRight'?.13:e.key==='ArrowLeft'?-.13:0;
    pitch=clamp(pitch+(e.key==='ArrowDown'?.1:e.key==='ArrowUp'?-.1:0),.08,Math.PI/2);
    draw();
  };
  new ResizeObserver(draw).observe(canvas);
  return {
    render(rows,id,issues,edges){objects=rows;pick=id;flagged=issues;links=edges;draw()},
    home(){defaults();draw()},
    top(){pitch=Math.PI/2;yaw=0;pan=[0,0];draw()},
    zoomBy
  };
}
