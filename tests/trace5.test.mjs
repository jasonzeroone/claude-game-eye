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
test('one timeline follows a command through network and code to a freeze, without blaming unrelated logs',async t=>{
 const {root,put}=fixture(t);
 put('game.js','function buy() {\n return 0;\n}');
 const trace={maxSilenceMs:300,tracks:[{kind:'input',events:[{ms:0,id:'buy',flow:'trade'}]},
 {kind:'network',offsetMs:10,events:[{ms:10,id:'send',flow:'trade',expectedMs:15,durationMs:80}]},
 {kind:'logic',events:[{ms:50,id:'charge',flow:'trade',file:'game.js',line:2,failed:true}]},
 {kind:'log',events:[{ms:8,id:'music',flow:'other',failed:true}]},
 {kind:'frame',events:[{ms:65,id:'shop',flow:'trade'},{ms:800,id:'shop',flow:'trade'}]}]};
 const r=await inspect(root,{modules:{trace}});
 assert.equal(r.results.trace.incidents.find(i=>i.flow==='trade').first.ms,20);
 assert.equal(r.results.trace.suspects[0].function,'buy');
 assert.ok(r.findings.some(f=>f.id.startsWith('freeze.')));
 assert.ok(r.results.trace.artifacts.some(a=>a.path.endsWith('html')));
 assert.equal(r.gate.pass,false);
});


test('a corrupt earlier run does not block later reports and large incident lists stay searchable in full',async t=>{
 const {root,put,read}=fixture(t);
 put('.eye/studio/run-broken/report.json','{');
 const trace={tracks:Array.from({length:80},(_,n)=>({events:Array.from({length:20},(_,m)=>({
  id:'action'+m,flow:'test'+n+'-'+m,kind:'logic',ms:m,failed:true
 }))}))};
 const r=await inspect(root,{modules:{trace}});
 assert.equal(r.gate.pass,false);
 assert.equal(r.results.trace.summary.incidents,1600);
 assert.ok(r.results.trace.incidents.length<=200);
 assert.ok(r.findings.length<1200);
 assert.ok(r.results.trace.limitations.some(x=>x.includes('run-broken')));
 assert.equal(read('.eye/studio/'+r.id+'/trace/incidents.json').length,1600);
});
