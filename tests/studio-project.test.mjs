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
import {inspect} from '../plugins/game-eye/skills/game-eye/studio/inspect.mjs';
test('architecture predicts transitive impact, tracks repeated gaps and keeps standards local',async t=>{
 const root=workspace(t);
 mkdirSync(join(root,'src'));
 writeFileSync(join(root,'src/Hud.cs'),'class Hud { Player active; }');
 writeFileSync(join(root,'src/Player.cs'),'class Player { Weapon item; }');
 writeFileSync(join(root,'src/Weapon.cs'),'class Weapon { // TODO damage scaling\n}');
 const plan={modules:{project:{folder:'src',changed:['Weapon.cs'],standards:{required:['Menu.cs'],maxLines:80}}}};
 await inspect(root,plan);
 const {results:{project:r}}=await inspect(root,plan);
 assert.deepEqual(r.affected.sort(),['Hud.cs','Player.cs','Weapon.cs']);
 assert.ok(r.findings.some(f=>f.title.includes('Unfinished')));
 assert.ok(r.findings.some(f=>f.title.includes('Missing')));
 assert.ok(r.recurring.length>=2);
 assert.ok(!JSON.stringify(r).includes('damage scaling'));
});
