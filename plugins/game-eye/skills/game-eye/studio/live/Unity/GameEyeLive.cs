#if UNITY_EDITOR
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using UnityEditor;
using UnityEngine;
using UnityEngine.Profiling;
using UnityEngine.SceneManagement;
using UnityEngine.Rendering;

[InitializeOnLoad]
public static class GameEyeLive
{
    [Serializable] class Value { public string name; public float value; }
    [Serializable] class Item
    {
        public string id,name,parent,kind;
        public float[] center,size;
        public List<Value> variables=new List<Value>();
        public List<string> issues=new List<string>();
    }
    [Serializable] class Status
    {
        public string engine="Unity", session=Guid.NewGuid().ToString("N");
        public string scene, selected, fault, lastRequest, error;
        public bool disposable, playing, paused, armed, overlay, truncated;
        public long updated;
        public int frame, faultFrame=-1;
        public double frameMs,cpuMs=-1,gpuMs=-1,memoryMB;
        public float[] player;
        public List<Item> objects=new List<Item>();
    }
#pragma warning disable CS0649
    [Serializable] class Request
    {
        public string session, request, op, id;
        public long expires;
        public float x,z;
        public int frames;
        public bool jump;
    }
#pragma warning restore CS0649
    static readonly string Folder=Path.GetFullPath(Path.Combine(Application.dataPath,"../.eye/live"));
    static readonly Status State=new Status();
    static readonly FrameTiming[] Timing=new FrameTiming[1];
    static readonly Dictionary<string,GameObject> Index=new Dictionary<string,GameObject>();
    static GameEyeLivePawn pawn;
    static double next,stop;
    static string pending;
    static bool active;
    static long Now => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

    static bool Linked(string path) => (File.Exists(path)||Directory.Exists(path)) &&
        (File.GetAttributes(path)&FileAttributes.ReparsePoint)!=0;
    static bool SafePaths() => !Linked(Path.GetDirectoryName(Folder)) && !Linked(Folder) &&
        !Linked(Path.Combine(Folder,"state.json")) && !Linked(Path.Combine(Folder,"preview.png"));

    static GameEyeLive()
    {
        var args=Environment.GetCommandLineArgs();
        if (!args.Contains("-GameEyeLive")) return;
        State.disposable=args.Contains("-GameEyeDisposable");
        if(!SafePaths())return;
        Directory.CreateDirectory(Folder);
        active=true;
        EditorApplication.update+=Tick;
        EditorApplication.playModeStateChanged+=mode=>{
            State.session=Guid.NewGuid().ToString("N"); State.armed=false;
            State.fault=""; State.faultFrame=-1; pending=null;
        };
        SceneView.duringSceneGui+=Overlay;
        Application.logMessageReceived+=Observe;
    }

    static void Observe(string message,string stack,LogType type)
    {
        if (!active || !Application.isPlaying || (type!=LogType.Exception && type!=LogType.Error && type!=LogType.Assert)) return;
        State.fault=type.ToString();
        State.faultFrame=Time.frameCount;
        if (State.armed && State.disposable) EditorApplication.isPaused=true;
        next=0;
    }
    static void Overlay(SceneView view)
    {
        if (!State.overlay) return;
        Handles.BeginGUI();
        GUI.Box(new Rect(10,10,350,50),"Game Eye | "+State.frameMs.ToString("0.00")+" ms | "+
            State.memoryMB.ToString("0")+" MiB\n"+State.scene+" · "+State.objects.Count+" objects · "+State.fault);
        Handles.EndGUI();
        foreach (Item item in State.objects)
        {
            if (item.issues.Count==0 && item.id!=State.selected) continue;
            Handles.color=item.issues.Count>0 ? Color.red : Color.cyan;
            Handles.DrawWireCube(Point(item.center),Point(item.size));
        }
    }
    static Vector3 Point(float[] p)=>new Vector3(p[0],p[1],p[2]);
    static float[] Array3(Vector3 p)=>new[]{p.x,p.y,p.z};
    static string Id(GameObject go)=>go ? go.GetHashCode().ToString() : "";

