function image({width,height,channels,rows}){
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>8192||height>8192||
    width*height>8388608||![3,4].includes(channels)||!(rows instanceof Uint8Array)||rows.length!==height*(1+width*channels))
    throw Error('Invalid appearance frame');
  return {width,height,channels,rows,stride:1+width*channels};
}

// A consistent border can explain the empty corners around a sprite.
// Reject varied borders so textured scenery does not erase the target.
function backdrop({width,height,channels,rows,stride},{x,y,w,h}){
  const taps=[];
  function sample(a,b){
    if(a<0||b<0||a>=width||b>=height)return;
    const p=Math.floor(b)*stride+Math.floor(a)*channels+1;
    if(channels===3||rows[p+3]>=128)taps.push(p);
  }
  for(let i=0;i<8;i++){
    const d=(i+.5)/8-.5;
    sample(x+w*d,y-h/2-1);sample(x+w*d,y+h/2);
    sample(x-w/2-1,y+h*d);sample(x+w/2,y+h*d);
  }
  if(taps.length<12)return;
  const median=k=>taps.map(p=>rows[p+k]).sort((a,b)=>a-b)[taps.length>>1];
  const r=median(0),g=median(1),b=median(2);
  const similar=p=>Math.abs(rows[p]-r)<=16&&Math.abs(rows[p+1]-g)<=16&&Math.abs(rows[p+2]-b)<=16;
  if(taps.filter(similar).length>=taps.length*.8)return similar;
}

function signature(data,box,mask=true){
  const {width,height,channels,rows,stride}=data,{x,y,w,h}=box;
  if(![x,y,w,h].every(Number.isFinite)||w<4||h<4||x<w/2||y<h/2||x+w/2>width||y+h/2>height)
    throw Error('Use a visible in-frame example at least 4 by 4 pixels');
  const outside=mask&&backdrop(data,box);
  const nx=Math.min(32,Math.ceil(w)),ny=Math.min(32,Math.ceil(h));
  let r=0,g=0,b=0,n=0,dx=0,dy=0;
  const light=new Float64Array(16),weight=new Uint16Array(16),absent=new Uint16Array(16);
  const red=new Float64Array(4),blue=new Float64Array(4),area=new Uint16Array(4);
  const previous=new Float64Array(nx);
  let left=0;
  for(let j=0;j<ny;j++){
    const row=Math.floor(y-h/2+(j+.5)*h/ny)*stride+1;
    for(let i=0;i<nx;i++){
      const p=row+Math.floor(x-w/2+(i+.5)*w/nx)*channels;
      const a=Math.floor((i+.5)*4/nx),b4=Math.floor((j+.5)*4/ny);
      const cell=a+4*b4,quad=(a>>1)+2*(b4>>1);
      const visible=(channels===3||rows[p+3]>=128)&&(!outside||!outside(p));
      const l=visible?(rows[p]+2*rows[p+1]+rows[p+2])/4:0;
      if(i)dx+=Math.abs(l-left);
      if(j)dy+=Math.abs(l-previous[i]);
      previous[i]=left=l;
      light[cell]+=l;weight[cell]++;
      if(!visible){absent[cell]++;continue}
      red[quad]+=rows[p]-rows[p+1];blue[quad]+=rows[p+2]-rows[p+1];area[quad]++;
      r+=rows[p];g+=rows[p+1];b+=rows[p+2];n++;
    }
  }
  if(!n)return outside?signature(data,box,false):null;
  const l=(r+2*g+b)/(4*n);
  // Give empty cells a fixed contrast so a black silhouette differs from a solid rectangle.
  const layout=Array.from(light,(sum,i)=>Math.round(((sum+absent[i]*(l-128))/weight[i]-l)/2));
  const chroma=(sum,global)=>Array.from(sum,(s,i)=>area[i]?Math.round((s/area[i]-global)/4):0);
  // Store coarse relative contrast, color layout and texture strength. Never store a crop.
  return [Math.round(64*Math.log2(w/h)),Math.round(r/n),Math.round(g/n),Math.round(b/n),
    Math.round(dx/(nx*ny)),Math.round(dy/(nx*ny)),
    ...layout,
    ...chroma(red,(r-g)/n),...chroma(blue,(b-g)/n),Math.round(w),Math.round(h)];
}

export function learnAppearance(frame,box,{optional=false}={}){
  const vector=signature(image(frame),box);
  if(!vector&&!optional)throw Error('Empty appearance example');
  return vector;
}

