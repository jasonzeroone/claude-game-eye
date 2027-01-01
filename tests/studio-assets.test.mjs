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
import {analyze} from '../plugins/game-eye/skills/game-eye/studio/assets.mjs';
import {workspaceContext} from '../plugins/game-eye/skills/game-eye/studio/context.mjs';
test('build graph distinguishes packaged dependencies, candidates, duplicate bytes and development leaks',t=>{
 const root=workspace(t);
 writeFileSync(join(root,'world.gltf'),JSON.stringify({images:[{uri:'a.png'},{uri:'missing.png'}]}));
 writeFileSync(join(root,'a.png'),'opaque');
 writeFileSync(join(root,'unused.png'),'opaque');
 writeFileSync(join(root,'GameEyeProbe.cs'),'// debug');
 const r=analyze({folder:'.',entries:['world.gltf'],release:true,checkLicenses:true,limitBytes:3},workspaceContext(root));
 for(const id of ['missing','unused','duplicate','dev','license','size'])assert.ok(r.findings.some(f=>f.id.startsWith(id)),id);
 assert.ok(!r.findings.some(x=>x.id==='unused:a.png'));
 assert.equal(r.summary.files,4);
});

test('release check reports excluded private entries without reading or naming them',t=>{
 const root=workspace(t);
 writeFileSync(join(root,'app.js'),'app()');
 writeFileSync(join(root,'.env.local'),'secret-data');
 const result=analyze({release:true},workspaceContext(root));
 assert.ok(result.findings.some(x=>x.severity==='error'));
 assert.doesNotMatch(JSON.stringify(result),/secret-data|env.local/);
});