    static Item Describe(GameObject go)
    {
        var tr=go.transform;
        Renderer renderer=go.GetComponent<Renderer>();
        Bounds bounds=renderer ? renderer.bounds : new Bounds(tr.position,Vector3.zero);
        var item=new Item {id=Id(go),name=go.name,kind=renderer?renderer.GetType().Name:"GameObject",
            parent=tr.parent ? Id(tr.parent.gameObject) : "",center=Array3(bounds.center),size=Array3(bounds.size)};
        item.variables.Add(new Value{name="active",value=go.activeInHierarchy ? 1:0});
        item.variables.Add(new Value{name="children",value=tr.childCount});
        var body=go.GetComponent<Rigidbody>();
        if(body) item.variables.Add(new Value{name="speedMps",value=body.linearVelocity.magnitude});
        if(renderer && renderer.sharedMaterials.Any(m=>!m))item.issues.Add("Missing material");
        if(Mathf.Abs(tr.lossyScale.x*tr.lossyScale.y*tr.lossyScale.z)<.000001f)item.issues.Add("Scale is nearly zero");
        foreach(var behaviour in go.GetComponents<MonoBehaviour>())
        {
            if(!behaviour){item.issues.Add("Missing script");continue;}
            if(go!=Selection.activeGameObject && !go.GetComponent<GameEyeLivePawn>())continue;
            var data=new SerializedObject(behaviour);
            foreach(var key in new[]{"health","hp","mana","ammo","stamina","score","metresPerSecond"})
            {
                var p=data.FindProperty(key);
                if(p==null)continue;
                if(p.propertyType==SerializedPropertyType.Float)item.variables.Add(new Value{name=key,value=p.floatValue});
                if(p.propertyType==SerializedPropertyType.Integer)item.variables.Add(new Value{name=key,value=p.intValue});
            }
        }
        return item;
    }

    static void Publish()
    {
        State.frame=Time.frameCount; State.scene=SceneManager.GetActiveScene().name;
        State.playing=Application.isPlaying; State.paused=EditorApplication.isPaused;
        State.frameMs=Application.isPlaying ? Time.unscaledDeltaTime*1000d : -1;
        State.cpuMs=State.gpuMs=-1;
        if (Application.isPlaying && SystemInfo.graphicsDeviceType!=GraphicsDeviceType.Null)
        {
            FrameTimingManager.CaptureFrameTimings();
            if(FrameTimingManager.GetLatestTimings(1,Timing)>0)
            {
                var cpu=Timing[0].cpuMainThreadFrameTime-Timing[0].cpuMainThreadPresentWaitTime;
                if(cpu>0)State.cpuMs=cpu;
                if(Timing[0].gpuFrameTime>0)State.gpuMs=Timing[0].gpuFrameTime;
            }
        }
        State.selected=Id(Selection.activeGameObject);
        State.memoryMB=Profiler.GetTotalAllocatedMemoryLong()/1048576d;
        State.player=pawn?Array3(pawn.transform.position):null;
        Index.Clear();State.objects.Clear();
        var queue=new Queue<Transform>();
        for(int n=0;n<SceneManager.sceneCount;n++){
            var scene=SceneManager.GetSceneAt(n);
            if(!scene.isLoaded)continue;
            foreach(var top in scene.GetRootGameObjects())queue.Enqueue(top.transform);
        }
        while(queue.Count>0 && State.objects.Count<512)
        {
            var tr=queue.Dequeue();
            foreach(Transform child in tr)queue.Enqueue(child);
            if((tr.gameObject.hideFlags&HideFlags.HideInHierarchy)!=0)continue;
            Index.Add(Id(tr.gameObject),tr.gameObject);
            State.objects.Add(Describe(tr.gameObject));
        }
        State.truncated=queue.Count>0;
        State.updated=Now;
        var path=Path.Combine(Folder,"state.json");
        var tmp=Path.Combine(Folder,State.session+".tmp");
        using(var stream=new FileStream(tmp,FileMode.CreateNew,FileAccess.Write))
        using(var writer=new StreamWriter(stream))writer.Write(JsonUtility.ToJson(State));
        try {
            if(File.Exists(path))File.Replace(tmp,path,null);else File.Move(tmp,path);
        } finally { if(File.Exists(tmp))File.Delete(tmp); }
        if(State.overlay)SceneView.RepaintAll();
    }

