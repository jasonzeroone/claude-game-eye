#if UNITY_WEBGL && GAME_EYE && !UNITY_EDITOR
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using UnityEngine;
using UnityEngine.SceneManagement;
using UnityEngine.UIElements;

// Only copied into a disposable Sands WebGL project. Nothing runs until a local request arrives.
public sealed class GameEyeProbe : MonoBehaviour
{
    [DllImport("__Internal")] static extern int GameEyeRequestId();
    [DllImport("__Internal")] static extern float GameEyeCoordinate(int axis);
    [DllImport("__Internal")] static extern void GameEyePublish(string json);

    [Serializable] sealed class Snapshot
    {
        public int id, frame, rendererCount, skippedMeshes;
        public string scene;
        public float x, y;
        public CameraInfo camera = new CameraInfo();
        public PanelInfo ui = new PanelInfo();
        public List<WorldObject> objects = new List<WorldObject>();
        public Hit physics = new Hit(), mesh = new Hit();
    }

    [Serializable] sealed class CameraInfo
    {
        public bool active, orthographic;
        public string name;
        public Vector3 position, forward;
        public float orthographicSize, fov, near, far;
        public int width, height;
    }

    [Serializable] sealed class PanelInfo
    {
        public bool attached;
        public string pick, button;
        public List<ControlInfo> buttons = new List<ControlInfo>();
    }

    [Serializable] sealed class ControlInfo
    {
        public string name;
        public bool enabled, centerHit;
        public float x, y, w, h;
    }

    [Serializable] sealed class WorldObject
    {
        public string name;
        public Vector3 position, center, size;
        public bool inFrustum;
    }

    [Serializable] sealed class Hit
    {
        public bool hit;
        public string name;
        public float distance;
        public Vector3 point;
    }

