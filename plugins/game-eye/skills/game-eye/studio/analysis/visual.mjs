import { deflateSync } from 'node:zlib';
import { chunk,decode } from '../../qa/images.mjs';

const round=n=>+n.toFixed(4);
function measure({width,height,channels,rows},rect=[0,0,1,1]) {
  const [u,v,w,h]=rect;
  const x0=Math.floor(width*u),x1=Math.ceil(width*(u+w));
  const y0=Math.floor(height*v),y1=Math.ceil(height*(v+h));
  const hist=new Uint32Array(512);
  const last=new Float32Array(width);
  let total=0,magenta=0,brightness=0,saturation=0,clipped=0,edges=0,nEdges=0,grid=0,nGrid=0;
  for (let y=y0;y<y1;y++) {
    let left=0;
    let i=y*(1+width*channels)+1+x0*channels;
    for (let x=x0;x<x1;x++,i+=channels) {
      const r=rows[i],g=rows[i+1],b=rows[i+2];
      if (channels===4&&rows[i+3]!==255) { last[x]=NaN; left=NaN; continue; }
      total++;
      hist[((r>>5)<<6)+((g>>5)<<3)+(b>>5)]++;
      const l=.2126*r+.7152*g+.0722*b;
      brightness+=l;
      saturation+=Math.max(r,g,b)-Math.min(r,g,b);
      if (r>=245&&b>=245&&g<=10) magenta++;
      if (l<5||l>250) clipped++;
      if (y>y0&&Number.isFinite(last[x])) {
        if (y%8===0) { grid+=Math.abs(l-last[x]); nGrid++; }
        else { edges+=Math.abs(l-last[x]); nEdges++; }
      }
      if (x>x0&&Number.isFinite(left)) {
        if (x%8===0) { grid+=Math.abs(l-left); nGrid++; }
        else { edges+=Math.abs(l-left); nEdges++; }
      }
      last[x]=l; left=l;
    }
  }
  if (!total) throw Error('Visual analysis requires opaque pixels.');
  const palette=[...hist].map((n,k)=>({k,n})).filter(o=>o.n).sort((a,b)=>b.n-a.n).slice(0,8)
    .map(({k,n})=>({rgb:[k>>6,(k>>3)&7,k&7].map(c=>c*32+16),percent:round(100*n/total)}));
  return { hist,total,metrics:{width:x1-x0,height:y1-y0,opaquePixels:total,brightness:round(brightness/total),
    chroma:round(saturation/total),extremePercent:round(100*clipped/total),
    magentaPercent:round(100*magenta/total),edgeContrast:round(edges/(nEdges||1)),
    blockRatio:nGrid&&edges>0?round((grid/nGrid)/(edges/nEdges)):null,palette} };
}

function preview(image,kind) {
  const {width,height,channels,rows}=image;
  const pixels=Buffer.alloc(rows.length);
  // Channel mixing is an illustrative screen for easily confused colors.
  for (let y=0,i=0;y<height;y++) {
    i++;
    for (let x=0;x<width;x++,i+=channels) {
      const r=rows[i],g=rows[i+1],b=rows[i+2];
      const mixed=kind==='protan'?.18*r+.82*g:kind==='deutan'?.42*r+.58*g:.72*g+.28*b;
      pixels[i]=kind==='tritan'?r:mixed;
      pixels[i+1]=mixed;
      pixels[i+2]=kind==='tritan'?mixed:b;
      if (channels===4) pixels[i+3]=rows[i+3];
    }
  }
  const header=Buffer.alloc(13);
  header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8;header[9]=channels===4?6:2;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),
    chunk('IDAT',deflateSync(pixels,{level:2})),chunk('IEND',Buffer.alloc(0))]);
}

function styleReferences(visual,env) {
  const list=[...(visual.references??[])];
  if (visual.reference) list.unshift({image:visual.reference,name:'Reference'});
  if (visual.library) {
    const library=JSON.parse(env.read(visual.library).toString('utf8').replace(/^\uFEFF/,''));
    if (!Array.isArray(library.references)) throw Error('Expected a reference library with a references array.');
    const matched=library.references.filter(r=>!visual.group||r.group===visual.group);
    if (!matched.length) throw Error('No images in that reference group.');
    if (matched.length>16) throw Error('Choose a smaller reference group.');
    list.push(...matched);
  }
  if (list.length>16) throw Error('Use up to 16 reference PNGs.');
  return list;
}

