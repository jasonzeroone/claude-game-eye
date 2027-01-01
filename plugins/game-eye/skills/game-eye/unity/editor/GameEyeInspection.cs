#if UNITY_EDITOR
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using Unity.Profiling;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Profiling;
using UnityEngine.SceneManagement;

// Only loaded in Game Eye's disposable project copy.
public static class GameEyeInspection
{
    [Serializable] sealed class Summary
    {
        public string scene, unityVersion = Application.unityVersion;
        public string mode = Application.isPlaying ? "Play Mode" : "Edit Mode";
        public int objects, cameras, lights, terrains, animators, profiledFrames;
        public long triangles;
        public double inspectionMs, editorAllocatedMB, p95FrameMs = -1, peakMemoryMB = -1;
    }
    [Serializable] sealed class Finding { public string id, title, detail, severity; }
    [Serializable] sealed class Item
    {
        public string path;
        public string[] components;
        public bool active, hasTerrainSample, placementChecked, rendererEnabled, materialMissing;
        public int lodCount;
        public float clearance;
        public string terrain, mesh;
        public long triangles;
        public Vector3 boundsCenter, boundsSize;
        public Vector3 position;
    }
    [Serializable] sealed class Lens
    {
        public string path;
        public bool enabled, orthographic;
        public float nearClip, farClip, fieldOfView, orthographicSize;
        public Vector3 forward;
    }
    [Serializable] sealed class Lamp
    {
        public string path, type, shadows;
        public bool enabled;
        public float intensity, range;
        public Color color;
    }
    [Serializable] sealed class Motion
    {
        public string path, controller;
        public bool enabled, rootMotion;
        public float speed;
        public int samples, transitions, advances;
        [NonSerialized] public Animator actor;
        [NonSerialized] public AnimatorStateInfo previous;
        public List<Clip> clips = new List<Clip>();
        public List<PoseSample> poses = new List<PoseSample>();
    }
    [Serializable] sealed class FootSample
    {
        public string id;
        public Vector3 point, normal, up;
        public bool planted;
        public float groundY;
    }
    [Serializable] sealed class PoseSample
    {
        public int frame, state;
        public double timeMs;
        public Vector3 position, rootDelta;
        public bool hasState, hasRootDelta, inTransition;
        public List<FootSample> feet = new List<FootSample>();
    }
    [Serializable] sealed class Clip
    {
        public string name;
        public float duration, sampleRate;
        public bool loop;
        public int unboundPaths;
    }
    [Serializable] sealed class Frame
    {
        public int number;
        public float frameMs;
        public double allocatedMB, textureMB = -1, cpuMs = -1, gpuMs = -1;
        public bool hasCamera;
        public Vector3 cameraPosition;
        public long drawCalls, triangles, gcBytes;
    }
    [Serializable] sealed class Report
    {
        public Summary summary = new Summary();
        public List<Finding> findings = new List<Finding>();
        public List<Item> objects = new List<Item>();
        public List<Lens> cameras = new List<Lens>();
        public List<Lamp> lights = new List<Lamp>();
        public List<Motion> animations = new List<Motion>();
        public List<Frame> frames = new List<Frame>();
        public string ambientMode = RenderSettings.ambientMode.ToString();
        public float ambientIntensity = RenderSettings.ambientIntensity;
        public void Warn(string code, string path, string title, string detail) =>
            findings.Add(new Finding { id = code + "/" + path, title = title, severity = "warning",
                detail = path + " — " + detail });
    }

    static string PathOf(Transform t)
    {
        var segments = new Stack<string>();
        for (; t; t = t.parent)
            segments.Push(t.name.Replace("%", "%25").Replace("/", "%2F") + "[" + t.GetSiblingIndex() + "]");
        return string.Join("/", segments);
    }

    static void Animation(Report report, Animator animator, string path)
    {
        var controller = animator.runtimeAnimatorController;
        var motion = new Motion { actor = animator, path = path, controller = controller ? controller.name : null,
            enabled = animator.isActiveAndEnabled, speed = animator.speed, rootMotion = animator.applyRootMotion };
        report.animations.Add(motion);
        if (!controller)
        {
            if (motion.enabled) report.Warn("animation-controller", path, "Animator has no controller",
                "Check whether a controller or Playable is assigned at runtime.");
            return;
        }
        if (motion.enabled && motion.speed == 0)
            report.Warn("animation-speed", path, "Animation speed is zero", "Check whether this pause is intentional.");
        foreach (var clip in controller.animationClips.Where(c => c).Distinct())
        {
            var bindings = AnimationUtility.GetCurveBindings(clip)
                .Concat(AnimationUtility.GetObjectReferenceCurveBindings(clip));
            int missing = bindings.Select(b => b.path).Where(p => !string.IsNullOrEmpty(p))
                .Distinct().Count(p => !animator.transform.Find(p));
            motion.clips.Add(new Clip { name = clip.name, duration = clip.length, sampleRate = clip.frameRate,
                loop = clip.isLooping, unboundPaths = missing });
            if (missing > 0 || clip.length <= 0)
                report.Warn("animation-clip", path + "/" + clip.name + "[" + motion.clips.Count + "]",
                    "Review animation clip", $"{missing} missing transform paths, duration {clip.length:0.###} s.");
        }
    }

