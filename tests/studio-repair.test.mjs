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
import {analyze} from '../plugins/game-eye/skills/game-eye/studio/diagnose.mjs';
import {workspaceContext} from '../plugins/game-eye/skills/game-eye/studio/context.mjs';
test('map compiler errors to project files, omit sensitive lines and retain cause evidence',t=>{
 const root=workspace(t);
 writeFileSync(join(root,'Player.cs'),'class Player {\n  void Update() {\n  }\n}');
 writeFileSync(join(root,'build.log'),'Player.cs(2,7): error CS1002: ; expected token=privatevalue\n../other.js:2:4 error');
 const report=analyze({logs:['build.log']},workspaceContext(root));
 assert.equal(report.findings[0].source,'Player.cs');
 assert.equal(report.findings[0].line,2);
 assert.match(report.findings[0].detail,/CS1002/);
 assert.doesNotMatch(JSON.stringify(report), /privatevalue|\.\.\//);
});

test('write requires an exact approved proposal and a single-use rollback preserves subsequent edits',async t=>{
 const {preview,apply,rollback}=await import('../plugins/game-eye/skills/game-eye/studio/repair.mjs');
 const root=workspace(t),ctx=workspaceContext(root),file=join(root,'game.js');
 writeFileSync(file,'let a=0;');
 const patch={file:'game.js',find:'a=0',replace:'a=1'};
 const p=preview(patch,ctx);
 assert.throws(()=>apply(patch,'yes',ctx));
 assert.equal(readFileSync(file,'utf8'),'let a=0;');
 const result=apply(patch,p.approval,ctx);
 assert.equal(readFileSync(file,'utf8'),'let a=1;');
 assert.throws(()=>apply(patch,p.approval,ctx));
 writeFileSync(file,'user edit');
 assert.throws(()=>rollback(result.backup,result.rollback,ctx));
 writeFileSync(file,'let a=1;');
 rollback(result.backup,result.rollback,ctx);
 assert.equal(readFileSync(file,'utf8'),'let a=0;');
 assert.throws(()=>preview({...patch,file:'../x.js'},ctx));
});

test('unmapped and standalone build errors prevent a false pass without disclosing external paths',t=>{
 const root=workspace(t),ctx=workspaceContext(root);
 writeFileSync(join(root,'build.log'),'Build: 0 errors\nfatal error LNK1120: 1 unresolved externals\n../external.cs(11): error CS0112');
 const r=analyze({logs:['build.log']},ctx);
 assert.equal(r.findings.filter(x=>x.severity==='error').length,2);
 assert.doesNotMatch(JSON.stringify(r),/external\.cs/);
 assert.throws(()=>analyze({},ctx));
});

test('a candidate fix includes alternatives, exact location and a reviewable file without changing the project',async t=>{
 const {inspect}=await import('../plugins/game-eye/skills/game-eye/studio/inspect.mjs');
 const root=workspace(t);
 const original='class Game {\n void Awake() {\n  int count = 2\n }\n}';
 writeFileSync(join(root,'Game.cs'),original);
 writeFileSync(join(root,'build.log'),'Game.cs(3,8): error CS1002: ; expected');
 const result=await inspect(root,{modules:{diagnose:{logs:['build.log']}}});
 assert.ok(result.findings[0].alternatives.length>=2);
 assert.equal(result.findings[0].line,3);
 const path=join(root,'.eye/studio',result.id,'diagnose',result.results.diagnose.artifacts[0].path);
 assert.equal(JSON.parse(readFileSync(path)).replace,'  int count = 2;');
 assert.equal(readFileSync(join(root,'Game.cs'),'utf8'),original);
});
