import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = process.env.SANDS_ERA_II;
const skill = fileURLToPath(new URL('../plugins/game-eye/skills/game-eye/', import.meta.url));

test('the runner rejects paths posing as a cached player ID before starting a preview', () => {
  const run = spawnSync(process.execPath, [join(skill, 'sands/run.mjs'), '--snapshot', '../other', 'unity'],
    { encoding: 'utf8' });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /expected a 64-character player fingerprint/i);
});

test('Sands rejects arbitrary evaluation and gameplay input before loading a project', () => {
  for (const command of ['eval 1', 'click 0 0', 'visit Claim', 'unity 1.1 0.2', 'probe 999 999']) {
    const run = spawnSync(process.execPath, [join(skill, 'sands/run.mjs'), '--project', 'nonexistent', command],
      { encoding: 'utf8' });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /Invalid inspection command/);
  }
});

test('the development player is isolated, current and contains the Unity probe', { skip: !root }, () => {
  const check = spawnSync(process.execPath, [join(skill, 'sands/build.mjs'), root, '--check'], { encoding: 'utf8' });
  assert.equal(check.status, 0, check.stderr);
  const build = JSON.parse(check.stdout);
  assert.equal(build.current, true);
  assert.ok(!resolve(build.directory).startsWith(resolve(root)));
  assert.ok(existsSync(join(build.directory, 'Union.wasm')));
  assert.match(readFileSync(join(build.directory, 'Union.framework.js'), 'utf8'), /__gameEyeResponse/);
});

function inspect(size, commands) {
  const run = spawnSync(process.execPath, [join(skill, 'sands/run.mjs'), '--project', root,
    '--size', size, ...commands], { encoding: 'utf8', timeout: 180000 });
  assert.equal(run.status, 0, run.stderr || run.error?.message);
  return run.stdout.trim().split('\n').map(JSON.parse).map(row => {
    assert.equal(row.ok, true, row.error);
    assert.equal(row.current, true);
    return row.result;
  });
}

test('inspect the actual Era II Capital and its Unity canvas on a phone viewport', { skip: !root }, () => {
  const [status, controls, frame, view] = inspect('390x844', ['status', 'controls', 'unity', 'view']);
  assert.equal(status.state.screen, 'Capital');
  assert.ok(controls.controls.some(c => c.name === 'Marches' && c.clickable));
  assert.equal(frame.scene, 'Delta');
  assert.equal(frame.camera.active, true);
  assert.ok(frame.frame > 0);
  const png = readFileSync(view.file);
  assert.equal(png.readUInt32BE(16), 390);
  assert.equal(png.readUInt32BE(20), 844);
});

test('inspect a real Nile Crossing camera, mesh ray and UI separately from HTML controls', { skip: !root }, () => {
  const [army, lands, marches, home, crossing, world, ui] = inspect('1280x720', [
    'visit Army', 'visit Lands', 'visit Marches', 'visit Capital', 'crossing', 'unity', 'unity 0.5 0.395',
  ]);
  assert.deepEqual([army, lands, marches, home, crossing].map(s => s.screen),
    ['Army', 'Lands', 'Marches', 'Capital', 'Unity']);
  assert.equal(world.camera.orthographic, true);
  assert.ok(world.objects.some(o => o.inFrustum));
  assert.ok(world.rendererCount > 0);
  assert.ok(world.mesh.hit && world.mesh.distance > 0);
  // The river floor is render geometry without a collider.
  assert.equal(world.physics.hit, false);
  assert.equal(world.skippedMeshes, 0);
  assert.ok(ui.frame > world.frame);
  assert.equal(ui.ui.attached, true);
  assert.ok(ui.ui.buttons.some(b => b.name === 'company-0' && b.centerHit));
  assert.equal(ui.ui.button, 'site-0');
});
