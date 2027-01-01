import {floorMap,palette as P,surface,glow,clamp,entries,telemetry} from './surfaces.mjs';
import {debugOverlay} from './overlay.mjs';
import {rig} from './rig.mjs';

// Opaque world pieces use depth writes. Only contact shadows and the HUD use blending.
function library(T,scene){
  const assets=new Set(),batches=new Map();
  const keep=a=>{assets.add(a);return a};
  const geometry={
    box:keep(new T.BoxGeometry()),round:keep(new T.SphereGeometry(.5,10,7)),
    gem:keep(new T.OctahedronGeometry(1)),cylinder:keep(new T.CylinderGeometry(1,1,1,8)),
    ring:keep(new T.TorusGeometry(1,.032,6,48)),plane:keep(new T.PlaneGeometry())
  };
  const solid=(color,extra={})=>keep(new T.MeshStandardMaterial({color,roughness:.72,flatShading:true,...extra}));
  function neon(color){return keep(new T.MeshBasicMaterial({color}))}
  const dark=solid('#112335'),gold=solid('#ecb267',{metalness:.23}),steel=solid('#9dbfc6'),rim=solid('#e1f4ed');
  const colors=[solid('#3a5b68'),solid('#284652'),solid('#557486'),gold,neon(P.cyan)];
  const fades=colors.map(m=>{
    const mat=keep(m.clone());
    mat.onBeforeCompile=shader=>{
      shader.fragmentShader=shader.fragmentShader.replace('#include <clipping_planes_fragment>',
        '#include <clipping_planes_fragment>\nif(mod(floor(gl_FragCoord.x)+2.0*floor(gl_FragCoord.y),4.0)>0.1)discard;');
    };
    mat.customProgramCacheKey=()=>'camera-dither';
    return mat;
  });
  const glowGold=neon('#ffbd54'),glowRed=neon('#ff6b50'),flash=neon('#ffffff');
  const dying=Array.from({length:8},(_,i)=>{
    const m=neon('#ffd27c');
    m.onBeforeCompile=shader=>{
      shader.fragmentShader=shader.fragmentShader.replace('#include <clipping_planes_fragment>',
        '#include <clipping_planes_fragment>\nif(fract(sin(dot(floor(gl_FragCoord.xy/3.0),vec2(12.9898,78.233))) * 43758.5)<'+((i+1)/8).toFixed(3)+')discard;');
    };
    m.customProgramCacheKey=()=>'dissolve-'+i;
    return m;
  });
  const dissolve=age=>dying[clamp(Math.floor(age*16),0,7)];
  function fabric(){
    const cloth=solid('#ffffff');
    cloth.onBeforeCompile=shader=>{
      shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>',
        'outgoingLight += vec3(.32,.75,.69) * pow(1.0 - abs(dot(normal,normalize(vViewPosition))),3.0);\n#include <opaque_fragment>');
    };
    cloth.customProgramCacheKey=()=>'fabric-rim';
    return cloth;
  }
  const hero=fabric(),enemyCloth=fabric();
  function costume(tint,enemy){
    const cloth=enemy?enemyCloth:hero;
    cloth.color.set(tint);
    return {dark,gold,rim,steel,cloth,color:enemy?glowRed:colors[4]};
  }
  const portal=neon(P.cyan),clock={value:0};
  portal.onBeforeCompile=shader=>{
    shader.uniforms.uClock=clock;
    shader.vertexShader='varying vec2 vPortal;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nvPortal=uv;');
    shader.fragmentShader='uniform float uClock;varying vec2 vPortal;\n'+shader.fragmentShader.replace('#include <opaque_fragment>',
      'if(fract(12.0*vPortal.x-uClock*.56)>.79)discard;\n#include <opaque_fragment>');
  };
  portal.customProgramCacheKey=()=>'portal';
  function map(canvas){
    const texture=keep(new T.CanvasTexture(canvas));texture.colorSpace=T.SRGBColorSpace;return texture;
  }
  const tiles=solid('#efefef',{map:map(floorMap())});
  const blob=surface(64);
  glow(blob.getContext('2d'),32,32,32,'#030b16e9');
  const shadow=keep(new T.MeshBasicMaterial({map:map(blob),transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1}));
  function push(kind,material,matrix){
    const key=kind+'-'+material.id;
    let group=batches.get(key);
    if(!group){
      group=keep(new T.InstancedMesh(geometry[kind],material,kind==='box'?768:256));
      group.count=0;
      group.frustumCulled=false;
      group.castShadow=kind!=='plane'&&kind!=='ring'&&!fades.includes(material);
      group.receiveShadow=material!==shadow;
      scene.add(group);
      batches.set(key,group);
    }
    if(group.count===group.instanceMatrix.count)throw Error('Increase the art instance budget for this scene');
    group.setMatrixAt(group.count++,matrix);
  }
  const item=new T.Object3D();
  function place(kind,mat,x,y,z,w,h,d,rx=0,ry=0,rz=0){
    item.position.set(x,z,y);
    item.scale.set(w,h,d);item.rotation.set(rx,ry,rz);
    item.updateMatrix();
    push(kind,mat,item.matrix);
  }
  function begin(time){
    clock.value=time;
    for(const group of batches.values())group.count=0;
  }
  function finish(){
    for(const group of batches.values()){
      group.visible=group.count>0;
      if(group.visible)group.instanceMatrix.needsUpdate=true;
    }
  }
  return {begin,finish,place,push,colors,fades,glowGold,glowRed,tiles,shadow,flash,portal,keep,costume,dissolve,
    dispose(){for(const resource of assets)resource.dispose()}};
}

