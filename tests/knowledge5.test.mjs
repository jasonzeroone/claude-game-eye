import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtempSync,writeFileSync,readFileSync,existsSync,rmSync,mkdirSync,readdirSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {inspect} from '../plugins/game-eye/skills/game-eye/studio/inspect.mjs';
import {workspaceContext} from '../plugins/game-eye/skills/game-eye/studio/context.mjs';
const studio=fileURLToPath(new URL('../plugins/game-eye/skills/game-eye/studio/',import.meta.url));
function fixture(t){
 const root=mkdtempSync(join(tmpdir(),'eye5-'));
 t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:6}));
 const put=(name,data)=>{const f=join(root,name);mkdirSync(dirname(f),{recursive:true});writeFileSync(f,typeof data==='string'?data:JSON.stringify(data))};
 return {root,ctx:workspaceContext(root),put,read:name=>JSON.parse(readFileSync(join(root,name),'utf8'))};
}
test('a production dependency change selects its downstream scenarios and explains why a recipe cannot run',async t=>{
 const {root,put,read}=fixture(t);
 put('code/Stock.cs','class Stock { public int Count; }');
 put('code/Craft.cs','class Craft { Stock ore; }');
 put('code/Camp.cs','class Camp { Craft supply; }');
 put('code/map.png','demo');
 put('code/camp.ge.json',{systems:[
  {id:'mine',files:['Stock.cs'],provides:['ore']},
  {id:'forge',files:['Craft.cs'],needs:['mine'],recipes:[{item:'axe',cost:{ore:1,wood:2}}]},
  {id:'train',files:['Camp.cs','map.png'],needs:['forge'],tests:['barracks']},
  {id:'abandoned',implemented:false}
 ]});
 const r=await inspect(root,{modules:{knowledge:{folder:'code',changed:['Stock.cs']}}});
 const m=r.results.knowledge;
 assert.equal(m.summary.systems,4);
 assert.ok(m.impacted.includes('train'));
 assert.deepEqual(m.selected,['barracks']);
 assert.ok(m.findings.some(f=>f.id==='unavailable.forge.wood'));
 assert.ok(m.findings.some(f=>f.id==='disconnected.abandoned'));
 assert.ok(m.findings.some(f=>f.id==='unfinished.abandoned'));
 assert.ok(read('.eye/studio/'+r.id+'/knowledge/knowledge.json').files.some(f=>f.path==='map.png'));
});

test('mutually locked recipes and incompatible global rules cannot pass by naming their own producers',async t=>{
 const {root,put}=fixture(t);put('Game.cs','class Game {}');
 const r=await inspect(root,{modules:{knowledge:{systems:[
   {id:'archery',rules:[{path:'arrows',min:4}],recipes:[{item:'bow',cost:{thread:2}}]},
   {id:'craft',rules:[{path:'arrows',max:3}],recipes:[{item:'thread',cost:{bow:1}}]}
 ]}}});
 for(const key of ['conflict.arrows','locked.archery.bow','locked.craft.thread'])
  assert.ok(r.findings.some(f=>f.id===key),key);
 assert.equal(r.gate.pass,false);
});
