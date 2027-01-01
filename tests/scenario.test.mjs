import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { capture, controlIssues } from '../plugins/game-eye/skills/game-eye/sands/scenario.mjs';

const skill = fileURLToPath(new URL('../plugins/game-eye/skills/game-eye/', import.meta.url));

function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'game-eye-scenario-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
}

test('scenarios reject player actions, bad screens, bad bounds and invalid routes before opening a project', async () => {
  for (const steps of [[], 'Capital', ['Marches', 'Claim'], ['Crossing', 'Army'], ['eval 1'],
    ['click 0 0'], ['__proto__'], ['Army', 'https://example.org'], Array(33).fill('Army')]) {
    await assert.rejects(capture({ project: 'missing', size: '390x844', steps }), /scenario/i);
  }
  for (const size of ['390x844x2', '100x400', '390x9999', ' 390x844', null, 123]) {
    await assert.rejects(capture({ project: 'missing', size }), /viewport/i);
  }
});

test('phone samples distinguish a blocked edge, clipped target, disabled target and duplicate labels', t => {
  const dir = temp(t);
  cpSync(join(skill, 'templates'), join(dir, 'templates'), { recursive: true });
  cpSync(join(skill, 'sands/overlay.js'), join(dir, 'sands/overlay.js'));
  writeFileSync(join(dir, 'index.html'), `<!doctype html>
    <style>body{margin:0}button{width:100px;height:60px;position:absolute;top:0}
      aside{position:absolute;top:0;left:0;width:30px;height:60px}</style>
    <canvas id="game" hidden></canvas><main id="capital"><canvas></canvas>
    <button data-go="Marches" style="left:0">Marches</button>
    <button data-go="Marches" style="left:120px" disabled>Marches</button>
    <button data-go="Capital" style="left:320px">Palace</button>
    <aside id="panel"></aside></main>
    <script type="module" src="./sands/overlay.js"></script>`);
  const log = execFileSync(process.execPath, [join(skill, 'templates/eye.mjs'), '--serve', '.', 'index.html',
    '--size', '390x844', '--timeout', '6000', 'controls'], { cwd: dir, encoding: 'utf8', timeout: 16000 });
  const [edge, disabled, clipped] = JSON.parse(log.trim().split('\n').at(-1)).result.controls;
  assert.equal(edge.clickable, true);
  assert.equal(edge.hitCount, 4);
  assert.deepEqual(edge.blockers, ['panel']);
  assert.equal(disabled.disabled, true);
  assert.ok(disabled.id && edge.id && disabled.id !== edge.id);
  assert.equal(clipped.clipped, true);
  const blocked = { ...edge, id: 'unity:site-0:1', name: 'site-0', blockedBy: 'panel' };
  const issues = controlIssues([edge, disabled, clipped, blocked]);
  assert.deepEqual(issues.map(issue => issue.controlId), [edge.id, clipped.id, blocked.id]);
  assert.match(issues[0].detail, /panel/);
  assert.deepEqual(issues[2].rect, blocked.rect);
  assert.equal(issues[2].severity, 'error');
});

const project = process.env.SANDS_ERA_II;
test('replay the disposable founder route with real phone taps, a WebM and Unity button evidence',
  { skip: !project, timeout: 180000 }, async t => {
    const dir = temp(t);
    const run = await capture({ project, dir, size: '390x844', record: true });
    assert.deepEqual(run.frames.map(frame => frame.id),
      ['Capital', 'Army', 'Lands', 'Marches', 'Capital-2', 'Crossing']);
    assert.match(run.fingerprint, /^[a-f0-9]{64}$/);
    assert.match(run.bridgeFingerprint, /^[a-f0-9]{64}$/);
    assert.match(run.recording, /^[a-zA-Z0-9_-]+\.webm$/);
    assert.equal(readFileSync(join(dir, run.recording)).subarray(0, 4).toString('hex'), '1a45dfa3');
    assert.ok(run.frames[0].controls.some(c => c.name === 'Palace'));
    for (const frame of run.frames) {
      assert.equal(frame.interaction.ok, true);
      if (frame.screen !== 'Capital' || frame.id === 'Capital-2') assert.equal(frame.interaction.input, 'tap');
      const png = readFileSync(join(dir, frame.file));
      assert.equal(png.readUInt32BE(16), 390);
      assert.equal(png.readUInt32BE(20), 844);
      assert.ok(frame.metrics.p95Ms > 0);
      assert.equal(frame.controls.length, new Set(frame.controls.map(c => c.id)).size);
    }
    const nile = run.frames.at(-1);
    assert.ok(nile.unity.frame > 0);
    assert.ok(nile.controls.some(c => c.name === 'company-0' && c.rect[2] > 1));
  });

test('a newly blocked center cannot conceal a clipped control',()=>{
  const target = {id:'control', name:'Palace', blockedBy:'dock', clipped:true, rect:[0,-10,70,40]};
  assert.deepEqual(controlIssues([target]).map(i=>i.id), ['blocked/control','clipped/control']);
});

test('Crossing selection moves the Unity marker without issuing an order', {skip:!project}, async t=>{
  const run = await capture({project,dir:temp(t),size:'390x844',steps:['Crossing','Company2','Company3']});
  for (const [index,frame] of run.frames.entries()) {
    assert.ok(!frame.incomplete,JSON.stringify(frame.findings));
    const point = name=>frame.unity.objects.find(o=>o.name===name).position;
    assert.equal(point('Selected company').x, point('Company '+(index+1)).x);
    assert.equal(point('Selected company').z, point('Company '+(index+1)).z);
  }
  assert.equal(run.frames.length,3);
});
