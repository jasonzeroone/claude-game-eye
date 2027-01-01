import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../', import.meta.url));
const pluginId = 'game-eye@yellowstone-game-eye';

function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(), 'game eye '));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
}

test('Codex installs Game Eye and runs the bundled model report from another project', t => {
  const home = workspace(t);
  const project = workspace(t);
  const codex = (...args) => JSON.parse(execFileSync('codex', ['plugin', ...args, '--json'], {
    cwd: project, env: { ...process.env, CODEX_HOME: home }, encoding: 'utf8',
  }));
  const market = codex('marketplace', 'add', repo);
  assert.equal(market.marketplaceName, 'yellowstone-game-eye');
  const installed = codex('add', pluginId);
  assert.equal(installed.pluginId, pluginId);
  const skill = join(installed.installedPath, 'skills', 'game-eye');
  const model = {
    asset: { version: '2.0' }, scenes: [{ nodes: [0] }], nodes: [{ name: 'Fin', mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ componentType: 5126, type: 'VEC3', count: 3, min: [0, 0, 0], max: [0, 0, 0] }],
  };
  writeFileSync(join(project, 'test model.gltf'), JSON.stringify(model));
  const report = JSON.parse(execFileSync(process.execPath, [
    join(skill, 'templates', 'model-report.mjs'), 'test model.gltf', '--json',
  ], { cwd: project, encoding: 'utf8' }));
  assert.equal(report.triangles, 1);
  assert.equal(report.partTable[0].part, 'Fin');
});

test('Claude and Codex resolve the same plugin, version and skill from this marketplace', () => {
  const json = path => JSON.parse(readFileSync(join(repo, path), 'utf8'));
  const claude = json('.claude-plugin/marketplace.json');
  const codex = json('.agents/plugins/marketplace.json');
  const entry = claude.plugins.find(p => p.name === 'game-eye');
  assert.equal(entry.name + '@' + claude.name, 'game-eye@jasonzeroone');
  assert.equal(entry.name + '@' + codex.name, pluginId);
  assert.equal(entry.source, codex.plugins.find(p => p.name === entry.name).source.path);
  const manifest = json(join(entry.source, '.claude-plugin/plugin.json'));
  const native = json(join(entry.source, '.codex-plugin/plugin.json'));
  assert.equal(manifest.name, native.name);
  assert.equal(manifest.version, native.version);
  assert.equal(manifest.repository, native.repository);
  assert.equal(join(entry.source, native.skills, 'game-eye', 'SKILL.md'),
    join(entry.source, 'skills', 'game-eye', 'SKILL.md'));
});

test('both 5.9 packages ship the app, native pilots, Studio, Unreal, QA and Unity tools', () => {
  const pkg = join(repo,'plugins','game-eye');
  for (const host of ['codex','claude'])
    assert.equal(JSON.parse(readFileSync(join(pkg,'.'+host+'-plugin','plugin.json'))).version,'5.9.0');
  const skill = join(pkg,'skills/game-eye');
  const guide = readFileSync(join(skill,'SKILL.md'),'utf8');
  assert.match(execFileSync(process.execPath,[join(skill,'studio/run.mjs'),'--help'],{encoding:'utf8'}),/unreal.*play/);
  for (const path of ['qa/guide.md','unity/editor/README.md','studio/README.md','studio/unreal/README.md','studio/app/README.md','studio/live/README.md','studio/development/README.md','studio/engineering/rules.md','studio/engineering/README.md','studio/sight/README.md','studio/sight/mneme.md']) {
    assert.ok(guide.includes(path));
    assert.ok(readFileSync(join(skill,path)).length>100);
  }
  assert.match(execFileSync(process.execPath,[join(skill,'qa/run.mjs'),'--help'],{encoding:'utf8'}),/before.*after/s);
});
