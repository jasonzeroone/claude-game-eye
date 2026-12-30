/*@dev-only:start*/
// adapters/three.js: the eye's three.js adapter. DEV ONLY. Uses the THREE you pass in: imports nothing.
//   threeAdapter({ THREE, scene, camera, renderer, controls })   (camera may be a function returning the live camera)
// Picked automatically by attachEye when opts has THREE and scene.

const r3 = (n) => Math.round(n * 1000) / 1000;
const v3 = (v) => (v ? [r3(v.x), r3(v.y), r3(v.z)] : null);

export function threeAdapter(opts) {
  const { THREE, scene, renderer } = opts;
  const cam = () => (typeof opts.camera === 'function' ? opts.camera() : opts.camera);
  const frameFns = [];
  const marks = [];   // { obj, until }
  const masks = [];   // overlay clones for mask mode

  // One hook into the game's own render (chains any existing hook). Runs the core's per-frame callbacks.
  const prev = scene.onBeforeRender;
  scene.onBeforeRender = function (...a) {
    const now = performance.now();
    for (const f of frameFns) f(now);
    for (let i = marks.length - 1; i >= 0; i--) if (now > marks[i].until) { disposeMark(marks[i].obj); marks.splice(i, 1); }
    if (prev) return prev.apply(this, a);
  };

  // --- naming: what a hit "is" -----------------------------------------------------------
  // Generic exporter names (mesh_12, Mesh.003, Object_7) say nothing: use parent + material instead.
  const GENERIC = /^(mesh|object|node|primitive|geometry)?[_. ]?\d*([_. ]\d+)*$/i;
  function nameOf(o, instanceId) {
    let n = o;
    while (n && !(n.userData && n.userData.eyeName) && !n.name) n = n.parent;
    let base = n ? (n.userData.eyeName || n.name) : `${o.type}#${o.id}`;
    if (n && !n.userData.eyeName && GENERIC.test(base)) {
      let p = n.parent; while (p && (!p.name || GENERIC.test(p.name)) && p.type !== 'Scene') p = p.parent;
      const mat = [].concat(o.material || [])[0];
      base = `${p && p.type !== 'Scene' && p.name ? p.name : base}${mat && mat.name ? ':' + mat.name : ''}`;
    }
    return instanceId != null ? `${base}[${instanceId}]` : base;
  }
  // A part = the name without material / instance suffix (what label, mask and legend group by).
  const partOf = (o, id) => nameOf(o, id).replace(/\[\d+\]$/, '').split(':')[0];

  // --- visibility ------------------------------------------------------------------------
  // Skipped if it or any ancestor is hidden, an eye marker, or marked eyeSkip.
  function isSkipped(o) {
    for (let n = o; n; n = n.parent) if (!n.visible || (n.userData && (n.userData.eyeMark || n.userData.eyeSkip))) return true;
    return false;
  }
  // Only the helper flags: hidden things still show up in scan (as visible:false).
  function isHelper(o) {
    for (let n = o; n; n = n.parent) if (n.userData && (n.userData.eyeMark || n.userData.eyeSkip)) return true;
    return false;
  }
  function shown(o) { for (let n = o; n; n = n.parent) if (!n.visible) return false; return true; }

  // --- rays ------------------------------------------------------------------------------
  const ray = new THREE.Raycaster();
  function cast(sx, sy, maxDist) {
    ray.setFromCamera(new THREE.Vector2(sx * 2 - 1, -(sy * 2 - 1)), cam());
    ray.far = maxDist || Infinity;
    return ray.intersectObjects(scene.children, true);
  }
  const seeThrough = (m) => [].concat(m || []).every((x) => x && ((x.transparent && x.opacity < 0.9) || x.transmission > 0));
  const toHit = (h) => ({ hit: nameOf(h.object, h.instanceId), part: partOf(h.object, h.instanceId), dist: r3(h.distance),
    point: v3(h.point), normal: h.face ? v3(h.face.normal.clone().transformDirection(h.object.matrixWorld)) : null,
    type: h.object.type, uv: h.uv ? [r3(h.uv.x), r3(h.uv.y)] : undefined });

  function disposeMark(o) { o.parent && o.parent.remove(o); o.geometry.dispose(); o.material.dispose(); }

  function partTable(colorFor) {
    const t = new Map();
    scene.traverse((o) => {
      if (!o.isMesh || isHelper(o)) return;
      const k = partOf(o); const g = o.geometry;
      const tris = g ? Math.round((g.index ? g.index.count : g.attributes.position.count) / 3) : 0;
      const e = t.get(k) || { part: k, color: colorFor(k), tris: 0, meshes: 0, hidden: true };
      e.tris += tris; e.meshes++; if (shown(o)) e.hidden = false; t.set(k, e);
    });
    return t;
  }

  return {
    name: 'three',
    get canvas() { return renderer ? renderer.domElement : null; },
    onFrame: (fn) => { frameFns.push(fn); },
    render: () => { if (renderer) renderer.render(scene, cam()); },
    partOf: (o, id) => partOf(o, id),

    stats: () => {
      const info = renderer && renderer.info;
      return { draws: info ? info.render.calls : null, triangles: info ? info.render.triangles : null,
        geometries: info ? info.memory.geometries : null, textures: info ? info.memory.textures : null, marks: marks.length };
    },

    getPose: () => {
      const c = cam(); if (!c) return null;
      const dir = new THREE.Vector3(); c.getWorldDirection(dir);
      return { pos: v3(c.position), dir: v3(dir), fov: c.fov != null ? r3(c.fov) : undefined,
        yaw: r3(Math.atan2(-dir.x, -dir.z) * 180 / Math.PI), pitch: r3(Math.asin(dir.y) * 180 / Math.PI) };
    },
    setPose: (p) => {
      const c = cam();
      if (p.pos) c.position.set(p.pos[0], p.pos[1], p.pos[2]);
      if (p.fov && c.isPerspectiveCamera) { c.fov = p.fov; c.updateProjectionMatrix(); }
      if (p.target) {
        c.lookAt(p.target[0], p.target[1], p.target[2]);
        if (opts.controls && opts.controls.target) opts.controls.target.set(...p.target);
      } else if (p.yaw != null) {
        const y = p.yaw * Math.PI / 180, pi = (p.pitch || 0) * Math.PI / 180;
        const d = new THREE.Vector3(-Math.sin(y) * Math.cos(pi), Math.sin(pi), -Math.cos(y) * Math.cos(pi));
        c.lookAt(c.position.clone().add(d));
        if (opts.controls && opts.controls.target) opts.controls.target.copy(c.position).add(d);
      }
      c.updateMatrixWorld(true);
    },

    // First hit that is not hidden / eyeSkip / an eye marker (parent chain checked).
    raycast: (sx, sy, maxDist) => { for (const h of cast(sx, sy, maxDist)) if (!isSkipped(h.object)) return toHit(h); return null; },
    // Every hit up to the first opaque one, so glass and what is behind it both count (label).
    raycastAll: (sx, sy, maxDist) => {
      const out = [];
      for (const h of cast(sx, sy, maxDist)) { if (isSkipped(h.object)) continue; out.push(toHit(h)); if (!seeThrough(h.object.material)) break; }
      return out;
    },

    // Named things, nearest first; hidden ones stay listed with visible:false.
    listObjects: (radius = Infinity, limit = 40) => {
      const c = cam(); const cp = c.position;
      const fr = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse));
      const out = []; const box = new THREE.Box3(); const wp = new THREE.Vector3();
      scene.traverse((o) => {
        if (o === scene || isHelper(o) || !(o.name || o.userData.eyeName)) return;
        o.getWorldPosition(wp);
        const d = wp.distanceTo(cp);
        if (d > radius) return;
        box.setFromObject(o);
        out.push({ name: nameOf(o), type: o.type, pos: v3(wp), dist: r3(d), visible: shown(o),
          inView: !box.isEmpty() && fr.intersectsBox(box), size: box.isEmpty() ? null : v3(box.getSize(new THREE.Vector3())) });
      });
      out.sort((a, b) => a.dist - b.dist);
      return { count: out.length, things: out.slice(0, limit) };
    },

    // Every part: { part, color, tris, meshes, hidden }. colorFor comes from the core so colours match everywhere.
    parts: (colorFor) => [...partTable(colorFor).values()],

    mark: (pos, color = '#ff00ff', ttl = 5, size = 0.15) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(size, 10, 8), new THREE.MeshBasicMaterial({ color, depthTest: false }));
      m.renderOrder = 9999; m.userData.eyeMark = true;
      m.position.set(pos[0], pos[1], pos[2]); scene.add(m);
      marks.push({ obj: m, until: performance.now() + ttl * 1000 });
      return { marks: marks.length };
    },

    // 'mask': tint every visible mesh with its part colour via overlay clones (shared geometry/skeleton).
    setVisualMode: (mode, o = {}) => {
      if (mode !== 'mask') return { error: `three adapter has no visual mode '${mode}'` };
      for (const m of masks.splice(0)) { m.parent && m.parent.remove(m); [].concat(m.material).forEach((x) => x.dispose()); }
      const opacity = o.opacity;
      if (!opacity) return { mask: false };
      const targets = [];
      scene.traverse((x) => { if (x.isMesh && !isHelper(x) && shown(x)) targets.push(x); });
      for (const x of targets) {
        const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(o.colorFor(partOf(x))), transparent: opacity < 1,
          opacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
          side: [].concat(x.material)[0]?.side ?? THREE.FrontSide });
        const c = x.clone(false);
        c.material = mat; c.userData = { eyeMark: true }; c.renderOrder = (x.renderOrder || 0) + 1;
        (x.parent || scene).add(c); masks.push(c);
      }
      return { mask: true, opacity, meshes: masks.length };
    },
  };
}
/*@dev-only:end*/