    [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
    static void Install() => new GameObject("Game Eye probe").AddComponent<GameEyeProbe>();

    void LateUpdate()
    {
        int id = GameEyeRequestId();
        if (id == 0) return;
        var scene = SceneManager.GetActiveScene();
        var s = new Snapshot {
            id = id, frame = Time.frameCount, scene = scene.name,
            x = GameEyeCoordinate(0), y = GameEyeCoordinate(1)
        };
        InspectPanel(s);
        var camera = Camera.main;
        if (camera != null && camera.isActiveAndEnabled) InspectWorld(s, camera, scene);
        GameEyePublish(JsonUtility.ToJson(s));
    }

    static Button Owner(VisualElement element)
    {
        for (var e = element; e != null; e = e.parent)
            if (e is Button button) return button;
        return null;
    }

    static void InspectPanel(Snapshot s)
    {
        var kingdom = UnityEngine.Object.FindAnyObjectByType<Sands.Kingdom>();
        var root = kingdom == null ? null : kingdom.Root;
        if (root == null || root.panel == null) return;
        var panel = root.panel;
        var screen = panel.visualTree.worldBound;
        if (screen.width <= 0 || screen.height <= 0) return;
        var picked = panel.Pick(Rect.NormalizedToPoint(screen, new Vector2(s.x, s.y)));
        s.ui.attached = true;
        s.ui.pick = picked?.GetType().Name;
        s.ui.button = Owner(picked)?.name;
        // Keep labels, form values and account data out of the bridge.
        root.Query<Button>().ForEach(button => {
            var bounds = button.worldBound;
            if (s.ui.buttons.Count >= 64 || !button.visible || bounds.width <= 0 ||
                bounds.height <= 0 || !bounds.Overlaps(screen)) return;
            for (VisualElement e = button; e != null; e = e.parent)
                if (e.resolvedStyle.display == DisplayStyle.None || e.resolvedStyle.opacity <= 0) return;
            s.ui.buttons.Add(new ControlInfo {
                name = button.name, enabled = button.enabledInHierarchy,
                x = (bounds.x - screen.x) / screen.width, y = (bounds.y - screen.y) / screen.height,
                w = bounds.width / screen.width, h = bounds.height / screen.height,
                centerHit = screen.Contains(bounds.center) && Owner(panel.Pick(bounds.center)) == button
            });
        });
    }

    static void InspectWorld(Snapshot s, Camera camera, Scene scene)
    {
        s.camera = new CameraInfo {
            active = true, name = camera.name, orthographic = camera.orthographic,
            position = camera.transform.position, forward = camera.transform.forward,
            orthographicSize = camera.orthographicSize, fov = camera.fieldOfView,
            near = camera.nearClipPlane, far = camera.farClipPlane,
            width = camera.pixelWidth, height = camera.pixelHeight
        };
        var planes = GeometryUtility.CalculateFrustumPlanes(camera);
        var ray = camera.ViewportPointToRay(new Vector3(s.x, 1 - s.y, 0));
        float depth = (camera.farClipPlane - camera.nearClipPlane) /
                      Vector3.Dot(camera.transform.forward, ray.direction);
        if (Physics.Raycast(ray, out RaycastHit hit, depth, camera.cullingMask, QueryTriggerInteraction.Ignore))
            s.physics = new Hit { hit = true, name = hit.collider.name, point = hit.point, distance = hit.distance };

        // Frustum intersection alone cannot establish visibility. Use actual triangles for the sampled ray.
        var names = new HashSet<string>();
        foreach (var root in scene.GetRootGameObjects())
        foreach (var renderer in root.GetComponentsInChildren<MeshRenderer>())
        {
            if (!renderer.enabled || renderer.forceRenderingOff ||
                (camera.cullingMask & (1 << renderer.gameObject.layer)) == 0) continue;
            s.rendererCount++;
            var bounds = renderer.bounds;
            bool inside = GeometryUtility.TestPlanesAABB(planes, bounds);
            if (s.objects.Count < 64 && names.Add(renderer.name))
                s.objects.Add(new WorldObject {
                    name = renderer.name, position = renderer.transform.position,
                    center = bounds.center, size = bounds.size, inFrustum = inside
                });
            if (!inside || !bounds.IntersectRay(ray, out float entry) || entry > depth) continue;
            var filter = renderer.GetComponent<MeshFilter>();
            var mesh = filter == null ? null : filter.sharedMesh;
            if (mesh == null || !mesh.isReadable) { s.skippedMeshes++; continue; }
            depth = NearestTriangle(mesh, renderer.transform.worldToLocalMatrix, ray, depth, s.mesh, renderer.name);
        }
    }

    // Two-sided geometry only, independent of shaders, transparency, HUD and collider presence.
    // Keep the local ray unnormalized so t is still world distance from the camera's near plane.
    static float NearestTriangle(Mesh mesh, Matrix4x4 inverse, Ray ray, float nearest, Hit result, string name)
    {
        Vector3 origin = inverse.MultiplyPoint3x4(ray.origin), direction = inverse.MultiplyVector(ray.direction);
        var vertices = mesh.vertices;
        var triangles = mesh.triangles;
        for (int i = 0; i + 2 < triangles.Length; i += 3)
        {
            Vector3 a = vertices[triangles[i]];
            Vector3 b = vertices[triangles[i + 1]] - a, c = vertices[triangles[i + 2]] - a;
            Vector3 p = Vector3.Cross(direction, c);
            float det = Vector3.Dot(b, p);
            if (Mathf.Abs(det) < 1e-8f) continue;
            Vector3 delta = origin - a;
            float u = Vector3.Dot(delta, p) / det;
            if (u < 0 || u > 1) continue;
            Vector3 q = Vector3.Cross(delta, b);
            float v = Vector3.Dot(direction, q) / det;
            if (v < 0 || u + v > 1) continue;
            float t = Vector3.Dot(c, q) / det;
            if (t < 0 || t >= nearest) continue;
            nearest = t;
            result.hit = true;
            result.name = name;
            result.distance = t;
            result.point = ray.GetPoint(t);
        }
        return nearest;
    }
}
#endif