function regionsFor(image,regions=[]) {
  if (!Array.isArray(regions)||regions.length>24) throw Error('Use up to 24 image regions.');
  let area=0;
  for (const {name,rect} of regions) {
    if (!name||!Array.isArray(rect)||rect.length!==4||!rect.every(Number.isFinite))
      throw Error('Expected a named region with normalized [x,y,width,height].');
    const [x,y,w,h]=rect;
    area+=w*h;
    if (x<0||y<0||w<=0||h<=0||x+w>1||y+h>1||area>2)
      throw Error('Keep regions within the image and total area at most twice the frame.');
  }
  return regions.map(({name,rect})=>({name,rect,...measure(image,rect)}));
}

function compareSettings(expected={},actual={}) {
  return Object.fromEntries(Object.entries(expected).map(([key,value])=>{
    if (!['number','string','boolean'].includes(typeof value)) throw Error('Use scalar reference settings.');
    return [key,!Object.hasOwn(actual,key)?'unmeasured':actual[key]===value?'same':'different'];
  }));
}

const paletteDistance=(a,b)=>round(a.hist.reduce((sum,n,j)=>sum+Math.abs(n/a.total-b.hist[j]/b.total),0)/2);

export function visualReport(visual,env) {
  const image=decode(env.read(visual.image));
  const {metrics,hist,total}=measure(image);
  env.measurements.visual=metrics;
  metrics.references=[];
  const references=styleReferences(visual,env);
  const regions=regionsFor(image,visual.regions);
  metrics.regions=regions.map(({name,rect,metrics})=>({name,rect,...metrics}));
  for (const [i,ref] of references.entries()) {
    const reference=decode(env.read(ref.image));
    const target=measure(reference);
    const distance=paletteDistance({hist,total},target);
    const brightness=metrics.brightness-target.metrics.brightness;
    const contrast=target.metrics.edgeContrast>0?round(metrics.edgeContrast/target.metrics.edgeContrast):null;
    const name=ref.name??'Reference '+(i+1);
    const settings=compareSettings(ref.settings,visual.settings);
    const changed=Object.keys(settings).filter(key=>settings[key]==='different');
    if (changed.length) env.issue('visual.settings.'+i,'Graphics settings differ from '+name,
      'Confirm that these settings should match before comparing image quality. '+changed.join(', ')+'.','info');
    const local=regions.map((region,j)=>{
      const match=measure(reference,region.rect);
      const difference=paletteDistance(region,match);
      const edgeRatio=match.metrics.edgeContrast>0?round(region.metrics.edgeContrast/match.metrics.edgeContrast):null;
      if (difference>.55||edgeRatio!==null&&edgeRatio<.55)
        env.issue('visual.region.'+i+'.'+j,region.name+' differs from '+name,
          'Check framing, color grading and texture detail within the selected bounds. Palette distance '+difference+'.','info');
      return {name:region.name,paletteDistance:difference,edgeRatio,reference:match.metrics};
    });
    metrics.references.push({name,paletteDistance:distance,brightnessDelta:round(brightness),
      edgeRatio:contrast,settings,regions:local,reference:target.metrics});
    if (distance>.55) env.issue('visual.palette.'+i,'Palette differs from '+name,
      'Review materials and color grading. Histogram distance '+round(distance)+' on a 0 to 1 scale.','info');
    if (Math.abs(brightness)>35) env.issue('visual.lighting.'+i,'Lighting differs from '+name,
      'Mean luma changed by '+round(brightness)+' on a 255-point scale. Compare matched exposure and framing.','info');
    if (contrast!==null&&contrast<.55) env.issue('visual.detail.'+i,'Less edge detail than '+name,
      'Review resolution, texture mips and blur. Edge contrast ratio '+contrast+'.','info');
  }
  if (metrics.blockRatio>2.5) env.issue('visual.blocks','Possible pixelation',
    'Eight-pixel grid contrast is high. Check compression, scaling and intended pixel style.');
  if (metrics.magentaPercent>1) env.issue('visual.magenta','Review bright magenta regions',
    'Possible missing shaders or intentional colors. Check material bindings against the capture.');
  if (metrics.extremePercent>40) env.issue('visual.exposure','Large dark or bright regions',
    'Check exposure and deliberate background colors. Extreme luma covers '+metrics.extremePercent+'%.','info');
  env.summary.visualReferences=references.length;
  if (visual.previews!==false) for (const name of ['protan','deutan','tritan'])
    env.write(name+' color approximation',name+'.png',preview(image,name));
  env.limitations.push('Compare similar crops and resolutions. Opaque-pixel palette, contrast and brightness are visual proxies. Channel-mixing previews only approximate color confusion.');
}
