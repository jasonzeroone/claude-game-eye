import * as T from './three.module.js';
import {targets} from './markers.mjs';

const canvas=document.querySelector('canvas');
const renderer=new T.WebGLRenderer({canvas,antialias:true});
renderer.shadowMap.enabled=true;
renderer.shadowMap.type=T.PCFShadowMap;
renderer.shadowMap.autoUpdate=false;
renderer.shadowMap.needsUpdate=true;
const world=new T.Scene();
const camera=new T.PerspectiveCamera(2*Math.atan(canvas.height/1280)*180/Math.PI,canvas.width/canvas.height,.25,60);
camera.position.set(0,1.8,0);
world.fog=new T.Fog('#628096',12,47);
const sun=new T.DirectionalLight('#ffecbf',2.55);
sun.position.set(-8,12,-4);
sun.target.position.set(2,0,-10);
sun.castShadow=true;
sun.shadow.mapSize.set(1024,1024);
Object.assign(sun.shadow.camera,{left:-14,right:14,top:14,bottom:-14,near:.1,far:43});
sun.shadow.camera.updateProjectionMatrix();
sun.shadow.normalBias=.016;
const rim=new T.DirectionalLight('#93c8ff',1.3);
rim.position.set(5,4,-6);
world.add(sun,sun.target,rim,new T.HemisphereLight('#d0eaff','#7477ac',1.45));

function texture(w,h,paint){
  const map=document.createElement('canvas');
  map.width=w;map.height=h;
  paint(map.getContext('2d'));
  const tex=new T.CanvasTexture(map);
  tex.colorSpace=T.SRGBColorSpace;
  return tex;
}
world.background=texture(960,540,g=>{
  const sky=g.createLinearGradient(0,0,0,285);
  sky.addColorStop(0,'#193258');sky.addColorStop(.58,'#5599ae');sky.addColorStop(.89,'#f5cab4');sky.addColorStop(1,'#f0adb4');
  g.fillStyle=sky;g.fillRect(0,0,960,540);
  g.fillStyle='#ebfff7';
  for(let i=0;i<125;i++)g.fillRect(i*151%960,(i*i*119+17)%156,1,1);
  const glow=g.createRadialGradient(322,144,48,322,144,165);
  glow.addColorStop(0,'#fff3bc');glow.addColorStop(.1,'#ffdfa279');glow.addColorStop(1,'#ffcc9600');
  g.fillStyle=glow;g.fillRect(0,0,960,320);
  g.beginPath();g.arc(322,144,49,0,2*Math.PI);g.fillStyle='#ffefd3';g.fill();
  for(let i=0;i<22;i++){
    g.fillStyle=i%2?'#e8fdfa50':'#fff6dd50';
    g.fillRect((i*149)%960,117+(i*i*11)%101,30+((i*79)%245),1+i%3);
  }
});
const deck=texture(512,512,g=>{
  g.fillStyle='#172b42';g.fillRect(0,0,512,512);
  for(let i=0;i<4;i++){
    const x=(i%2)*256,y=(i>>1)*256;
    g.fillStyle='#708698';g.fillRect(x+2,y+2,252,252);
    g.fillStyle=i%3?'#51677d':'#526980';g.fillRect(x+3,y+3,251,251);
    g.strokeStyle='#3c5368';g.strokeRect(x+10,y+10,236,236);
    for(const a of [16,240])for(const b of [16,240]){
      g.fillStyle='#30455b';g.fillRect(x+a-2,y+b-2,5,5);
    }
    g.fillStyle='#b9c9c7';g.fillRect(x+119,y+127,18,2);g.fillRect(x+127,y+119,2,18);
    for(let j=0;j<6;j++)g.fillRect(x+21+j*7,y+234,3,6);
  }
});
deck.wrapS=deck.wrapT=T.RepeatWrapping;
deck.repeat.set(8,5);deck.anisotropy=4;
const ground=new T.Mesh(new T.PlaneGeometry(32,20),new T.MeshStandardMaterial({map:deck,roughness:.85}));
ground.position.set(2,0,-11);ground.rotation.x=-Math.PI/2;ground.receiveShadow=true;world.add(ground);

const solid=new T.BoxGeometry();
const mats=new Map();
const navy='#17273e',steel='#536b88',ivory='#d6dddb',trim='#df8e50',strip='!#e7ffe7';
function box(x,y,z,w,h,d,color,parent=world){
  const flat=color.startsWith('!');
  if(!mats.has(color))mats.set(color,flat?
    new T.MeshBasicMaterial({color:color.slice(1),fog:false}):
    new T.MeshStandardMaterial({color,roughness:.79}));
  const mesh=new T.Mesh(solid,mats.get(color));
  mesh.position.set(x,y,z);mesh.scale.set(w,h,d);
  mesh.receiveShadow=!flat;
  mesh.castShadow=!flat&&parent===world;
  parent.add(mesh);
  return mesh;
}
function marker(label,x,y,z,w,h,parent){
  const {color}=targets.find(t=>t.label===label);
  box(x,y,z-.006,w,h,.012,'!'+color,parent);
}