export function volumeView(canvas,T){
  if(!T?.WebGLRenderer)throw Error('Supply a local Three.js module');
  const renderer=new T.WebGLRenderer({canvas,alpha:false,antialias:true});
  renderer.autoClear=false;
  renderer.info.autoReset=false;
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=T.PCFShadowMap;
  renderer.sortObjects=true;
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(39,1,.45,44);
  scene.background=new T.Color('#0c202b');
  scene.fog=new T.Fog('#153349',16,34);
  const sun=new T.DirectionalLight('#ffe3b9',2.25);
  sun.position.set(-7,16,6);
  sun.castShadow=true;
  Object.assign(sun.shadow.camera,{left:-15,right:15,bottom:-15,top:15,near:.5,far:42});
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.mapSize.set(1024,1024);sun.shadow.normalBias=.025;
  const rim=new T.DirectionalLight('#8efaff',1.65);rim.position.set(3,6,-8);
  const beacon=new T.PointLight('#44fff5',9,6);
  beacon.position.set(0,2.3,1.1);
  scene.add(sun,rim,new T.HemisphereLight('#c0e4ff','#425272',1.55),beacon);
  const parts=library(T,scene),{place,keep}=parts;
  const hud=surface(canvas.width,canvas.height),g=hud.getContext('2d');
  const hudMap=keep(new T.CanvasTexture(hud));
  hudMap.colorSpace=T.SRGBColorSpace;
  hudMap.generateMipmaps=false;
  hudMap.minFilter=T.LinearFilter;
  const overlay=new T.Scene(),screenCamera=new T.OrthographicCamera(-1,1,1,-1,0,2);
  const layer=new T.Mesh(keep(new T.PlaneGeometry(2,2)),keep(new T.MeshBasicMaterial({
    map:hudMap,transparent:true,depthTest:false,depthWrite:false
  })));
  layer.position.z=-1;
  overlay.add(layer);
  const v=new T.Vector3(),ray=new T.Ray(),box=new T.Box3(),hit=new T.Vector3(),actors=new Map();
  const frustum=new T.Frustum(),matrix=new T.Matrix4(),sphere=new T.Sphere();
  function project(x,y,height=0){
    v.set(x,height,y).project(camera);
    return {x:(1+v.x)*canvas.width*.5,y:(1-v.y)*canvas.height*.5};
  }
  function stone(o,time,faded){
    const [blue,shade,edge,gold,glass]=faded?parts.fades:parts.colors;
    const {x,y,w,h,height:H}=o;
    place('box',blue,x,y,H*.49,w*.88,H*.94,h*.88);
    place('box',edge,x,y,.1,w,.2,h);
    place('box',gold,x,y,H-.21,w*.94,.048,h*.94);
    place('box',edge,x,y,H-.09,w,.18,h);
    place('box',shade,x,y,H+.014,w*.84,.028,h*.84);
    place('box',blue,x,y,H+.045,w*.71,.04,h*.71);
    for(const d of [-1,1]){
      place('box',shade,x+w*.336*d,y,H*.51,w*.12,H*.75,h*.93);
      place('box',gold,x+w*.336*d,y,H*.25,w*.14,.052,h*.944);
    }
    if(o.id==='tower'){
      place('box',shade,x,y+h*.441,H*.5,.79,1.76,.04);
      place('gem',gold,x,y+h*.46,H*.5,.31,.76,.08);
      place('gem',glass,x,y+h*.49,H*.5,.19,.49,.09);
      place('cylinder',gold,x,y,H+.105,.49,.12,.49);
      place('cylinder',shade,x,y,H+.176,.42,.05,.42);
      place('gem',glass,x,y,H+.74+.06*Math.sin(time*2),.27,.47,.27,0,time*.8);
      place('ring',gold,x,y,H+.69,.47,.47,.47,Math.PI/2,.19);
    }else{
      place('gem',gold,x,y,H+.073,.23,.11,.23);
    }
  }
  function draw(frame,options={}){
    const {width:w,height:h}=canvas,{player,time}=frame;
    if(hud.width!==w||hud.height!==h){
      hud.width=w;hud.height=h;
      renderer.setSize(w,h,false);
    }
    const center={x:clamp(frame.camera.x,-6,6),y:clamp(frame.camera.y,-6,6)};
    const shake=frame.camera.shake??0;
    camera.aspect=w/h;
    camera.position.set(center.x+shake*Math.sin(time*91)*.13,12,center.y+9+shake*Math.cos(time*73)*.13);
    camera.lookAt(center.x,.2,center.y);
    camera.updateProjectionMatrix();camera.updateMatrixWorld(true);
    frustum.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    ray.origin.set(player.x,player.z+.9,player.y);
    ray.direction.subVectors(camera.position,ray.origin).normalize();
    const limit=ray.origin.distanceTo(camera.position);
    const order=entries(frame),occluded=[];
    const live=new Set();
    parts.begin(time);
    place('plane',parts.tiles,0,0,0,20,20,1,-Math.PI/2);
    if(frame.exit){
      const {x,y}=frame.exit;
      place('ring',parts.portal,x,y,.014,.85,.85,.85,Math.PI/2);
      place('ring',parts.colors[4],x,y,.02,.66,.66,.66,Math.PI/2);
    }
    for(const {object:a,type} of order){
      sphere.center.set(a.x,a.z??0,a.y);
      sphere.radius=type==='stone'?a.height+1.5:2.3;
      if(!frustum.intersectsSphere(sphere))continue;
      if(type==='stone'){
        box.min.set(a.x-a.w/2-.22,0,a.y-a.h/2-.22);
        box.max.set(a.x+a.w/2+.22,a.height+.22,a.y+a.h/2+.22);
        const faded=!!ray.intersectBox(box,hit)&&hit.distanceTo(ray.origin)<limit;
        if(faded)occluded.push(a.id);
        stone(a,time,faded);
      }else if(type==='pickup'||type==='shot'){
        const r=a.visualRadius??a.radius??.2;
        const altitude=type==='pickup'?.57+.11*Math.sin(time*3):a.z??.52;
        place('gem',parts.glowGold,a.x,a.y,altitude,r,type==='shot'?r:r*1.6,r,0,time*1.5);
        place('plane',parts.shadow,a.x,a.y,.007,r*4,r*4,1,-Math.PI/2);
      }else{
        live.add(a.id);
        if(!actors.has(a.id))actors.set(a.id,rig(T,parts));
        actors.get(a.id).animate(a,time,options.visual,type==='enemy');
        if(a.state==='defeated')continue;
        place('plane',parts.shadow,a.x,a.y,.007,1.65,1.45,1,-Math.PI/2);
        if(a.state==='windup'||a.state==='active'){
          const r=a.attackRadius;
          place('ring',a.state==='active'?parts.glowRed:parts.glowGold,a.x,a.y,.055,r,r,r,Math.PI/2);
        }
      }
    }
    for(const [id,item] of actors)if(!live.has(id)){item.dispose();actors.delete(id)}
    for(const p of frame.particles.slice(0,128))place('gem',parts.glowGold,p.x,p.y,p.z??.3,.045,.078,.045);
    parts.finish();
    renderer.info.reset();renderer.clear();renderer.render(scene,camera);
    if(options.debug){
      g.clearRect(0,0,w,h);debugOverlay(g,frame,options,project);
      hudMap.needsUpdate=true;
      renderer.render(overlay,screenCamera);
    }
    return {mode:'3d',occluded,...telemetry(frame,options,order,project,center,renderer.info.render.calls)};
  }
  function dispose(){
    for(const item of actors.values())item.dispose();
    actors.clear();
    sun.shadow.dispose();parts.dispose();renderer.dispose();
  }
  return {draw,project,dispose};
}
