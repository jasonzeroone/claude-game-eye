const point=p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite);

function navigation({rows,heights,collisions=[],maxStep=.5},env) {
  const width=rows?.[0]?.length,height=rows?.length;
  if (!Array.isArray(rows)||!width||width>512||height>512||!rows.every(row=>
    typeof row==='string' && row.length===width && /^[S.#ER!]+$/.test(row)))
    throw Error('Supply a rectangular grid up to 512 × 512.');
  if (heights && (!Array.isArray(heights)||heights.length!==height||!heights.every(row=>
    Array.isArray(row)&&row.length===width&&row.every(Number.isFinite)))) throw Error('Invalid elevation grid.');
  if (!Number.isFinite(maxStep)||maxStep<0) throw Error('Invalid maximum step.');
  const map=rows.join(''),start=map.indexOf('S'),walls=new Set(),hidden=[];
  if (start<0||map.lastIndexOf('S')!==start) throw Error('Specify one spawn cell.');
  for (const {cell:[x,y],visible} of collisions) {
    if (![x,y].every(Number.isInteger)||x<0||y<0||x>=width||y>=height) throw Error('Invalid collision cell.');
    walls.add(y*width+x);
    if (visible===false) hidden.push([x,y]);
  }
  const open=p=>map[p]!=='#'&&!walls.has(p);
  const level=p=>heights?.[Math.floor(p/width)][p%width]??0;
  function neighbours(p) {
    const list=[];
    if (p%width) list.push(p-1);
    if (p%width<width-1) list.push(p+1);
    if (p>=width) list.push(p-width);
    if (p+width<map.length) list.push(p+width);
    return list;
  }
  function flood(seed,roadsOnly=false) {
    const visited=new Set();
    if (seed>=0&&open(seed)) visited.add(seed);
    for (const p of visited) for (const n of neighbours(p)) {
      if (!open(n)||roadsOnly&&map[n]!=='R'||Math.abs(level(n)-level(p))>maxStep) continue;
      visited.add(n);
    }
    return visited;
  }
  const reached=flood(start),roads=flood(map.indexOf('R'),true);
  env.summary.reachableCells=reached.size;
  if (!reached.size) env.issue('world.spawn','Spawn is blocked','A collider occupies the spawn cell. Check the player starting point.','error');
  const problems={seam:[],wall:hidden,escape:[],exit:[],road:[],unreachable:[]};
  const colors=new Map();
  for (let p=0;p<map.length;p++) {
    const cell=[p%width,Math.floor(p/width)];
    if (open(p)) {
      if (!reached.has(p)) problems.unreachable.push(cell);
      if (neighbours(p).some(n=>n>p&&open(n)&&Math.abs(level(n)-level(p))>maxStep))
        problems.seam.push(cell);
    }
    if (map[p]==='R'&&!roads.has(p)) problems.road.push(cell);
    if (map[p]==='E'&&!reached.has(p)) problems.exit.push(cell);
    if (map[p]==='!'&&reached.has(p)) problems.escape.push(cell);
    const color=walls.has(p)?'#906bf6':!open(p)?'#25374a':!reached.has(p)?'#f86565':
      ({S:'#ffffff',R:'#7cafee',E:'#e4f567','!':'#ff972f'})[map[p]]??'#52ae99';
    if (!colors.has(color)) colors.set(color,[]);
    colors.get(color).push('M'+cell.join(' ')+'h1v1h-1z');
  }
  const rules={
    seam:'Height discontinuities exceed the configured step. Check cliff and terrain joins.',
    wall:'Invisible colliders block cells. Check intended boundaries.',
    escape:'A forbidden cell is reachable. Inspect edge barriers.',
    exit:'An entrance or exit cannot be reached from spawn. Inspect the route.',
    road:'Disconnected road cells. Check junctions and grade changes.',
    unreachable:'Walkable cells cannot be reached from spawn. Review intended islands.',
  };
  const results={};
  for (const [rule,cells] of Object.entries(problems)) {
    results[rule]={count:cells.length,cells:cells.slice(0,512)};
    if (cells.length) env.issue('world.'+rule,rules[rule].split('.')[0],
      cells.length+' cells, starting at '+cells[0].join(', ')+'. '+rules[rule],
      ['escape','exit'].includes(rule)?'error':'warning');
  }
  const paths=[...colors].map(([fill,commands])=>'<path fill="'+fill+'" d="'+commands.join('')+'"/>').join('');
  env.write('Navigation coverage','navigation.svg',
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+width+' '+height+'" shape-rendering="crispEdges">'+
    '<title>White spawn, mint reachable, red unreachable, blue road, yellow exit, orange forbidden, purple collision</title>'+
    paths+'</svg>');
  env.limitations.push('Grid search uses four cardinal directions with a step-height limit. Validate jumps and dynamic obstacles in the engine.');
  return {width,height,reachable:reached.size,...results};
}

function inspectSections({objects,sectionSize=64,clearance=.1},env,budgets) {
  if (!Array.isArray(objects)||objects.length>50000||!Number.isFinite(sectionSize)||sectionSize<=0||
    !Number.isFinite(clearance)||clearance<0) throw Error('Invalid objects or section size.');
  const flagged=new Set(),sections=new Map(),boxes=[],ids=new Set();
  const flat=objects.length>0&&objects.every(o=>o.size?.[2]===0);
  let groundSamples=0,skippedFlat=0;
  const note=(o,rule,title,detail,severity)=>{
    flagged.add(o.id);
    const source=typeof o.source==='string'&&/^[a-zA-Z0-9_. /-]+$/.test(o.source)&&
      !o.source.startsWith('/')&&!o.source.includes('..')&&Number.isInteger(o.line)&&o.line>0
      ? {source:o.source,line:o.line}:{};
    env.issue('world.'+rule+'.'+o.id,title,o.id+'. '+detail,severity,source);
  };
  for (const o of objects) {
    if (typeof o.id!=='string'||!o.id||ids.has(o.id)||!point(o.center)||!point(o.size)||o.size.some(v=>v<0))
      throw Error('Expected a unique object ID, center and nonnegative 3D size.');
    ids.add(o.id);
    const [x,y,z]=o.center,[w,h,d]=o.size;
    // XY snapshots use a common unit slab. Pair intersection then equals overlap area.
    const center=flat?[x,0,-y]:o.center,size=flat?[w,1,h]:o.size;
    if (size.includes(0)) { skippedFlat++; continue; }
    const cell=[Math.floor(x/sectionSize),Math.floor(center[2]/sectionSize)];
    const key=cell.join(',');
    const region=sections.get(key)??{cell,objects:0,triangles:0};
    sections.set(key,region);
    region.objects++;
    if (Number.isFinite(o.triangles)) region.triangles+=o.triangles;
    if (!flat&&Number.isFinite(o.groundY)) {
      groundSamples++;
      const gap=y-h/2-o.groundY;
      if (Math.abs(gap)>clearance) note(o,gap>0?'gap':gap < -h?'buried':'terrain',
        gap>0?'Above terrain':gap < -h?'Below terrain':'Intersects terrain',
        'Bounds base differs from sampled ground by '+gap.toFixed(3)+' m. Check foundations or intentional offsets.');
    }
    if (point(o.expectedSize)&&o.size.some((s,i)=>Math.abs(s-o.expectedSize[i])>.1*o.expectedSize[i]))
      note(o,'scale','Scale differs from reference','Review unit conversion and intended proportions.');
    if (o.materialMissing) note(o,'material','Missing material','Inspect material slots and dependencies.','error');
    if (o.uvStretch>2) note(o,'uv','Uneven texture scale','Reported UV stretch '+o.uvStretch+'×. Check seams and mapping.');
    if (o.texelsPerMeter<(budgets.texelsPerMeter??128))
      note(o,'texture','Low texture density','Review texture resolution and UV allocation.');
    if (o.triangles>(budgets.objectTriangles??100000)) {
      note(o,'cost','High triangle count',o.triangles+' triangles. Check screen coverage.','info');
      if (o.lodCount===1&&o.visibleDistance>10*Math.max(w,h,d))
        note(o,'lod','Consider distance LOD','Single resolution at '+o.visibleDistance+' m. Check distant silhouette before decimating.');
    }
    boxes.push({id:o.id,min:center.map((v,i)=>v-size[i]/2),max:center.map((v,i)=>v+size[i]/2),
      solid:o.solid!==false,volume:flat?w*h:w*h*d});
  }
  boxes.sort((a,b)=>a.min[0]-b.min[0]);
  let comparisons=0,overlaps=0;
  outer: for (let i=0;i<boxes.length;i++) {
    const a=boxes[i];
    if (!a.solid) continue;
    for (let j=i+1;j<boxes.length && boxes[j].min[0]<a.max[0];j++) {
      const b=boxes[j];
      if (++comparisons>2e6) {
        env.limitations.push('Dense overlap scan incomplete after two million candidate pairs. Inspect smaller regions.'); break outer;
      }
      if (!b.solid) continue;
      const volume=a.max.reduce((v,n,k)=>v*Math.max(0,Math.min(n,b.max[k])-Math.max(a.min[k],b.min[k])),1);
      if (volume<.1*Math.min(a.volume,b.volume)) continue;
      flagged.add(a.id); flagged.add(b.id);
      if (++overlaps<=500) {
        const [u,v]=[a.id,b.id].sort();
        const units=flat?'square':'cubic';
        env.issue('world.overlap.'+u+'.'+v,'Overlapping bounds',u+' and '+v+' share '+volume.toFixed(3)+' '+units+' metres of bounds. Verify contact.');
      }
    }
  }
  if (overlaps>500) env.limitations.push('Only the first 500 overlap pairs are listed.');
  if (boxes.length) {
    // A decorative sky volume can be hundreds of times larger than the playable scene.
    const solids=boxes.filter(box=>box.solid);
    const visible=solids.length?solids:boxes;
    const limits=axis=>visible.reduce(([a,b],o)=>[Math.min(a,o.min[axis]),Math.max(b,o.max[axis])],[Infinity,-Infinity]);
    const [l,r]=limits(0),[t,b]=limits(2);
    const scale=Math.min(900/(r-l),540/(b-t));
    if (visible.length!==boxes.length) env.limitations.push('Placement map focuses on solid bounds. Decorative objects still contribute to section totals.');
    const rects=visible.map(o=>'<rect x="'+(10+(o.min[0]-l)*scale)+'" y="'+(10+(o.min[2]-t)*scale)+
      '" width="'+Math.max(1,(o.max[0]-o.min[0])*scale)+'" height="'+Math.max(1,(o.max[2]-o.min[2])*scale)+
      '" fill="'+(flagged.has(o.id)?'#ff6b67':'#60d8b3')+'"><title>'+o.id.replace(/[<>&\x00-\x1f]/g,'_')+'</title></rect>');
    env.write('Placement review','placements.svg','<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 920 560">'+
      '<rect width="920" height="560" fill="#122539"/><g stroke="#0b1928" stroke-width=".5" fill-opacity=".72">'+rects.join('')+'</g></svg>');
    env.limitations.push('Placement colors flag review candidates. Axis-aligned bounds may overlap even when triangles do not touch.');
    if (flat) env.limitations.push('All objects have zero depth. XY overlap checks use projected area and ignore layers.');
    else if (!groundSamples) env.limitations.push('No object ground samples. Terrain clearance is unverified.');
  }
  env.summary.objects=boxes.length;
  if (skippedFlat) env.limitations.push(skippedFlat+' objects have zero area or mixed flat and volumetric bounds and were omitted.');
  return {plane:flat?'XY':'XZ',skippedFlat,sections:[...sections.values()],flagged:flagged.size,groundSamples,overlaps};
}

export function worldReport(world,env,budgets={}) {
  const result=env.measurements.world={};
  if (world.navigation) result.navigation=navigation(world.navigation,env);
  if (world.objects) Object.assign(result,inspectSections(world,env,budgets));
}
