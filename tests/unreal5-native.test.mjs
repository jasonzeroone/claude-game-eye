import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {basename,dirname} from 'node:path';
import {workspaceContext} from '../plugins/game-eye/skills/game-eye/studio/context.mjs';
import {analyze} from '../plugins/game-eye/skills/game-eye/studio/unreal5/index.mjs';

const file=process.env.GAME_EYE_UE5_CAPTURE;
test('Unreal 5.9 exports native Blueprint, streaming, AI and replication evidence without claiming a renderer or network in a NullRHI fixture',{skip:!file},async ()=>{
  const c=JSON.parse(readFileSync(file,'utf8'));
  assert.equal(c.engine,'Unreal');
  assert.equal(c.deepVersion,1);
  assert.ok(Array.isArray(c.behaviorTrees));
  assert.ok(Array.isArray(c.blueprints));
  assert.ok(c.actors.length>0);
  assert.ok(c.actors.every(a=>typeof a.net.replicates==='boolean'));
  assert.equal(c.network.standalone,true);
  assert.equal(c.nullRhi,true);
  assert.equal(c.frames.some(f=>f.gpuMs!==undefined),false);
  assert.ok(c.frames.length>=10);
  assert.ok(c.frames.every(f=>f.streamingLevels>=0&&f.pendingLevels>=0));
  const r=await analyze({capture:basename(file),budget:{lumenMs:2}},workspaceContext(dirname(file)));
  assert.equal(r.summary.actors,c.actors.length);
  assert.ok(r.limitations.some(s=>s.includes('NullRHI')));
  assert.ok(r.findings.some(f=>f.id==='unverified.profile.lumen'));
});
