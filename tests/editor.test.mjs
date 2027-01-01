import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const command = fileURLToPath(new URL('../plugins/game-eye/skills/game-eye/unity/editor/inspect.mjs', import.meta.url));

function inspect(project, scene, out) {
  return spawnSync(process.execPath, [command, '--project', project, '--scene', scene, '--out', out],
    { encoding: 'utf8', timeout: 1300000 });
}

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'eye-edit-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const project = join(root, 'Game');
  for (const dir of ['Assets', 'Packages', 'ProjectSettings']) mkdirSync(join(project, dir), { recursive: true });
  writeFileSync(join(project, 'Assets', 'Main.unity'), '');
  writeFileSync(join(project, 'Packages', 'manifest.json'), '{}');
  writeFileSync(join(project, 'ProjectSettings', 'ProjectVersion.txt'), 'm_EditorVersion: 6000.7.0f1');
  return { project, root, out: join(root, 'report') };
}

test('Editor inspection rejects scene traversal and writes inside the source project before launching Unity', t => {
  const { project, out } = fixture(t);
  const invalid = inspect(project, 'Assets/../Other.unity', out);
  assert.notEqual(invalid.status, 0);
  assert.match(invalid.stderr, /Expected a scene under Assets/);
  const denied = inspect(project, 'Assets/Main.unity', join(project, 'Assets', 'report'));
  assert.notEqual(denied.status, 0);
  assert.match(denied.stderr, /outside the source project/);
  assert.equal(existsSync(join(project, 'Assets', 'report')), false);
});

const sands = process.env.GAME_EYE_EDITOR_PROJECT;
test('a copied Era II scene yields an Editor inventory without running the game', { skip: !sands }, t => {
  const { out } = fixture(t);
  const scene = 'Assets/Scenes/Delta.unity';
  const before = readFileSync(join(sands, scene));
  const result = inspect(sands, scene, out);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(readFileSync(join(out, 'editor.json'), 'utf8'));
  assert.equal(report.summary.scene, scene);
  assert.ok(report.summary.objects > 0 && report.summary.cameras > 0);
  assert.ok(report.objects.some(o => o.components.includes('UnityEngine.Camera')));
  assert.ok(report.lights.some(light => light.type === 'Directional'));
  assert.equal(report.summary.profiledFrames, 0);
  assert.equal(report.summary.p95FrameMs, null);
  assert.ok(Array.isArray(report.findings));
  assert.deepEqual(readFileSync(join(sands, scene)), before);
  assert.equal(existsSync(join(sands, 'Assets/Editor/GameEyeInspection.cs')), false);
});

test('Editor copy refuses to follow linked packages into the original workspace', t => {
  const { project, out } = fixture(t);
  writeFileSync(join(project, 'Packages/manifest.json'), JSON.stringify({ dependencies: {
    'org.example.external': 'file:../../ExistingGame/Packages/Source',
  } }));
  const result = inspect(project, 'Assets/Main.unity', out);
  assert.match(result.stderr, /external file dependencies/i);
  assert.equal(existsSync(join(out, 'editor.log')), false);
});

test('Editor identifies terrain clearance, duplicate meshes, ineffective lights and incomplete animation', {
  skip: !process.env.GAME_EYE_EDITOR_FIXTURE,
}, t => {
  const { project, out } = fixture(t);
  writeFileSync(join(project, 'Assets/Main.unity'), [
    '%YAML 1.1', '%TAG !u! tag:unity3d.com,2011:', '--- !u!1660057539 &9223372036854775807',
    'SceneRoots:', '  m_ObjectHideFlags: 0', '  m_Roots: []', '',
  ].join('\n'));
  writeFileSync(join(project, 'Packages/manifest.json'), JSON.stringify({ dependencies: {
    'com.unity.modules.terrain': '1.0.0', 'com.unity.modules.terrainphysics': '1.0.0',
    'com.unity.modules.physics': '1.0.0', 'com.unity.modules.animation': '1.0.0',
    'com.unity.modules.jsonserialize': '1.0.0',
  } }));
  mkdirSync(join(project, 'Assets/Editor'));
  writeFileSync(join(project, 'Assets/Editor/Fixture.cs'), `
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
[InitializeOnLoad] static class Fixture
{
    static Fixture()
    {
        EditorSceneManager.sceneOpened += (scene, mode) =>
        {
            if (scene.path != "Assets/Main.unity") return;
            var data = new TerrainData { heightmapResolution = 33, size = new Vector3(16, 1, 16) };
            Terrain.CreateTerrainGameObject(data);
            for (int i = 0; i < 2; i++)
                GameObject.CreatePrimitive(PrimitiveType.Cube).transform.position = new Vector3(4, 2, 4);
            new GameObject("Lamp").AddComponent<Light>().intensity = 0;
            new GameObject("Idle").AddComponent<Animator>();
            if (!EditorApplication.ExecuteMenuItem("Tools/Game Eye/Inspect active scene") ||
                !System.IO.Directory.Exists("GameEyeReports"))
                new GameObject("Editor menu did not export the scene");
        };
    }
}`);
  const run = inspect(project, 'Assets/Main.unity', out);
  if (run.status !== 0 && existsSync(join(out, 'editor.log'))) {
    const errors = readFileSync(join(out, 'editor.log'), 'utf8').split('\n').filter(l => /error CS|Exception:/.test(l));
    assert.fail(run.stderr + errors.slice(-3).join('\n'));
  }
  assert.equal(run.status, 0, run.stderr);
  const { summary, findings, objects, frames } = JSON.parse(readFileSync(join(out, 'editor.json'), 'utf8'));
  assert.equal(summary.objects, 5);
  assert.equal(summary.mode, 'Edit Mode');
  assert.deepEqual(frames, []);
  assert.equal(summary.terrains, 1);
  assert.equal(summary.triangles, 24);
  assert.equal(objects.filter(o => o.placementChecked).length, 2);
  assert.equal(objects.filter(o => o.hasTerrainSample && o.clearance === 1.5).length, 2);
  const ids = findings.map(f => f.id.split('/')[0]).sort();
  assert.deepEqual(ids, ['animation-controller', 'dark-light', 'duplicate-mesh', 'terrain-gap', 'terrain-gap']);
});