    static void Geometry(Report report, Item item, Renderer renderer, Mesh mesh, Terrain[] terrains,
        Dictionary<(Mesh, Matrix4x4), string> placements)
    {
        item.mesh = mesh.name;
        var bounds = renderer.bounds;
        item.boundsCenter = bounds.center;
        item.boundsSize = bounds.size;
        for (int i = 0; i < mesh.subMeshCount; i++)
            if (mesh.GetTopology(i) == MeshTopology.Triangles) item.triangles += mesh.GetIndexCount(i) / 3;
        if (!item.active || !renderer.enabled || renderer.forceRenderingOff) return;
        item.rendererEnabled = true;
        var materials = renderer.sharedMaterials;
        item.materialMissing = materials.Length == 0 || materials.Any(m => !m || !m.shader);
        var levels = renderer.GetComponentInParent<LODGroup>();
        item.lodCount = levels && levels.enabled ? levels.lodCount : 1;
        report.summary.triangles += item.triangles;
        if (renderer is MeshRenderer)
        {
            item.placementChecked = true;
            var key = (mesh, renderer.localToWorldMatrix);
            if (placements.TryGetValue(key, out var other))
                report.Warn("duplicate-mesh", item.path, "Coincident meshes",
                    "The same mesh occupies the same transform as " + other + ". Check for flicker.");
            else placements.Add(key, item.path);
        }
        foreach (var terrain in terrains)
        {
            var data = terrain.terrainData;
            if (!terrain.isActiveAndEnabled || !data) continue;
            var local = bounds.center - terrain.transform.position;
            if (local.x < 0 || local.z < 0 || local.x >= data.size.x || local.z >= data.size.z) continue;
            int res = data.holesResolution;
            if (res > 0 && data.IsHole(Mathf.Min(res - 1, (int)(local.x * res / data.size.x)),
                Mathf.Min(res - 1, (int)(local.z * res / data.size.z)))) continue;
            item.terrain = PathOf(terrain.transform);
            item.hasTerrainSample = true;
            item.clearance = bounds.min.y - (terrain.SampleHeight(bounds.center) + terrain.transform.position.y);
            if (Mathf.Abs(item.clearance) > 0.1f)
                report.Warn(item.clearance > 0 ? "terrain-gap" : "terrain-buried", item.path,
                    item.clearance > 0 ? "Possible gap above terrain" : "Possible terrain intersection",
                    $"Bounds base minus terrain height at center is {item.clearance:0.###} world units. Review intended placement.");
            break;
        }
    }

