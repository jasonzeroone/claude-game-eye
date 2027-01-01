import assert from 'node:assert/strict';
import {test} from 'node:test';
import {join,resolve,dirname} from 'node:path';
import {mkdtempSync,writeFileSync,readFileSync,existsSync,rmSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const studio=fileURLToPath(new URL('../plugins/game-eye/skills/game-eye/studio/',import.meta.url));
function workspace(t) {
  const dir=mkdtempSync(join(tmpdir(),'game-eye-studio-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true,maxRetries:4}));
  return dir;
}
import {detect,normalize} from '../plugins/game-eye/skills/game-eye/studio/adapters/index.mjs';
test('discovers engine type and normalizes measured axes, hierarchy and units', t=>{
 const root=workspace(t);
 writeFileSync(join(root,'build.uproject'),'{}');
 assert.deepEqual(detect(root),['Unreal']);
 const {world,engine}=normalize({engine:'Custom',unitsPerMeter:100,up:'z',objects:[
  {id:'Gate',center:[100,600,200],size:[120,30,150]}]});
 assert.equal(engine,'Custom');
 assert.deepEqual(world.objects[0].center,[1,2,6]);
 assert.deepEqual(world.objects[0].size,[1.2,1.5,.3]);
 assert.throws(()=>normalize({engine:'Custom',objects:[{id:'Actor',center:[1,2]}]}));
});

test('browser export uses world bounds with no player state', async()=>{
 const {snapshot}=await import('../plugins/game-eye/skills/game-eye/studio/adapters/browser.mjs');
 const result=snapshot({children:{list:[{name:'Flag',secret:'private',getBounds:()=>({x:10,y:20,width:50,height:40})}]}},{pixelsPerMeter:10});
 assert.equal(result.engine,'Phaser');
 assert.deepEqual(normalize(result).world.objects[0].center,[3.5,-4,0]);
 assert.ok(!JSON.stringify(result).includes('private'));
});

test('Godot 4 captures transformed mesh bounds from an isolated scene',{skip:!process.env.GAME_EYE_GODOT},t=>{
 const root=workspace(t);
 writeFileSync(join(root,'project.godot'),'config_version=5\n[application]\nconfig/name="Game Eye test"\n');
 writeFileSync(join(root,'fixture.gd'),`extends SceneTree
func _initialize():
    var box = MeshInstance3D.new()
    box.mesh = BoxMesh.new()
    box.mesh.size=Vector3(4,6,2)
    box.position=Vector3(1,4,3)
    root.add_child(box)
    var data = preload("res://game_eye.gd").capture(box)
    var f=FileAccess.open("res://snapshot.json",FileAccess.WRITE)
    f.store_string(JSON.stringify(data))
    f.close()
    quit()
`);
 writeFileSync(join(root,'game_eye.gd'),readFileSync(join(studio,'adapters/game_eye.gd')));
 const p=spawnSync(process.env.GAME_EYE_GODOT,['--headless','--path',root,'--script','fixture.gd'],{encoding:'utf8',timeout:25000,windowsHide:true});
 assert.equal(p.status,0,p.stderr);
 const w=normalize(JSON.parse(readFileSync(join(root,'snapshot.json')))).world;
 assert.deepEqual(w.objects[0].center,[1,4,3]);assert.deepEqual(w.objects[0].size,[4,6,2]);
});

test('developer-only engine exports and custom input share the JSON shape',()=>{
 for(const name of ['GameEye.luau','game_eye.gml']){
   const adapter=readFileSync(join(studio,'adapters',name),'utf8');
   assert.match(adapter,/objects/);assert.match(adapter,/center/);
   assert.doesNotMatch(adapter,/PostAsync|http_request|http_get/);
 }
});

test('captures real Three.js, Babylon and Phaser bounds',{skip:!process.env.GAME_EYE_LIBS},async t=>{
  const libs=process.env.GAME_EYE_LIBS;
  const {createRequire}=await import('node:module');
  const {pathToFileURL}=await import('node:url');
  const load=createRequire(import.meta.url);
  const {snapshot}=await import('../plugins/game-eye/skills/game-eye/studio/adapters/browser.mjs');
  const THREE=await import(pathToFileURL(join(libs,'three/build/three.module.js')));
  const scene=new THREE.Scene();
  const box=new THREE.Mesh(new THREE.BoxGeometry(2,3,4));
  box.position.set(1,2,3);scene.add(box);
  assert.deepEqual(snapshot(scene,{THREE}).objects[0].center,[1,2,3]);
  const B=load(join(libs,'babylonjs'));
  const engine=new B.NullEngine(), world=new B.Scene(engine);
  try{
    const rock=B.MeshBuilder.CreateBox('rock',{size:3},world);
    rock.position.x=-2;
    assert.deepEqual(snapshot(world).objects[0].center,[-2,0,0]);
  }finally{engine.dispose()}
  const browser=await load(join(libs,'playwright')).chromium.launch();
  try {
    const page=await browser.newPage();
    await page.route('**/*',r=>r.abort());
    await page.addScriptTag({path:join(libs,'phaser/dist/phaser.min.js')});
    await page.addScriptTag({content:'window.inspectScene='+snapshot.toString()});
    const data=await page.evaluate(()=>new Promise((resolve,reject)=>{
      setTimeout(()=>reject(Error('Game did not start')),8000);
      new Phaser.Game({type:Phaser.HEADLESS,width:320,height:240,audio:{noAudio:true},scene:{create(){
        this.add.rectangle(16,32,24,12,0xff0000);
        resolve(window.inspectScene(this));
      }}});
    }));
    assert.deepEqual(data.objects[0].size,[24,12,0]);
  } finally {await browser.close()}
});

test('reference dimensions and visibility distances use the same scale and axis as the object',()=>{
 const item=normalize({engine:'Custom',objects:[{id:'entry',size:[120,30,150],expectedSize:[120,30,150],
  center:[0,0,0],visibleDistance:500}],unitsPerMeter:100,up:'z'}).world.objects[0];
 assert.deepEqual(item.size,item.expectedSize);
 assert.equal(item.visibleDistance,5);
});