// Aspect, RGB means, two texture strengths, 24 local contrasts, source dimensions.
export function validAppearance(v){
  if(!Array.isArray(v)||v.length!==32)return false;
  for(let i=0;i<v.length;i++)if(!Number.isInteger(v[i]))return false;
  return Math.abs(v[0])<=704&&v.slice(1,6).every(n=>n>=0&&n<=255)&&
    v.slice(6,30).every(n=>Math.abs(n)<=128)&&v.slice(30).every(n=>n>=4&&n<=8192);
}

function distance(a,b){
  let layout=0;
  for(let i=6;i<30;i++)layout+=(a[i]-b[i])**2;
  const texture=Math.abs(a[4]-b[4])+Math.abs(a[5]-b[5]);
  return Math.abs(a[0]-b[0])/160+Math.hypot(a[1]-b[1],a[2]-b[2],a[3]-b[3])/220+
    Math.sqrt(layout/24)/66+texture/250;
}

// Smooth regions locate individual faces. Connected contrast boundaries on the
// grid vertices can recover a complete object even when it has many colors.
function proposals({width,height,channels,rows,stride}){
  const step=Math.ceil(Math.sqrt(width*height/1200000));
  const w=Math.ceil(width/step),h=Math.ceil(height/step),size=(w+1)*(h+1);
  const q=new Uint32Array(size),offset=new Uint32Array(w*h),edges=new Uint8Array(size);
  function contrast(p,j){
    if(!p||!j)return p!==j;
    return Math.abs(rows[p]-rows[j])>24||Math.abs(rows[p+1]-rows[j+1])>24||Math.abs(rows[p+2]-rows[j+2])>24;
  }
  for(let y=0,k=0;y<h;y++)for(let x=0;x<w;x++,k++){
    const p=y*step*stride+1+x*step*channels;
    if(channels===3||rows[p+3]>=128)offset[k]=p;
    const corner=k+y;
    if(x&&contrast(offset[k],offset[k-1]))edges[corner]=edges[corner+w+1]=1;
    if(y&&contrast(offset[k],offset[k-w]))edges[corner]=edges[corner+1]=1;
  }
  const boxes=[];
  const byArea=(a,b)=>b.w*b.h-a.w*a.h;
  function regions(contour){
    const cols=contour?w+1:w,heightInCells=contour?h+1:h;
    const source=contour?edges:offset;
    const seen=new Uint8Array(source.length);
    let count;
    function visit(i,p){
      if(seen[i]||!source[i]||(!contour&&contrast(source[i],p)))return;
      seen[i]=1;q[count++]=i;
    }
    for(let start=0;start<source.length;start++){
      if(seen[start]||!source[start])continue;
      seen[start]=1;q[0]=start;count=1;
      let l=w,t=h,r=0,b=0;
      for(let i=0;i<count;i++){
        const k=q[i],p=source[k],x=k%cols,y=(k-x)/cols;
        l=Math.min(l,x);t=Math.min(t,y);r=Math.max(r,x);b=Math.max(b,y);
        if(x)visit(k-1,p);
        if(x+1<cols)visit(k+1,p);
        if(y)visit(k-cols,p);
        if(y+1<heightInCells)visit(k+cols,p);
      }
      const pad=contour?0:1;
      l*=step;t*=step;r=Math.min(width,(r+pad)*step);b=Math.min(height,(b+pad)*step);
      if(count<8||r-l<4||b-t<4||(r-l)*(b-t)>width*height*.8)continue;
      boxes.push({x:(l+r)/2,y:(t+b)/2,w:r-l,h:b-t,partial:!l||!t||r===width||b===height});
      if(boxes.length===512)boxes.sort(byArea).length=256;
    }
  }
  regions(true);regions(false);
  return boxes.sort(byArea).slice(0,256);
}

function classify(box,v,examples){
  let best=Infinity,second=Infinity,label;
  // Compare competing labels. Similar views of the same class are not competing votes.
  for(const e of examples){
    const d=distance(e.vector,v);
    if(d<best){
      if(e.label!==label)second=best;
      best=d;label=e.label;
    }else if(e.label!==label)second=Math.min(second,d);
  }
  // Score expresses visual similarity to one example, without probabilistic calibration.
  return best<.25&&second-best>=.045?
    {...box,label,score:Math.round((1-best)*1000)/1000,source:'example'}:
    {...box,label:'unknown',score:0,source:'unknown'};
}

function duplicate(a,b){
  const w=Math.min(a.w,b.w,(a.w+b.w)/2-Math.abs(a.x-b.x));
  const h=Math.min(a.h,b.h,(a.h+b.h)/2-Math.abs(a.y-b.y));
  if(w<=0||h<=0)return false;
  const area=w*h;
  return area/(a.w*a.h+b.w*b.h-area)>.5||area>.9*b.w*b.h&&a.w*a.h<=5*b.w*b.h;
}