    static void Capture()
    {
        var camera=Camera.main;
        if(!camera || GraphicsSettings.currentRenderPipeline!=null)
        {
            if(Application.isBatchMode)State.error="Batch capture needs a built-in pipeline camera";
            else ScreenCapture.CaptureScreenshot(Path.Combine(Folder,"preview.png"));
            return;
        }
        var previous=RenderTexture.active;
        var target=camera.targetTexture;
        var surface=RenderTexture.GetTemporary(960,540,24,RenderTextureFormat.ARGB32);
        var image=new Texture2D(960,540,TextureFormat.RGB24,false);
        try
        {
            camera.targetTexture=surface;
            camera.Render();
            RenderTexture.active=surface;
            image.ReadPixels(new Rect(0,0,960,540),0,0);
            image.Apply();
            var tmp=Path.Combine(Folder,State.session+".png");
            var path=Path.Combine(Folder,"preview.png");
            using(var stream=new FileStream(tmp,FileMode.CreateNew,FileAccess.Write))
            {
                byte[] png=image.EncodeToPNG();
                stream.Write(png,0,png.Length);
            }
            if(File.Exists(path))File.Replace(tmp,path,null);else File.Move(tmp,path);
        }
        finally
        {
            camera.targetTexture=target;
            RenderTexture.active=previous;
            RenderTexture.ReleaseTemporary(surface);
            UnityEngine.Object.DestroyImmediate(image);
        }
    }
    static void Receive()
    {
        var inbox=Path.Combine(Folder,"command.json");
        var file=new FileInfo(inbox);
        if(!State.disposable || !file.Exists || file.Length>4096 || (file.Attributes&FileAttributes.ReparsePoint)!=0)return;
        var json=File.ReadAllText(inbox);
        File.Delete(inbox);
        Request req;
        try {req=JsonUtility.FromJson<Request>(json);} catch(ArgumentException){return;}
        if(req==null || req.session!=State.session || req.request==State.lastRequest ||
           !Guid.TryParseExact(req.request,"N",out _) || req.expires<Now || req.expires>Now+5000)return;
        State.lastRequest=req.request;State.error="";
        switch(req.op)
        {
            case "select":
                if(req.id!=null && Index.TryGetValue(req.id,out var go) && go){
                    Selection.activeGameObject=go;
                    if(!Application.isBatchMode) EditorGUIUtility.PingObject(go);
                }else State.error="Object unavailable";
                break;
            case "pause": case "resume":
                if(Application.isPlaying)EditorApplication.isPaused=req.op=="pause";
                else State.error="Play Mode required";
                break;
            case "overlayOn": case "overlayOff":
                State.overlay=req.op=="overlayOn";SceneView.RepaintAll();break;
            case "arm": case "disarm": State.armed=req.op=="arm";break;
            case "capture":
                if(!Application.isPlaying || SystemInfo.graphicsDeviceType==GraphicsDeviceType.Null)
                    State.error="Rendered Play Mode required";
                else Capture();
                break;
            case "step":
                if(!Application.isPlaying || EditorApplication.isPaused || !pawn || req.frames<1 || req.frames>60 ||
                    !(Mathf.Abs(req.x)<=1 && Mathf.Abs(req.z)<=1))State.error="Movement unavailable";
                else {
                    pawn.Drive(new Vector3(req.x,0,req.z),req.frames,req.jump);
                    pending=req.request;State.lastRequest="";stop=EditorApplication.timeSinceStartup+4;
                }
                break;
            default: State.error="Unsupported command";break;
        }
    }
    static void Tick()
    {
        if(!active || EditorApplication.isCompiling || EditorApplication.isUpdating || EditorApplication.timeSinceStartup<next)return;
        next=EditorApplication.timeSinceStartup+.18;
        try
        {
            if(!SafePaths()){active=false;return;}
            if(pending!=null)
            {
                if(!pawn || pawn.interrupted || EditorApplication.timeSinceStartup>stop || EditorApplication.isPaused)
                {
                    if(pawn)pawn.Drive(Vector3.zero,0,false);
                    State.error="Movement interrupted or unsupported";
                }
                else if(pawn.remaining>0){Publish();return;}
                State.lastRequest=pending;pending=null;
            }
            else {
                if(!pawn)pawn=UnityEngine.Object.FindAnyObjectByType<GameEyeLivePawn>();
                Receive();
            }
            Publish();
        }
        catch(IOException) { } // Retry publication on the next heartbeat.
        catch(UnauthorizedAccessException) {active=false;}
    }
}
#endif
