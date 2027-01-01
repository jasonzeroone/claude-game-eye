import {join} from 'node:path';
import {writeFileSync} from 'node:fs';
import {digest,redact} from '../context.mjs';
import {artifact,issue} from '../evidence.mjs';

const escape=s=>String(redact(s)).replace(/[\u0000-\u001f]/g,' ').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const text=(s,max=256)=>typeof s==='string'&&s.length>0&&s.length<=max;
const address=(asset,graph,id)=>JSON.stringify([asset,graph,id]);
function draw(flow){
  const layers=[];
  let top=38,space=80;
  for(const {asset,graph,nodes} of flow.graphs){
    if(!space)break;
    const shown=nodes.slice(0,space),positions=new Map();
    layers.push('<text x="15" y="'+top+'" fill="#9ac9ff">'+escape((asset+' / '+graph).slice(0,112))+'</text>');
    top+=24;
    for(const [i,n] of shown.entries()){
      const x=18+265*(i%4),y=top+102*Math.floor(i/4);
      positions.set(n.id,[x,y]);
      const color=n.hits?'#8ceccc':n.unreachable?'#ff9b88':n.entry?'#f1d27e':'#b2c9dd';
      layers.push('<g transform="translate('+x+' '+y+')"><rect width="223" height="60" fill="#192b43" stroke="'+color+'" rx="7"/>'+
        '<text x="9" y="17" fill="'+color+'">'+escape((n.kind+' · '+n.hits+' hits').slice(0,29))+'</text>'+
        '<text x="9" y="35" fill="#f5f6fc">'+escape((n.native||n.title||n.id).slice(-29))+'</text>'+
        '<text x="9" y="51" fill="#9cacc2">'+escape(n.id.slice(0,26))+'</text></g>');
      --space;
    }
    for(const n of shown){
      const [x,y]=positions.get(n.id);
      for(const id of n.next.slice(0,10)){
        if(!positions.has(id))continue;
        const [a,b]=positions.get(id);
        const path='M '+(x+223)+' '+(y+30)+' H '+(x+235)+' V '+(y+77)+' H '+(a-10)+' V '+(b+30)+' H '+(a-1);
        layers.push('<path d="'+path+'" fill="none" stroke="#80bfd6" marker-end="url(#arrow)"/>');
      }
    }
    top+=102*Math.ceil(shown.length/4);
  }
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1090 '+(top+40)+'"><defs><marker id="arrow" markerWidth="7" markerHeight="7" refX="6" refY="3" orient="auto"><path d="M0 0L6 3L0 6Z" fill="#80bfd6"/></marker></defs>'+
    '<rect width="100%" height="100%" fill="#0e1827"/><g font-family="monospace" font-size="12">'+layers.join('')+
    '<text x="15" y="'+(top+10)+'" fill="#d7dfef">Gold entry · mint observed · coral unreachable · preview up to 80 nodes / 10 links each · open flow JSON for all</text></g></svg>';
}

export function flowReport(c,r,ctx){
  const flow={dependencies:[],graphs:[],events:[]},lookup=new Map(),seen=new Set();
  let unreachable=0,edges=0;
  for(const bp of c.blueprints??[]){
    if(!text(bp.asset,1024))throw Error('Missing Blueprint path');
    for(const target of bp.dependencies??[]){
      if(!text(target,1024)||flow.dependencies.length>=50000)throw Error('Unsupported package dependency');
      flow.dependencies.push({asset:bp.asset,target});
    }
    if(bp.dependenciesAvailable===false)r.limitations.push('Package registry incomplete for '+bp.asset);
    for(const g of bp.flowGraphs??[]){
      if(!text(g.name)||!Array.isArray(g.nodes)||flow.graphs.length>=4096)throw Error('Invalid Blueprint graph');
      const graph=g.name,identity=address(bp.asset,graph,'');
      if(seen.has(identity))throw Error('Duplicate Blueprint graph');
      seen.add(identity);
      const nodes=new Map(),reachable=new Set();
      for(const n of g.nodes){
        if(!text(n.id,96)||nodes.has(n.id)||!text(n.kind)||n.native!=null&&!text(n.native,1024)||
            n.title!=null&&!text(n.title,512)||!Array.isArray(n.next)||lookup.size>=25000||
            (edges+=n.next.length)>100000||n.next.some(t=>!text(t,96)))throw Error('Invalid Blueprint flow node');
        const entry=n.entry===true,exec=n.exec===true;
        const row={id:n.id,title:n.title,kind:n.kind,native:n.native,next:n.next,entry,exec,hits:0};
        if(entry)reachable.add(n.id);
        nodes.set(n.id,row);
        lookup.set(address(bp.asset,graph,n.id),row);
      }
      const partial=!!g.truncated||[...nodes.values()].some(n=>n.next.some(id=>!nodes.has(id)));
      for(const id of reachable)for(const dest of nodes.get(id)?.next??[])reachable.add(dest);
      const executable=[...nodes.values()].some(n=>n.exec);
      const key=digest(identity).slice(0,14);
      if(partial||!reachable.size&&executable)
        r.findings.push(issue('unverified.graph.'+key,'Incomplete execution graph',bp.asset+' / '+graph+' · verify the entry points and missing edges.'));
      else for(const row of nodes.values()){
        if(row.exec&&!reachable.has(row.id)){
          row.unreachable=true; unreachable++;
          if(unreachable<=200)r.findings.push(issue('island.'+key+'.'+row.id,'Unreachable execution node',
            bp.asset+' / '+graph+' / '+row.id+' · inspect the missing path from a known entry.'));
        }
      }
      flow.graphs.push({asset:bp.asset,graph,nodes:[...nodes.values()]});
    }
  }
  for(const e of c.events??[]){
    if(flow.events.length>=4096)throw Error('Too many Blueprint events');
    const n=lookup.get(address(e.blueprint,e.graph,e.guid));
    if(n)n.hits++;
    flow.events.push({frame:e.frame,blueprint:e.blueprint,graph:e.graph,id:e.guid,fn:e.function,native:n?.native,exception:e.exception});
  }
  Object.assign(r.summary,{graphs:flow.graphs.length,nodes:lookup.size,dependencies:flow.dependencies.length,unreachable,
    nativeCalls:[...lookup.values()].filter(n=>n.native).length,observedCalls:flow.events.filter(e=>e.native).length});
  r.flow=flow;
  if(c.flowTruncated||c.eventsTruncated)r.findings.push(issue('unverified.flow','Truncated Blueprint capture','Collect a smaller level.'));
  if(!flow.events.length)r.limitations.push('No Blueprint signals observed. A static native call site cannot prove execution.');
  if(!flow.graphs.length)r.limitations.push('No loaded project Blueprint graphs were captured.');
  if(ctx.out&&flow.graphs.length){
    writeFileSync(join(ctx.out,'blueprint-flow.svg'),draw(flow),{flag:'wx'});
    r.artifacts.push({path:'blueprint-flow.svg',label:'Execution flow'},artifact(ctx,'blueprint-flow.json','Blueprint dependencies and events',flow));
  }
}
