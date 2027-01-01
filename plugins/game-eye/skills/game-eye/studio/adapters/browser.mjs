// Call inside a trusted local development build. No network or storage.
export function snapshot(scene, { THREE, pixelsPerMeter=100 }={}) {
  const objects=[];
  const put=(o,center,size)=>objects.push({id:(o.name||o.type||'mesh').slice(0,64)+'#'+objects.length,center,size});
  if(scene.isScene && THREE) {
    scene.updateMatrixWorld(true);
    scene.traverseVisible(o=>{
      if(!o.isMesh) return;
      if(!o.boundingBox && o.computeBoundingBox) o.computeBoundingBox();
      if(!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      const b=(o.boundingBox??o.geometry.boundingBox).clone().applyMatrix4(o.matrixWorld);
      if(!b.isEmpty())put(o,b.getCenter(new THREE.Vector3()).toArray(),b.getSize(new THREE.Vector3()).toArray());
    });
    return {engine:'Three.js',objects};
  }
  if(Array.isArray(scene.meshes)) {
    for(const mesh of scene.meshes){
      if(!mesh.isEnabled()||!mesh.isVisible||!mesh.getTotalVertices())continue;
      mesh.computeWorldMatrix(true);
      const b=mesh.getBoundingInfo().boundingBox;
      put(mesh,b.centerWorld.asArray(),b.extendSizeWorld.asArray().map(n=>n*2));
    }
    return {engine:'Babylon.js',objects};
  }
  if(scene.children?.list) {
    for(const obj of scene.children.list){
      if(!obj.getBounds||obj.visible===false) continue;
      const {x,y,width:w,height:h}=obj.getBounds();
      put(obj,[x+w/2,-y-h/2,0],[w,h,0]);
    }
    return {engine:'Phaser',objects,unitsPerMeter:pixelsPerMeter};
  }
  throw Error('Need a Three.js scene with THREE, a Babylon scene, or a Phaser scene');
}
