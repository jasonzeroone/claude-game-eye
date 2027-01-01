import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const templates = fileURLToPath(new URL('../plugins/game-eye/skills/game-eye/templates/', import.meta.url));

test('a local game returns its state and screenshot without waiting for the 45 s load deadline', t => {
  const project = mkdtempSync(join(tmpdir(), 'game eye browser '));
  t.after(() => rmSync(project, { recursive: true, force: true, maxRetries: 3 }));
  cpSync(join(templates, 'eye.js'), join(project, 'eye.js'));
  cpSync(join(templates, 'adapters'), join(project, 'adapters'), { recursive: true });
  writeFileSync(join(project, 'game.html'), `<canvas width="320" height="240"></canvas>
    <script type="module">
      import { attachEye } from './eye.js';
      attachEye({ state: () => ({ screen: 'town' }) });
    </script>`);
  const lines = execFileSync(process.execPath, [
    join(templates, 'eye.mjs'), '--serve', '.', 'game.html', '--size', '320x240', 'status', 'view',
  ], { cwd: project, encoding: 'utf8', timeout: 15000 }).trim().split('\n').map(JSON.parse);
  const [open, status, view] = lines;
  assert.ok(open.ok && status.ok && view.ok, JSON.stringify(lines));
  assert.equal(status.result.adapter, 'none');
  assert.deepEqual(status.result.state, { screen: 'town' });
  const png = readFileSync(view.result.file);
  assert.equal(png.toString('ascii', 1, 4), 'PNG');
  assert.equal(png.readUInt32BE(16), 320);
  assert.equal(png.readUInt32BE(20), 240);
});
