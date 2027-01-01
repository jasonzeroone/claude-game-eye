import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, copyFileSync, existsSync, readdirSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { analyze } from '../plugins/game-eye/skills/game-eye/studio/analysis/index.mjs';

test('Unity profiles the world motion of a moving test actor over 120 Play Mode frames',
  {skip:!process.env.GAME_EYE_MOTION_FIXTURE}, async t=>{
    const root=mkdtempSync(join(tmpdir(),'game-eye-animation-'));
    t.after(()=>rm(root,{recursive:true,force:true,maxRetries:9,retryDelay:250}));
    const project=join(root,'Fixture');
    for (const folder of ['Assets/Editor','ProjectSettings','Packages'])
      mkdirSync(join(project,folder),{recursive:true});
    writeFileSync(join(project,'GameEye.scene'),'');
    writeFileSync(join(project,'ProjectSettings/ProjectVersion.txt'),'m_EditorVersion: 6000.7.0f1\n');
    const dependencies=Object.fromEntries(['animation','jsonserialize','terrain','terrainphysics','physics']
      .map(module=>['com.unity.modules.'+module,'1.0.0']));
    writeFileSync(join(project,'Packages/manifest.json'),JSON.stringify({dependencies}));
    copyFileSync(new URL('../plugins/game-eye/skills/game-eye/unity/editor/GameEyeInspection.cs',import.meta.url),
      join(project,'Assets/Editor/GameEyeInspection.cs'));
    writeFileSync(join(project,'Assets/Editor/GameEyeMotionTest.cs'),`
using System.IO;
using UnityEditor;
using UnityEngine;
[InitializeOnLoad] public static class GameEyeMotionTest
{
    const string Key="GameEye.MotionFixture";
    static GameObject actor;
    static int count;
    static readonly System.Diagnostics.Stopwatch Watch = System.Diagnostics.Stopwatch.StartNew();
    static GameEyeMotionTest() { EditorApplication.update += Sample; }
    public static void Start() {
        SessionState.SetBool(Key,true);
        EditorApplication.isPlaying=true;
    }
    static void Sample() {
        if (!SessionState.GetBool(Key,false)) return;
        if (Watch.Elapsed.TotalSeconds>60) { EditorApplication.Exit(2); return; }
        if (!Application.isPlaying || !EditorApplication.isPlaying || Time.frameCount<10) return;
        if (!actor) {
            actor=new GameObject("Walker");
            actor.AddComponent<Animator>();
            var camera = Camera.main;
            if (!camera) camera = new GameObject("Camera") { tag = "MainCamera" }.AddComponent<Camera>();
            camera.transform.position = new Vector3(5, 3, 9);
            var cube = GameObject.CreatePrimitive(PrimitiveType.Cube);
            cube.GetComponent<MeshRenderer>().sharedMaterial = null;
            if (!EditorApplication.ExecuteMenuItem("Tools/Game Eye/Profile 120 Play Mode frames"))
                EditorApplication.Exit(3);
        }
        actor.transform.position=new Vector3(++count*.01f,0,0);
        if (Directory.Exists("GameEyeReports") && Directory.GetFiles("GameEyeReports","*.json").Length>0) {
            SessionState.SetBool(Key,false);
            EditorApplication.Exit(0);
        }
    }
}`);
    // CLI open --wait is unavailable on Windows. Use an explicit test Editor here.
    const executable=process.env.GAME_EYE_MOTION_FIXTURE;
    const cmd=spawnSync(executable,['-projectPath',project,'-batchmode','-nographics',
      '-executeMethod','GameEyeMotionTest.Start','-logFile',join(project,'Motion.log')],
      {cwd:project,timeout:240000,encoding:'utf8',windowsHide:true});
    const log=join(project,'Motion.log');
    const messages=existsSync(log)?readFileSync(log,'utf8').split('\n').filter(l=>/error CS|Error|Exception|Game Eye report/.test(l)).slice(-5).join('\n'):'';
    assert.equal(cmd.status,0,cmd.stderr+cmd.stdout+messages);
    const data=join(project,'GameEyeReports');
    assert.ok(existsSync(data),messages+cmd.stdout);
    const file=readdirSync(data).find(s=>s.endsWith('.json'));
    const report=JSON.parse(readFileSync(join(data,file)));
    assert.equal(report.frames.length,120);
    assert.deepEqual(report.frames[0].cameraPosition,{x:5,y:3,z:9});
    for (const metric of ['cpuMs','gpuMs','textureMB'])
      assert.ok(report.frames.every(frame=>frame[metric]===-1||frame[metric]>=0),metric);
    assert.equal(report.animations[0].poses?.length,120);
    assert.ok(report.animations[0].poses[119].position.x>report.animations[0].poses[0].position.x);
    const analysis=await analyze({editor:file},{root:data,out:root,resolveFile:f=>join(data,f)});
    assert.equal(analysis.summary.characters,1);
    assert.ok(analysis.artifacts.some(a=>a.path==='frame-times.svg'));
    assert.ok(analysis.findings.some(f=>f.id.startsWith('world.material.Cube')));
    assert.equal(analysis.measurements.characters[0].samples,120);
    assert.ok(analysis.measurements.characters[0].distance>1);
  });
