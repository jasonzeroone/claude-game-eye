import {writeFileSync} from 'node:fs';
import {join} from 'node:path';

export function generate(ctx,paths,rules,artifacts){
  const assets=[...paths].filter(p=>p.startsWith('Assets/')&&/\.(prefab|unity|controller)$/.test(p));
  const count=assets.length+rules.length;
  if(count===0||count>4096)throw Error('Choose 1–4096 Unity test cases');
  const names=assets.map(p=>'  [TestCase("'+Buffer.from(p).toString('base64')+'")]').join('\n');
  const layers=rules.map(({dimension,a,b,collide},i)=>
    '  [Test] public void Layers'+i+'() { Assert.That(!Physics'+(dimension==='2D'?'2D':'')+
    '.GetIgnoreLayerCollision('+a+', '+b+'), Is.EqualTo('+collide+')); }').join('\n');
  const code=`using NUnit.Framework;
using UnityEngine;
using UnityEditor;
using UnityEditor.Animations;
using UnityEditor.SceneManagement;

public sealed class GameEyeProjectTests
{
${names}
  public void AssetIntact(string encoded)
  {
    var path = System.Text.Encoding.UTF8.GetString(System.Convert.FromBase64String(encoded));
    var asset = AssetDatabase.LoadMainAssetAtPath(path);
    Assert.That(asset != null, Is.True, path);
    if (asset is GameObject root) CheckTree(root);
    if (asset is AnimatorController animator)
      foreach (var layer in animator.layers)
        Assert.That(layer.stateMachine.defaultState != null, Is.True, path + " / " + layer.name);
    if (asset is SceneAsset)
    {
      var scene = EditorSceneManager.OpenPreviewScene(path);
      try { foreach (var obj in scene.GetRootGameObjects()) CheckTree(obj); }
      finally { EditorSceneManager.ClosePreviewScene(scene); }
    }
  }

  static void CheckTree(GameObject root)
  {
    foreach (var tr in root.GetComponentsInChildren<Transform>(true))
    {
      var obj = tr.gameObject;
      Assert.That(GameObjectUtility.GetMonoBehavioursWithMissingScriptCount(obj), Is.Zero, obj.name);
      Assert.That(PrefabUtility.IsPrefabAssetMissing(obj), Is.False, obj.name);
      foreach (var component in obj.GetComponents<Component>())
      {
        Assert.That(component != null, Is.True, obj.name);
        using (var serialized = new SerializedObject(component))
        {
          var p = serialized.GetIterator();
          bool children = true;
          var visited = new System.Collections.Generic.HashSet<long>();
          while (p.Next(children))
          {
            children = p.propertyType != SerializedPropertyType.String;
            if (p.propertyType == SerializedPropertyType.ManagedReference)
              children = visited.Add(p.managedReferenceId);
            if (p.propertyType == SerializedPropertyType.ObjectReference && p.objectReferenceValue == null)
              Assert.That(p.objectReferenceEntityIdValue, Is.EqualTo(EntityId.None), obj.name + " / " + p.propertyPath);
          }
        }
      }
    }
  }
${layers}
}
`;
  const asm={name:'GameEye.Project.Tests',includePlatforms:['Editor'],optionalUnityReferences:['TestAssemblies']};
  for(const [path,body] of [['GameEyeProjectTests.cs',code],['GameEye.Project.Tests.asmdef',JSON.stringify(asm,null,2)]]){
    writeFileSync(join(ctx.out,path),body+'\n',{flag:'wx'});
    artifacts.push({path,label:'EditMode · '+path});
  }
  return count;
}