// Distant maintenance towers and gantries silhouette the flight deck.
for(let i=0;i<49;i++){
  const x=(i-24)*1.5,z=-28-(i*17%11),h=3+((i*i+5*i+11)%17)*.35;
  box(x,h*.5-1.8,z,1.14,h,2,navy);
  box(x,h-1.65,z,.75,.3,1.2,steel);
  if(i%3===1)box(x,h-1.2,z,.05,1.2,.05,navy);
}
for(const x of [-7.5,11.5]){
  box(x,2.5,-13,1,5,1,steel);
  box(x,2.4,-12.45,.62,4.7,.19,navy);
  for(let i=0;i<6;i++)box(x,.6+i*.63,-12.335,.39,.12,.04,strip);
  box(x,5.15,-13,1.45,.32,1.35,ivory);
  box(x,5.7,-13,.09,1.1,.09,navy);
}
for(let i=0;i<=16;i++){
  const x=-14+i*2;
  box(x,.48,-19.4,.11,.96,.25,navy);
  if(i%2===0)box(x,.98,-19.4,.17,.06,.28,strip);
}
for(const y of [.18,.67,.88])box(2,y,-19.4,32,.055,.12,steel);
for(const x of [-3.8,7.8]){
  box(x,.006,-10,.28,.012,19,navy);
  for(let j=0;j<16;j++)box(x,.015,-1-j*1.2,.08,.014,.8,strip);
}
for(const z of [-4,-12]){
  for(const x of [-1.4,4.75]){
    box(x,.006,z,1.25,.012,.09,trim);
    for(let i=0;i<5;i++)box(x-.49+i*.24,.007,z+.21,.08,.014,.21,ivory).rotation.y=-.34;
  }
}

// Opaque, depth-tested colored faces remain measurable under changing lighting.
box(2,1.61,-5.2,1.05,3.22,.36,navy);
box(2,.18,-5.2,1.26,.36,.52,steel);
box(2,3.14,-5.2,1.15,.25,.5,ivory);
box(2,3.12,-4.94,.74,.05,.03,strip);
marker('pillar',2,1.69,-5,.98,2.42);
for(const x of [1.47,2.53])box(x,1.69,-5.02,.05,2.61,.08,steel);
for(const y of [.62,2.76])box(2,y,-4.99,.67,.024,.012,navy);
for(let i=0;i<3;i++)box(2,1.48+i*.2,-4.987,.29,.045,.012,navy).rotation.z=.65;

box(2,.64,-10.44,1.04,1.18,.8,navy);
marker('cache',2,.68,-10,.75,.82);
for(const x of [1.56,2.44])box(x,.65,-10.01,.09,1.18,.11,steel);
for(const y of [.18,1.18])box(2,y,-10.04,1.13,.12,.18,ivory);
box(2,.77,-9.976,.23,.22,.04,navy);
box(2,.77,-9.95,.06,.09,.025,strip);

box(9.8,1.17,-17.35,.42,2.34,.6,navy);
box(9.8,3.02,-17.35,1.31,1.67,.6,steel);
marker('beacon',9.8,3.02,-17,1.04,1.38);
for(const y of [2.17,3.87])box(9.8,y,-17.3,1.5,.14,.8,ivory);
box(9.8,3.02,-16.968,.42,.42,.05,strip).rotation.z=Math.PI/4;

const drone=new T.Group();
world.add(drone);
box(0,0,-.26,1.26,.62,.44,navy,drone);
marker('drone',0,0,0,1,.44,drone);
for(const sign of [-1,1]){
  box(sign*.84,.06,-.24,.62,.19,.29,ivory,drone).rotation.z=sign*.36;
  box(sign*1.17,.13,-.23,.26,.51,.38,navy,drone);
  box(sign*1.17,-.16,-.23,.24,.07,.36,strip,drone);
}
box(0,0,.02,.23,.15,.03,strip,drone);
const gl=renderer.getContext();
let tick=-60;
function render(){
  const t=tick/60;
  drone.position.set(-2.4+2.2*Math.sin(Math.PI*t/2),3.8+.09*Math.sin(Math.PI*t),-11.5);
  renderer.render(world,camera);
  if(gl.isContextLost()||gl.getError()!==gl.NO_ERROR)throw Error('Sight range failed to render');
}
function warmup(){
  tick++;
  render();
  if(tick<0)requestAnimationFrame(warmup);
  else window.rangeReady=true;
}
window.rangeCamera=()=>({x:camera.position.x,fx:camera.projectionMatrix.elements[0]*canvas.width/2,t:tick/60});
window.rangeMove=dx=>{
  camera.position.x+=dx;
  tick+=15;
  render();
};
requestAnimationFrame(warmup);
