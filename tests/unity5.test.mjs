import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {workspaceContext} from '../plugins/game-eye/skills/game-eye/studio/context.mjs';
import {analyze} from '../plugins/game-eye/skills/game-eye/studio/unity5/index.mjs';

function lab(t){
  const root=mkdtempSync(join(tmpdir(),'unity5-'));
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:4}));
  return {out:root,...workspaceContext(root)};
}
const gate='Assets/Gate.prefab',level='Assets/Intro.unity',town='Assets/Town.unity';
const data=()=>({schema:1,unity:'6000.7.0f1',platform:'StandaloneWindows64',assets:[
  {path:level,refs:[gate,town],bytes:120},{path:town,refs:[gate],bytes:235},
  {path:gate,refs:[],bytes:80}],issues:[],omissions:[]});
function save(ctx,obj,path='inspection.json'){
  writeFileSync(join(ctx.root,path),JSON.stringify(obj));
  return path;
}

test('maps scene transitions, prefab dependents and serialized failures to the offending object',t=>{
  const ctx=lab(t),report=data();
  report.issues=[
    {code:'prefabOverride',path:level,object:'Door',field:'Latch.closed',description:'Removed field'},
    {code:'missingScript',path:gate,object:'Door',description:'1 missing script'},
    {code:'reference',path:gate,object:'Door',field:'Door.mesh',description:'Broken mesh reference'}
  ];
  const result=analyze({capture:save(ctx,report)},ctx);
  assert.equal(result.summary.prefabs,1);
  assert.equal(result.summary.scenes,2);
  assert.equal(result.summary.affectedScenes,2);
  assert.deepEqual(result.graph.scenes,[{from:level,to:town}]);
  assert.equal(result.findings.filter(f=>f.severity==='error').length,3);
  assert.ok(result.findings.some(f=>f.source===level&&f.detail.includes('Latch.closed')));
  assert.deepEqual(result.graph.affected.sort(),[level,town]);
});

test('budgets use measured player size, variants and matched memory counters, never source file size',t=>{
 const ctx=lab(t),report=data();
 report.build={bytes:300,platform:report.platform,result:'Succeeded'};
 report.shaders=[{path:'Assets/FX.shadervariants',variants:54}];
 report.memory={allocated:3000,reserved:4000,managed:120,workload:'Town',mode:'Editor'};
 const previous={...report,memory:{...report.memory,allocated:1500}};
 const input={capture:save(ctx,report),before:save(ctx,previous,'old.json'),budgets:{playerBytes:200,variants:40,growthBytes:500}};
 let r=analyze(input,ctx);
 assert.equal(r.summary.growthBytes,1500);
 for(const prefix of ['memory','build','variants'])assert.ok(r.findings.some(f=>f.id.startsWith(prefix+'.')));
 previous.memory.workload='Intro';save(ctx,previous,'old.json');
 delete report.build;save(ctx,report);
 ctx.out=mkdtempSync(join(ctx.root,'second-'));
 r=analyze(input,ctx);
 assert.equal(r.summary.growthBytes,undefined);
 assert.ok(r.findings.some(f=>f.id.startsWith('unverified.memory.')));
 assert.ok(r.findings.some(f=>f.id.startsWith('unverified.build.')));
 assert.throws(()=>analyze({...input,budgets:{playerBytes:-1}},ctx),/counter/);
});

test('inspects layers independently by dimension and flags Addressables collisions and cyclic bundle loads',t=>{
 const ctx=lab(t),report=data();
 report.addressables=true;
 report.entries=[{address:'door',path:gate},{address:'door',path:level}];
 report.bundles=[{name:'town',bytes:150,refs:['roads']},{name:'roads',bytes:0,refs:['town','missing']}];
 report.layers=[{a:3,b:6,allow3D:true,allow2D:false}];
 const input={capture:save(ctx,report),budgets:{bundleBytes:90},requireAddressables:true,
   collisions:[{dimension:'2D',a:6,b:3,collide:true},{dimension:'3D',a:6,b:3,collide:true},{dimension:'3D',a:9,b:20,collide:false}]};
 const r=analyze(input,ctx);
 for(const id of ['address','bundle','bundleCycle','bundleMissing','collision','unverified.collision'])
   assert.ok(r.findings.some(f=>f.id.startsWith(id+'.')),id);
 assert.equal(r.findings.filter(f=>f.id.startsWith('collision.')).length,1);
 report.addressables=false;save(ctx,report);
 ctx.out=mkdtempSync(join(ctx.root,'next-'));
 assert.ok(analyze(input,ctx).findings.some(f=>f.id.startsWith('unverified.address')));
 report.assets[1].path='Assets/../Secret.cs';save(ctx,report);
 assert.throws(()=>analyze(input,ctx),/path/);
});

test('generates editor-only tests using safely encoded asset paths and checked collision expectations',t=>{
 const ctx=lab(t),report=data();
 report.assets.push({path:'Assets/ユニット.prefab',refs:[],bytes:0});
 const result=analyze({capture:save(ctx,report),generateTests:true,collisions:[
   {dimension:'2D',a:2,b:5,collide:false}]},ctx);
 assert.equal(result.summary.generatedTests,5);
 const selected=result.artifacts.find(a=>a.path.endsWith('.asmdef'));
 const testFile=result.artifacts.find(a=>a.path.endsWith('.cs'));
 const assembly=JSON.parse(readFileSync(join(ctx.root,selected.path)));
 assert.deepEqual(assembly.includePlatforms,['Editor']);
 const src=readFileSync(join(ctx.root,testFile.path),'utf8');
 assert.match(src,/Physics2D.GetIgnoreLayerCollision/);
 assert.doesNotMatch(src,/ユニット/);
});


test('makes scanned counts visible and rejects duplicate memory observations under a second file name',t=>{
 const ctx=lab(t),report={...data(),objects:10,states:12,components:22,overrides:6,transitions:2,
   sample:'abc',memory:{allocated:5,managed:2,reserved:8,mode:'Editor',workload:'Offline'}};
 const r=analyze({capture:save(ctx,report),before:save(ctx,report,'copy.json')},ctx);
 for(const key of ['objects','states','components','overrides','transitions'])assert.equal(r.summary[key],report[key]);
 assert.equal(r.summary.growthBytes,undefined);
 assert.equal(r.summary.variants,undefined);
 assert.ok(r.findings.some(f=>f.id.startsWith('unverified.memory.')));
});