    static Report Inspect(Scene scene)
    {
        var duration = Stopwatch.StartNew();
        var report = new Report();
        var s = report.summary;
        s.scene = scene.path;
        var roots = scene.GetRootGameObjects();
        var terrains = roots.SelectMany(r => r.GetComponentsInChildren<Terrain>(true)).ToArray();
        var placements = new Dictionary<(Mesh, Matrix4x4), string>();
        foreach (var root in roots)
        foreach (var t in root.GetComponentsInChildren<Transform>(true))
        {
            var path = PathOf(t);
            var item = new Item { path = path, position = t.position, active = t.gameObject.activeInHierarchy,
                components = t.GetComponents<Component>().Select(c => c ? c.GetType().FullName : "(missing)").ToArray() };
            report.objects.Add(item);
            if (item.components.Contains("(missing)"))
                report.findings.Add(new Finding { id = "missing-script/" + path, severity = "error",
                    title = "Missing component", detail = path + " has a missing script reference." });
            if (t.TryGetComponent<Camera>(out var camera))
                report.cameras.Add(new Lens { path = path, enabled = camera.isActiveAndEnabled,
                    orthographic = camera.orthographic, nearClip = camera.nearClipPlane, farClip = camera.farClipPlane,
                    fieldOfView = camera.fieldOfView, orthographicSize = camera.orthographicSize, forward = t.forward });
            if (t.TryGetComponent<Light>(out var light))
            {
                report.lights.Add(new Lamp { path = path, enabled = light.isActiveAndEnabled,
                    type = light.type.ToString(), shadows = light.shadows.ToString(),
                    intensity = light.intensity, range = light.range, color = light.color });
                if (light.isActiveAndEnabled && (light.intensity <= 0 || light.color.maxColorComponent <= 0 ||
                    light.cullingMask == 0))
                    report.Warn("dark-light", path, "Light has no direct effect",
                        "Check intensity, colour and included layers.");
            }
            if (t.TryGetComponent<Animator>(out var animator)) Animation(report, animator, path);
            if (t.TryGetComponent<MeshRenderer>(out var renderer) &&
                t.TryGetComponent<MeshFilter>(out var filter) && filter.sharedMesh)
                Geometry(report, item, renderer, filter.sharedMesh, terrains, placements);
            else if (t.TryGetComponent<SkinnedMeshRenderer>(out var skin) && skin.sharedMesh)
                Geometry(report, item, skin, skin.sharedMesh, terrains, placements);
        }
        s.objects = report.objects.Count;
        s.cameras = report.cameras.Count;
        s.lights = report.lights.Count;
        s.terrains = terrains.Length;
        s.animators = report.animations.Count;
        s.inspectionMs = duration.Elapsed.TotalMilliseconds;
        s.editorAllocatedMB = Profiler.GetTotalAllocatedMemoryLong() / 1048576.0;
        return report;
    }

    const string Capture = "Tools/Game Eye/Inspect active scene";
    const string Sample = "Tools/Game Eye/Profile 120 Play Mode frames";
    static Report profile;
    static int lastFrame;
    static ProfilerRecorder draws, triangles, gc;
    static readonly FrameTiming[] timings = new FrameTiming[1];
    static ulong previousTiming;

    static void Save(Report report)
    {
        Directory.CreateDirectory("GameEyeReports");
        var path = "GameEyeReports/" + DateTime.UtcNow.ToString("yyyyMMdd-HHmmss-fffffff") + ".json";
        File.WriteAllText(path, JsonUtility.ToJson(report, true));
        UnityEngine.Debug.Log("Game Eye report " + Path.GetFullPath(path));
    }

    [MenuItem(Capture, true)] static bool IsCopy() => File.Exists("GameEye.scene");
    [MenuItem(Capture)] static void CaptureScene()
    {
        if (IsCopy()) Save(Inspect(SceneManager.GetActiveScene()));
    }

    [MenuItem(Sample, true)] static bool CanSample() =>
        IsCopy() && Application.isPlaying && !EditorApplication.isPaused && profile == null;

    [MenuItem(Sample)] static void StartSampling()
    {
        if (!CanSample()) return;
        profile = Inspect(SceneManager.GetActiveScene());
        lastFrame = Time.frameCount;
        previousTiming = 0;
        try
        {
            draws = ProfilerRecorder.StartNew(ProfilerCategory.Render, "Draw Calls Count");
            triangles = ProfilerRecorder.StartNew(ProfilerCategory.Render, "Triangles Count");
            gc = ProfilerRecorder.StartNew(ProfilerCategory.Memory, "GC Allocated In Frame");
            EditorApplication.update += Tick;
            EditorApplication.playModeStateChanged += OnModeChange;
            AssemblyReloadEvents.beforeAssemblyReload += StopSampling;
        }
        catch { StopSampling(); throw; }
    }

    static void OnModeChange(PlayModeStateChange state)
    {
        if (state == PlayModeStateChange.ExitingPlayMode) StopSampling();
    }

    static void StopSampling()
    {
        EditorApplication.update -= Tick;
        EditorApplication.playModeStateChanged -= OnModeChange;
        AssemblyReloadEvents.beforeAssemblyReload -= StopSampling;
        if (draws.Valid) draws.Dispose();
        if (triangles.Valid) triangles.Dispose();
        if (gc.Valid) gc.Dispose();
        profile = null;
    }

    static long Last(ProfilerRecorder counter) => counter.Valid && counter.Count > 0 ? counter.LastValue : -1;

