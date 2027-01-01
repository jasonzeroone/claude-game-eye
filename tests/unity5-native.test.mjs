import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,readdirSync,copyFileSync,existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join,basename} from 'node:path';
import {spawnSync} from 'node:child_process';
import {workspaceContext} from '../plugins/game-eye/skills/game-eye/studio/context.mjs';
import {analyze} from '../plugins/game-eye/skills/game-eye/studio/unity5/index.mjs';

const moduleDir=fileURLToPath(new URL('../plugins/game-eye/skills/game-eye/studio/unity5/',import.meta.url));
const unity=process.env.GAME_EYE_UNITY5;
test('real Unity exports a preview scene, selects an Animator finding, and executes generated tests in EditMode',
  {skip:!unity,timeout:660000},()=>{
  const project=workspaceContext(process.cwd());
  const root=mkdtempSync(join(project.directory('.eye/Unity5',true),'lab-'));
  console.log('Game Eye Unity project',basename(root));
  for(const dir of ['ProjectSettings','Packages','Assets/Editor'])mkdirSync(join(root,dir),{recursive:true});
  const dependencies=Object.fromEntries(['animation','physics','physics2d','jsonserialize','uielements','imgui']
    .map(s=>['com.unity.modules.'+s,'1.0.0']));
  dependencies['com.unity.test-framework']='1.9.0';
  writeFileSync(join(root,'ProjectSettings/ProjectVersion.txt'),'m_EditorVersion: 6000.7.0f1\n');
  writeFileSync(join(root,'Packages/manifest.json'),JSON.stringify({dependencies}));
  for(const name of readdirSync(join(moduleDir,'Editor')).filter(n=>n.endsWith('.cs')))
    copyFileSync(join(moduleDir,'Editor',name),join(root,'Assets/Editor',name));
  writeFileSync(join(root,'Assets/Destination.cs'),'public class Destination : UnityEngine.MonoBehaviour { public UnityEngine.Object next; }');
  writeFileSync(join(root,'Assets/Editor/ReviewFixture.cs'), `
using System;
using System.IO;
using System.Linq;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEditor.Animations;
using UnityEngine;
using UnityEngine.UIElements;
using GameEye.Unity5;
public static class ReviewFixture
{
    public static void Build()
    {
        var scene=EditorSceneManager.NewScene(NewSceneSetup.EmptyScene,NewSceneMode.Single);
        EditorSceneManager.SaveScene(scene,"Assets/Next.unity");
        scene=EditorSceneManager.NewScene(NewSceneSetup.EmptyScene,NewSceneMode.Single);
        new GameObject("Portal").AddComponent<Destination>().next=AssetDatabase.LoadAssetAtPath<SceneAsset>("Assets/Next.unity");
        var gate=new GameObject("Gate");
        gate.AddComponent<BoxCollider>();
        gate.AddComponent<BoxCollider2D>();
        var controller=AnimatorController.CreateAnimatorControllerAtPath("Assets/Pose.controller");
        var graph=controller.layers[0].stateMachine;
        graph.defaultState=graph.AddState("Idle");
        graph.AddState("Unreachable");
        gate.AddComponent<Animator>().runtimeAnimatorController=controller;
        var prefab=PrefabUtility.SaveAsPrefabAssetAndConnect(gate,"Assets/Gate.prefab",InteractionMode.AutomatedAction);
        gate.transform.localScale=new Vector3(2,1,1);
        PrefabUtility.RecordPrefabInstancePropertyModifications(gate.transform);
        EditorSceneManager.SaveScene(scene,"Assets/Intro.unity");
        AssetDatabase.CreateAsset(new ShaderVariantCollection(),"Assets/FX.shadervariants");
        AssetImporter.GetAtPath("Assets/Gate.prefab").assetBundleName="doors";
        AssetDatabase.SaveAssets();
        var panel=ScriptableObject.CreateInstance<GameEyePanel>();
        panel.CreateGUI();
        var file=panel.Review();
        if(panel.rootVisualElement.Q<Button>("locate")==null)throw new Exception("No interactive finding");
        Selection.activeObject=null;
        panel.Locate(0);
        if(!Selection.activeObject)throw new Exception("Selection failed");
        File.WriteAllText("result.txt",file);
        UnityEngine.Object.DestroyImmediate(panel);
    }
}
`);
  const run=(args,log)=>{
    const result=spawnSync(unity,['-batchmode','-nographics','-projectPath',root,'-logFile',join(root,log),...args],
      {cwd:root,windowsHide:true,timeout:290000,encoding:'utf8'});
    const text=existsSync(join(root,log))?readFileSync(join(root,log),'utf8'):'';
    const errors=text.split('\n').filter(line=>/error CS|Exception:|error:|failed to resolve/i.test(line));
    assert.equal(result.status,0,result.error?.message||errors.slice(-8).join('\n')||text.slice(-1000));
    assert.equal(text.includes('error CS'),false,errors.slice(-5).join('\n'));
  };
  run(['-quit','-executeMethod','ReviewFixture.Build'],'capture.log');
  const capture=readFileSync(join(root,'result.txt'),'utf8').trim();
  const ctx=workspaceContext(root);
  const config={capture,generateTests:true,collisions:[{a:0,b:0,dimension:'2D',collide:true},{a:0,b:0,dimension:'3D',collide:true}]};
  const report=analyze(config,{...ctx,out:ctx.directory('.eye/generated',true)});
  assert.equal(report.summary.prefabs,1);
  assert.equal(report.summary.scenes,2);
  assert.ok(report.graph.scenes.some(e=>e.from==='Assets/Intro.unity'&&e.to==='Assets/Next.unity'));
  assert.equal(report.summary.states,2);
  assert.ok(report.summary.overrides>0);
  assert.equal(report.summary.collisionPairs,528);
  assert.equal(report.summary.bundles,1);
  assert.ok(report.summary.allocatedBytes>0);
  assert.equal(report.summary.skipped,0);
  assert.ok(report.findings.some(f=>f.id.startsWith('unreachableState.')));
  assert.ok(!report.findings.some(f=>f.severity==='error'),JSON.stringify(report.findings));
  assert.ok(report.graph.assets.find(r=>r.path==='Assets/Intro.unity').refs.includes('Assets/Gate.prefab'));
  const tests=ctx.directory('Assets/GameEyeTests',true);
  for(const a of report.artifacts.filter(x=>/\.(cs|asmdef)$/.test(x.path)))
    copyFileSync(ctx.resolveFile('.eye/generated/'+a.path),join(tests,a.path));
  writeFileSync(join(root,'game-eye.json'),JSON.stringify({name:'Unity 5.x editor test',modules:{unity5:config}}));
  run(['-runTests','-testPlatform','EditMode','-testFilter','GameEyeProjectTests','-testResults',join(root,'results.xml')],'tests.log');
  const xml=readFileSync(join(root,'results.xml'),'utf8');
  assert.match(xml,/test-run [^>]*result="Passed"/);
  assert.match(xml,new RegExp('passed="'+report.summary.generatedTests+'"'));
  console.log('Unity output',capture,report.summary);
});