// Dense detail can join all edges. For distinctive examples with no match,
// search a bounded pyramid of windows and refine the strongest with the full descriptor.
function search(data,examples,out){
  const needed=examples.filter(({label,vector:v})=>!out.some(o=>o.label===label)&&
    Math.max(...v.slice(6,22))-Math.min(...v.slice(6,22))>=14);
  const {width,height,rows,stride,channels}=data;
  if(!needed.length)return;
  // The descriptor uses cell means. A summed-area table keeps the search
  // comparable even when a single bright or dark texel dominates the center.
  const pitch=width+1,sums=new Uint32Array(pitch*(height+1));
  for(let y=0;y<height;y++){
    let total=0;
    for(let x=0,p=y*stride+1,k=(y+1)*pitch+1;x<width;x++,p+=channels,k++){
      if(channels===3||rows[p+3]>=128)total+=(rows[p]+2*rows[p+1]+rows[p+2])>>>2;
      sums[k]=sums[k-pitch]+total;
    }
  }
  for(const {label,vector:v} of needed){
    const mean=(v[1]+2*v[2]+v[3])/4;
    const light=v.slice(6,22).map(l=>mean+l*2);
    const samples=[];
    const budget=120000/needed.length;
    for(const scale of [1,.75,1.5,2,.5]){
      const w=Math.round(v[30]*scale),h=Math.round(v[31]*scale);
      if(w<4||h<4||w>width||h>height)continue;
      const step=Math.max(1,Math.floor(Math.min(w,h)/7),Math.ceil(Math.sqrt(5*width*height/budget)));
      const cells=light.map((_,i)=>{
        const x=i%4,y=i>>2,l=Math.floor(x*w/4),r=Math.floor((x+1)*w/4);
        const t=Math.floor(y*h/4),b=Math.floor((y+1)*h/4);
        return {a:t*pitch+l,b:t*pitch+r,c:b*pitch+l,d:b*pitch+r,area:(r-l)*(b-t)};
      });
      let best=16*25;
      for(let y=0;y+h<=height;y+=step)for(let x=0;x+w<=width;x+=step){
        let cost=0;
        for(let i=0,p=y*pitch+x;i<16&&cost<best;i++){
          const q=cells[i];
          const region=sums[p+q.d]-sums[p+q.c]-sums[p+q.b]+sums[p+q.a];
          cost+=Math.abs(region/q.area-light[i]);
        }
        if(cost<best){
          samples.push({x,y,w,h,step,cost});
          samples.sort((a,b)=>a.cost-b.cost);
          if(samples.length>4)samples.pop();
          if(samples.length===4)best=samples[3].cost;
        }
      }
    }
    for(const candidate of samples.slice(0,Math.ceil(4/needed.length))){
      const {w,h,step}=candidate;
      let x=candidate.x,y=candidate.y,min=Infinity,found;
      for(let k=Math.ceil(Math.min(step,w,h)/2);k>0;k=Math.floor(k/2)){
        let nx=x,ny=y;
        for(const l of [x,x-k,x+k])for(const t of [y,y-k,y+k]){
          if(l<0||t<0||l+w>width||t+h>height)continue;
          const box={x:l+w/2,y:t+h/2,w,h,partial:!l||!t||l+w===width||t+h===height};
          const vector=signature(data,box);
          if(!vector)continue;
          const d=distance(v,vector);
          if(d<min){min=d;found={box,vector};nx=l;ny=t}
        }
        x=nx;y=ny;
      }
      if(min<.14){
        const matched=classify(found.box,found.vector,examples);
        if(matched.label===label)out.push(matched);
      }
    }
  }
}

export function recognize(frame,examples=[]){
  if(!Array.isArray(examples)||examples.length>128)throw Error('Use up to 128 appearance examples');
  for(const e of examples){
    if(!e||typeof e.label!=='string'||!e.label.trim()||e.label.length>64||/[\x00-\x1f]/.test(e.label)||
       ['unknown','patch'].includes(e.label)||!validAppearance(e.vector))throw Error('Invalid appearance example');
  }
  const data=image(frame),out=[],selected=[];
  for(const box of proposals(data)){
    const v=signature(data,box);
    if(v)out.push(classify(box,v,examples));
  }
  search(data,examples,out);
  for(const box of out.sort((a,b)=>b.score-a.score)){
    if(!selected.some(a=>duplicate(a,box)))selected.push(box);
    if(selected.length===48)break;
  }
  return selected;
}
