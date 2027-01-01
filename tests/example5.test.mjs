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

test('a fresh training project provides a repeatable campaign, disposable repair, world sweep and a saved desktop route',async t=>{
 const {root,read}=fixture(t);
 const run=()=>spawnSync(process.execPath,[join(studio,'development/example.mjs'),'--root',root],{encoding:'utf8'});
 const result=run();
 assert.equal(result.status,0,result.stderr);
 const project=JSON.parse(result.stdout);
 const plan=read(project.name+'/game-eye.json');
 const r=await inspect(join(root,project.name),plan);
 assert.ok(!Object.values(r.results).some(x=>x.error),JSON.stringify(r.findings.slice(0,4)));
 assert.ok(r.results.knowledge.summary.systems>=3);
 assert.ok(plan.modules.analysis.world.objects.length>=30);
 assert.equal(r.gate.pass,true);
 assert.equal(r.results.compatibility.summary.migrations,2);
 assert.ok(r.results.generation5&&r.results.sandbox5);
 assert.ok(read(project.name+'/repair.json').targets.length);
 assert.ok(existsSync(join(root,project.name,project.scenario.file)));
 assert.notEqual(JSON.parse(run().stdout).name,project.name);
});
