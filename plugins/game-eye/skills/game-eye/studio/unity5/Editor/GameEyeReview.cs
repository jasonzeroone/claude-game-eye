#if UNITY_EDITOR
using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using UnityEditor;
using UnityEditor.Animations;
using UnityEditor.Build.Reporting;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Profiling;
using Object = UnityEngine.Object;

namespace GameEye.Unity5
{
    // All paths in the exchange are Unity asset paths. No serialized field values leave the Editor.
    [Serializable] sealed class AssetRow { public string path; public long bytes; public string[] refs; }
    [Serializable] sealed class BundleRow { public string name; public long bytes; public string[] refs; }
    [Serializable] sealed class Entry { public string address, path; }
    [Serializable] sealed class Issue
    {
        public string code, path, field, description, globalId;
        public string @object;
        public bool warning;
    }
    [Serializable] sealed class Pair { public int a,b; public bool allow2D, allow3D; }
    [Serializable] sealed class ShaderRow { public string path; public int variants; }
    [Serializable] sealed class PlayerBuild { public long bytes; public string platform, result; }
    [Serializable] sealed class MemoryRow { public long allocated, reserved, managed; public string mode, workload; }
    [Serializable] sealed class Review
    {
        public int schema=1;
        public string sample=Guid.NewGuid().ToString("N");
        public string unity=Application.unityVersion, platform=EditorUserBuildSettings.activeBuildTarget.ToString();
        public List<AssetRow> assets=new List<AssetRow>();
        public List<Issue> issues=new List<Issue>();
        public List<string> omissions=new List<string>();
        public List<Entry> entries=new List<Entry>();
        public List<BundleRow> bundles=new List<BundleRow>();
        public List<Pair> layers=new List<Pair>();
        public List<ShaderRow> shaders=new List<ShaderRow>();
        public PlayerBuild build;
        public MemoryRow memory;
        public bool addressables;
        public int components, overrides, states, objects, transitions;

        void Flag(string code,string path,string text,Object item=null,string field="",bool warning=false)
        {
            if(issues.Count>=50000)throw new InvalidOperationException("Too many Unity findings");
            issues.Add(new Issue {code=code,path=path,description=text,field=field,warning=warning,
                @object=item?item.name:"",globalId=item?GlobalObjectId.GetGlobalObjectIdSlow(item).ToString():""});
        }

        // Native checks
        void InspectPrefab(GameObject obj,string path)
        {
            if(PrefabUtility.IsPrefabAssetMissing(obj))
                Flag("prefabMissing",path,"Missing prefab source",obj);
            if(!PrefabUtility.IsOutermostPrefabInstanceRoot(obj))return;
            foreach(var change in PrefabUtility.GetPropertyModifications(obj)??Array.Empty<PropertyModification>())
            {
                overrides++;
                if(!change.target){
                    Flag("prefabOverride",path,"Override target no longer exists",obj,change.propertyPath);
                    continue;
                }
                using(var source=new SerializedObject(change.target))
                    if(string.IsNullOrEmpty(change.propertyPath)||source.FindProperty(change.propertyPath)==null)
                        Flag("prefabOverride",path,"Override field no longer exists",obj,change.propertyPath);
            }
        }

        void InspectTree(GameObject root,string path)
        {
            foreach(var tr in root.GetComponentsInChildren<Transform>(true))
            {
                var obj=tr.gameObject;
                objects++;
                InspectPrefab(obj,path);
                var count=GameObjectUtility.GetMonoBehavioursWithMissingScriptCount(obj);
                if(count>0)Flag("missingScript",path,count+" missing script slots",obj);
                foreach(var c in obj.GetComponents<Component>())
                {
                    if(!c)continue;
                    components++;
                    foreach(RequireComponent requirement in c.GetType().GetCustomAttributes(typeof(RequireComponent),true))
                        foreach(var type in new[]{requirement.m_Type0,requirement.m_Type1,requirement.m_Type2})
                            if(type!=null&&!obj.GetComponent(type))
                                Flag("requiredComponent",path,"Missing required "+type.Name,obj,c.GetType().Name);
                    using(var serialized=new SerializedObject(c))
                    {
                        var p=serialized.GetIterator();
                        bool children=true;
                        var visited=new HashSet<long>();
                        while(p.Next(children))
                        {
                            children=p.propertyType!=SerializedPropertyType.String;
                            if(p.propertyType==SerializedPropertyType.ManagedReference)
                                children=visited.Add(p.managedReferenceId);
                            if(p.propertyType==SerializedPropertyType.ObjectReference&&
                               !p.objectReferenceValue&&p.objectReferenceEntityIdValue!=EntityId.None)
                                Flag("reference",path,"Broken serialized reference",obj,c.GetType().Name+"."+p.propertyPath);
                        }
                    }
                }
            }
        }

        void InspectMachine(AnimatorStateMachine machine,string path,HashSet<AnimatorStateMachine> seen)
        {
            if(!machine||!seen.Add(machine))return;
            var all=machine.states.Select(x=>x.state).Where(x=>x).ToArray();
            states+=all.Length;
            var reachable=new HashSet<AnimatorState>();
            var queue=new Queue<AnimatorState>();
            void Mark(AnimatorState s){if(s&&reachable.Add(s))queue.Enqueue(s);}
            void Follow(AnimatorTransitionBase t){
                if(t&&!t.mute&&!t.isExit)Mark(t.destinationState);
            }
            var edges=machine.entryTransitions.Cast<AnimatorTransitionBase>().Concat(machine.anyStateTransitions)
                .Concat(all.SelectMany(s=>s.transitions));
            foreach(var edge in edges){
                transitions++;
                if(!edge||(!edge.isExit&&!edge.destinationState&&!edge.destinationStateMachine))
                    Flag("transition",path,"Animator transition has no destination",machine);
            }
            if(!machine.defaultState)Flag("defaultState",path,"Animator has no default state",machine);
            Mark(machine.defaultState);
            foreach(var t in machine.entryTransitions)Follow(t);
            foreach(var t in machine.anyStateTransitions)Follow(t);
            while(queue.Count>0)foreach(var t in queue.Dequeue().transitions)Follow(t);
            foreach(var s in all){
                if(!s.motion)Flag("motion",path,"Animator state has no motion",s,machine.name,true);
                if(!reachable.Contains(s))Flag("unreachableState",path,"No local transition from entry",s,machine.name,true);
            }
            foreach(var sub in machine.stateMachines)InspectMachine(sub.stateMachine,path,seen);
        }

        void ScanAsset(string path)
        {
            var refs=AssetDatabase.GetDependencies(path,false).Where(p=>p!=path&&IsAsset(p)).Distinct().ToArray();
            assets.Add(new AssetRow {path=path,refs=refs,bytes=new FileInfo(path).Length});
            if(path.EndsWith(".prefab")){
                var prefab=AssetDatabase.LoadAssetAtPath<GameObject>(path);
                if(prefab)InspectTree(prefab,path);
                else Flag("prefabMissing",path,"Prefab cannot be loaded");
            }
            if(path.EndsWith(".unity")){
                var scene=EditorSceneManager.OpenPreviewScene(path);
                if(!scene.IsValid()){omissions.Add("Cannot preview "+path);return;}
                try{foreach(var obj in scene.GetRootGameObjects())InspectTree(obj,path);}
                finally{EditorSceneManager.ClosePreviewScene(scene);}
            }
            if(path.EndsWith(".controller")){
                var controller=AssetDatabase.LoadAssetAtPath<AnimatorController>(path);
                if(!controller){Flag("controller",path,"Cannot load Animator Controller");return;}
                var seen=new HashSet<AnimatorStateMachine>();
                foreach(var layer in controller.layers)InspectMachine(layer.stateMachine,path,seen);
            }
            if(path.EndsWith(".shadervariants")){
                var variants=AssetDatabase.LoadAssetAtPath<ShaderVariantCollection>(path);
                if(variants)shaders.Add(new ShaderRow {path=path,variants=variants.variantCount});
                else Flag("shaderCollection",path,"Cannot load shader variant collection");
            }
        }

        static bool IsAsset(string path)
        {
            return path.StartsWith("Assets/",StringComparison.Ordinal)||path.StartsWith("Packages/",StringComparison.Ordinal);
        }

        // The package is optional. Access its public settings only if installed.
        void InspectAddresses()
        {
            var provider=Type.GetType("UnityEditor.AddressableAssets.AddressableAssetSettingsDefaultObject, Unity.Addressables.Editor");
            if(provider==null)return;
            var settings=provider.GetProperty("Settings").GetValue(null);
            if(settings==null)return;
            var names=new HashSet<string>();
            foreach(var group in (IEnumerable)settings.GetType().GetProperty("groups").GetValue(settings))
            {
                if(group==null){omissions.Add("Missing Addressables group");continue;}
                foreach(var entry in (IEnumerable)group.GetType().GetProperty("entries").GetValue(group))
                {
                    var address=(string)entry.GetType().GetProperty("address").GetValue(entry);
                    var guid=(string)entry.GetType().GetProperty("guid").GetValue(entry);
                    var path=AssetDatabase.GUIDToAssetPath(guid);
                    var groupPath=AssetDatabase.GetAssetPath(group as Object);
                    if(!IsAsset(path)||string.IsNullOrWhiteSpace(address)){
                        Flag("addressMissing",groupPath,"Addressables entry lacks an asset or key");continue;
                    }
                    if(!names.Add(address))Flag("address",path,"Duplicate Addressables key",null,address);
                    entries.Add(new Entry {path=path,address=address});
                }
            }
            addressables=true;
        }

        public static Review Capture(string workload)
        {
            var r=new Review();
            r.memory=new MemoryRow {
                allocated=Profiler.GetTotalAllocatedMemoryLong(),reserved=Profiler.GetTotalReservedMemoryLong(),
                managed=Profiler.GetMonoUsedSizeLong(),mode=EditorApplication.isPlaying?"EditorPlay":"Editor",
                workload=string.IsNullOrWhiteSpace(workload)?EditorSceneManager.GetActiveScene().path:workload
            };
            var latest=BuildReport.GetLatestReport();
            if(latest&&latest.summary.buildType==BuildType.Player)
                r.build=new PlayerBuild {bytes=(long)latest.summary.totalSize,platform=latest.summary.platform.ToString(),
                    result=latest.summary.result.ToString()};
            for(int a=0;a<32;a++)for(int b=a;b<32;b++)
                r.layers.Add(new Pair {a=a,b=b,allow2D=!Physics2D.GetIgnoreLayerCollision(a,b),
                    allow3D=!Physics.GetIgnoreLayerCollision(a,b)});
            foreach(var path in AssetDatabase.GetAllAssetPaths().Where(p=>p.StartsWith("Assets/",StringComparison.Ordinal)).OrderBy(p=>p,StringComparer.Ordinal))
            {
                if(AssetDatabase.IsValidFolder(path))continue;
                if(r.assets.Count>=50000)throw new InvalidOperationException("Unity asset limit exceeded");
                try{r.ScanAsset(path);}
                catch(Exception e){r.omissions.Add(path+" · "+e.GetType().Name);}
            }
            foreach(var name in AssetDatabase.GetAllAssetBundleNames()){
                var bundleAssets=AssetDatabase.GetAssetPathsFromAssetBundle(name);
                if(bundleAssets.Length==0)continue;
                var bytes=bundleAssets.Where(File.Exists).Sum(f=>new FileInfo(f).Length);
                r.bundles.Add(new BundleRow {name=name,bytes=bytes,refs=AssetDatabase.GetAssetBundleDependencies(name,false)});
            }
            try{r.InspectAddresses();}
            catch(Exception e){r.omissions.Add("Addressables · "+e.GetType().Name);}
            return r;
        }

        public string Save()
        {
            var folder=".eye/unity5/review-"+Guid.NewGuid().ToString("N").Substring(0,12);
            foreach(var path in new[]{".eye",".eye/unity5",folder}){
                if((Directory.CreateDirectory(path).Attributes&FileAttributes.ReparsePoint)!=0)
                    throw new IOException("Refusing linked output directory");
            }
            var name=folder+"/inspection.json";
            using(var stream=File.Open(name,FileMode.CreateNew,FileAccess.Write,FileShare.None))
            using(var writer=new StreamWriter(stream))writer.WriteLine(JsonUtility.ToJson(this));
            return name;
        }
    }
}
#endif