    static void CaptureFoot(PoseSample pose, Animator actor, HumanBodyBones bone, string id, float soleHeight)
    {
#if ENABLE_PHYSICS
        var joint = actor.GetBoneTransform(bone);
        if (!joint) return;
        var point = joint.position - Vector3.up * soleHeight;
        var physics = actor.gameObject.scene.GetPhysicsScene();
        if (!physics.Raycast(point + Vector3.up * .3f, Vector3.down, out var hit, 1.1f,
            Physics.DefaultRaycastLayers, QueryTriggerInteraction.Ignore) ||
            hit.transform.IsChildOf(actor.transform)) return;
        pose.feet.Add(new FootSample {
            id = id, point = point, up = joint.up, groundY = hit.point.y, normal = hit.normal,
            planted = point.y - hit.point.y <= .04f
        });
#endif
    }

    static void Tick()
    {
        if (!Application.isPlaying || profile.summary.scene != SceneManager.GetActiveScene().path)
        {
            StopSampling();
            return;
        }
        if (EditorApplication.isPaused || Time.frameCount == lastFrame) return;
        lastFrame = Time.frameCount;
        var frame = new Frame { number = lastFrame, frameMs = 1000 * Time.unscaledDeltaTime,
            allocatedMB = Profiler.GetTotalAllocatedMemoryLong() / 1048576.0,
            drawCalls = Last(draws), triangles = Last(triangles), gcBytes = Last(gc) };
        var camera = Camera.main;
        if (camera)
        {
            frame.hasCamera = true;
            frame.cameraPosition = camera.transform.position;
        }
        var textureBytes = Texture.currentTextureMemory;
        if (textureBytes > 0) frame.textureMB = textureBytes / 1048576.0;
        if (FrameTimingManager.IsFeatureEnabled())
        {
            FrameTimingManager.CaptureFrameTimings();
            if (FrameTimingManager.GetLatestTimings(1, timings) > 0 &&
                timings[0].frameStartTimestamp > previousTiming)
            {
                previousTiming = timings[0].frameStartTimestamp;
                var cpu = timings[0].cpuMainThreadFrameTime - timings[0].cpuMainThreadPresentWaitTime;
                if (cpu > 0) frame.cpuMs = cpu;
                if (timings[0].gpuFrameTime > 0) frame.gpuMs = timings[0].gpuFrameTime;
            }
        }
        profile.frames.Add(frame);
        foreach (var motion in profile.animations)
        {
            var a = motion.actor;
            if (!a || !a.isActiveAndEnabled) continue;
            var pose = new PoseSample {
                timeMs = Time.unscaledTimeAsDouble * 1000, frame = lastFrame, position = a.transform.position
            };
            motion.poses.Add(pose);
            if (!a.isInitialized || a.layerCount == 0) continue;
            var state = a.GetCurrentAnimatorStateInfo(0);
            pose.hasState = true;
            pose.state = state.fullPathHash;
            pose.inTransition = a.IsInTransition(0);
            pose.hasRootDelta = a.applyRootMotion && a.hasRootMotion;
            if (pose.hasRootDelta) pose.rootDelta = a.deltaPosition;
            if (a.isHuman)
            {
                CaptureFoot(pose, a, HumanBodyBones.LeftFoot, "left", a.leftFeetBottomHeight);
                CaptureFoot(pose, a, HumanBodyBones.RightFoot, "right", a.rightFeetBottomHeight);
            }
            if (motion.samples > 0)
            {
                if (motion.previous.fullPathHash != state.fullPathHash) motion.transitions++;
                else if (motion.previous.normalizedTime != state.normalizedTime) motion.advances++;
            }
            motion.previous = state;
            motion.samples++;
        }
        if (profile.frames.Count < 120) return;
        var report = profile;
        StopSampling();
        var s = report.summary;
        s.profiledFrames = report.frames.Count;
        s.peakMemoryMB = report.frames.Max(f => f.allocatedMB);
        s.p95FrameMs = report.frames.Select(f => f.frameMs).OrderBy(ms => ms)
            .ElementAt((int)Math.Ceiling(0.95 * s.profiledFrames) - 1);
        foreach (var m in report.animations)
            if (m.samples == 120 && m.transitions == 0 && m.advances == 0 && m.speed != 0)
                report.Warn("animation-stalled", m.path, "No base layer motion observed",
                    "Animator state and normalized time stayed fixed across 120 samples. Check idle poses and culling.");
        Save(report);
    }

    public static void InspectBatch()
    {
        if (!Application.isBatchMode || !File.Exists("GameEye.scene"))
            throw new InvalidOperationException("Expected the isolated Game Eye copy.");
        var scene = EditorSceneManager.OpenScene(File.ReadAllText("GameEye.scene"), OpenSceneMode.Single);
        File.WriteAllText("editor.json", JsonUtility.ToJson(Inspect(scene), true));
    }
}
#endif
