// viewer.js: module half of viewer.html. DEV TOOL, never shipped.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { attachEye } from './eye.js';
import { referenceCommands } from './reference.js';

const q = new URLSearchParams(location.search);
const msg = document.getElementById('msg');
const fail = (code, text) => { const e = document.getElementById('err'); e.style.display = 'block'; e.textContent = `${code}: ${text}`; console.error(code, text); };

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(1); renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(q.get('bg') || '#202124');
const camera = new THREE.PerspectiveCamera(35, innerWidth / innerHeight, 0.01, 1000);
let activeCam = camera;   // images switch to an orthographic camera
camera.position.set(0, 1.5, 4);
const controls = new OrbitControls(camera, renderer.domElement);
scene.add(new THREE.HemisphereLight(0xffffff, 0x444455, 1.4));
const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(3, 5, 4); scene.add(key);
const rim = new THREE.DirectionalLight(0xaaccff, 1.0); rim.position.set(-4, 3, -3); scene.add(rim);
let grid = null;
if (q.get('grid') !== '0') { grid = new THREE.GridHelper(10, 20, 0x555555, 0x333333); grid.userData.eyeSkip = true; scene.add(grid); }

let model = null, mixer = null, clips = [], image = null;   // image = { w, h, data } in image mode
const meshes = () => { const a = []; model && model.traverse((o) => o.isMesh && !o.userData.eyeMark && a.push(o)); return a; };

// --- focus: ghost everything except the named parts -----------------------------------------
// Ghosted meshes get a CLONED material (a shared material would ghost the focused part too) and eyeSkip, so rays
// from aim / probe / label pass through the shell and hit the focused parts. unfocus() puts everything back.
const focusState = new Map();   // mesh -> { material, renderOrder, hadSkip, eyeSkip }
function unfocus() {
  for (const [o, st] of focusState) {
    if (o.material !== st.material) { [].concat(o.material).forEach((m) => m.dispose()); o.material = st.material; }
    o.renderOrder = st.renderOrder;
    if (st.hadSkip) o.userData.eyeSkip = st.eyeSkip; else delete o.userData.eyeSkip;
  }
  const n = focusState.size; focusState.clear(); return n;
}
function xrayOff() {
  meshes().forEach((o) => [].concat(o.material).forEach((m) => {
    const or = m.userData.eyeOrig; if (!or) return;
    m.transparent = or.t; m.opacity = or.o; m.depthWrite = or.d; m.needsUpdate = true;
  }));
}
const findPart = (name) => meshes().filter((o) => o.name === name || (o.parent && o.parent.name === name) || o.material?.name === name);

function centre() {
  const b = new THREE.Box3().setFromObject(model); const s = b.getBoundingSphere(new THREE.Sphere());
  return { centre: [s.center.x, s.center.y, s.center.z], radius: s.radius, min: b.min.toArray(), max: b.max.toArray() };
}

const eye = attachEye({
  THREE, scene, camera: () => activeCam, renderer, controls,
  state: () => ({ model: q.get('model'), format: ext, loaded: !!model, parts: meshes().length, clips: clips.map((c) => c.name),
    focused: focusState.size ? [...focusState].filter(([o]) => !o.userData.eyeSkip).map(([o]) => o.name) : undefined,
    image: image ? { w: image.w, h: image.h } : undefined }),
  commands: {
    // reference-image loop: ref, fit, silhouette, compare, extents, guides, palette (see reference.js)
    ...referenceCommands({ THREE, renderer, getCamera: () => activeCam, meshes: () => meshes(), partOf: (o) => window.__eye.partOf(o),
      controls, getModel: () => model }),
    centre: () => (model ? centre() : { error: 'no model loaded' }),
    // Every mesh: name, parent, material, triangles, size, visible.
    parts: () => meshes().map((o) => {
      const b = new THREE.Box3().setFromObject(o); const g = o.geometry;
      const tris = (g.index ? g.index.count : g.attributes.position.count) / 3;
      return { name: o.name, parent: o.parent?.name || null, material: Array.isArray(o.material) ? o.material.map((m) => m.name) : o.material?.name,
        tris, size: b.getSize(new THREE.Vector3()).toArray().map((n) => Math.round(n * 1000) / 1000), visible: o.visible, skinned: !!o.isSkinnedMesh };
    }),
    show: (name, on = true) => { const p = findPart(name); p.forEach((o) => (o.visible = !!on)); return { matched: p.length }; },
    solo: (name) => { const p = new Set(findPart(name)); meshes().forEach((o) => (o.visible = p.has(o))); return { matched: p.size }; },
    all: () => { unfocus(); xrayOff(); meshes().forEach((o) => (o.visible = true)); return { parts: meshes().length }; },
    // x-ray: everything semi-transparent so hidden / clipping parts show; `xray 0` turns it off.
    xray: (on = 1, opacity = 0.35) => {
      if (!on) { unfocus(); xrayOff(); return { xray: false }; }
      meshes().forEach((o) => [].concat(o.material).forEach((m) => {
        if (m.userData.eyeOrig === undefined) m.userData.eyeOrig = { t: m.transparent, o: m.opacity, d: m.depthWrite };
        const or = m.userData.eyeOrig;
        m.transparent = on ? true : or.t; m.opacity = on ? opacity : or.o; m.depthWrite = on ? false : or.d; m.needsUpdate = true;
      }));
      return { xray: !!on };
    },
    // focus driverFigure,helmet [opacity]: those stay solid (renderOrder 10), the rest is ghosted and skipped by rays.
    // Names match a mesh, its parent, its part name or a material, exactly or as a substring (case ignored).
    focus: (list, opacity = 0.15) => {
      unfocus();
      const want = String(list ?? '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
      if (!want.length) return { error: 'focus needs part names: focus driverFigure,helmet [opacity]' };
      const hits = (o) => [o.name, o.parent?.name, window.__eye.partOf(o), ...[].concat(o.material).map((m) => m?.name)]
        .some((v) => v && want.some((w) => v.toLowerCase() === w || v.toLowerCase().includes(w)));
      const kept = [];
      for (const o of meshes()) {
        focusState.set(o, { material: o.material, renderOrder: o.renderOrder, hadSkip: 'eyeSkip' in o.userData, eyeSkip: o.userData.eyeSkip });
        if (hits(o)) {
          [].concat(o.material).forEach((m) => { const or = m.userData.eyeOrig; if (or) { m.transparent = or.t; m.opacity = or.o; m.depthWrite = or.d; m.needsUpdate = true; } });
          o.renderOrder = 10; kept.push(window.__eye.partOf(o));
        } else {
          const ghost = (m) => { const g = m.clone(); g.transparent = true; g.opacity = opacity; g.depthWrite = false;
            if ('transmission' in g) g.transmission = 0;   // transmissive glass ignores opacity
            g.needsUpdate = true; return g; };
          o.material = Array.isArray(o.material) ? o.material.map(ghost) : ghost(o.material);
          o.userData.eyeSkip = true;
        }
      }
      if (!kept.length) { unfocus(); return { error: `no part matched '${list}'`, hint: 'see legend or parts' }; }
      return { focused: [...new Set(kept)], ghosted: meshes().length - kept.length, opacity };
    },
    unfocus: () => ({ restored: unfocus() }),
    // Images: the exact pixel under a screen point (0..1) and its colour. zoom f [px py] magnifies around a pixel.
    pixel: (sx = 0.5, sy = 0.5) => {
      if (!image) return { error: 'pixel works on images (png/jpg/webp)' };
      const a = window.__eye.cmds.aim(sx, sy);
      if (!a.uv) return { hit: null };
      const x = Math.min(image.w - 1, Math.floor(a.uv[0] * image.w)), y = Math.min(image.h - 1, Math.floor((1 - a.uv[1]) * image.h));
      const i = (y * image.w + x) * 4, d = image.data;
      return { x, y, rgba: [d[i], d[i + 1], d[i + 2], d[i + 3]], hex: '#' + [d[i], d[i + 1], d[i + 2]].map((v) => v.toString(16).padStart(2, '0')).join('') };
    },
    zoom: (f = 1, px, py) => {
      if (!image) return { error: 'zoom works on images; use look for 3D' };
      activeCam.zoom = f;
      if (px != null) { const X = (px / image.w - 0.5) * image.aspect * 2, Y = (0.5 - py / image.h) * 2; activeCam.position.set(X, Y, 5); controls.target.set(X, Y, 0); }
      activeCam.updateProjectionMatrix(); controls.update(); return { zoom: f };
    },
    clips: () => clips.map((c) => ({ name: c.name, seconds: c.duration })),
    // Pose the model at a clip time (seconds), frozen, for checks.
    pose: (clip, t = 0) => {
      const c = clips.find((x) => x.name === clip) || clips[clip];
      if (!c) return { error: `no clip '${clip}'`, clips: clips.map((x) => x.name) };
      mixer.stopAllAction(); const a = mixer.clipAction(c); a.play(); a.paused = true; a.time = t; mixer.update(0);
      return { clip: c.name, t };
    },
    bg: (color) => { scene.background = new THREE.Color(color); return { bg: color }; },
  },
});

eye.ready = false;   // the driver waits until the model is in (or failed)

// --- loading: picked by file extension (or &type=), loaders imported only when needed -------
const IMG = ['png', 'jpg', 'jpeg', 'webp', 'gif'];
async function loadModel(url, ext) {
  const L = (f) => import(`three/addons/loaders/${f}.js`);
  switch (ext) {
    case 'glb': case 'gltf': { const { GLTFLoader } = await L('GLTFLoader'); const g = await new GLTFLoader().loadAsync(url); return { root: g.scene, clips: g.animations }; }
    case 'obj': {
      const { OBJLoader } = await L('OBJLoader'); const loader = new OBJLoader();
      const mtl = q.get('mtl') || url.replace(/\.obj$/i, '.mtl');
      try { const { MTLLoader } = await L('MTLLoader'); const m = await new MTLLoader().loadAsync(mtl); m.preload(); loader.setMaterials(m); }
      catch (e) { if (q.get('mtl')) throw e; console.warn(`ERR_EYE_MTL_MISSING_01: no ${mtl}; OBJ shown in default grey`); }
      return { root: await loader.loadAsync(url), clips: [] };
    }
    case 'fbx': { const { FBXLoader } = await L('FBXLoader'); const r = await new FBXLoader().loadAsync(url); return { root: r, clips: r.animations || [] }; }
    case 'stl': {
      const { STLLoader } = await L('STLLoader'); const geo = await new STLLoader().loadAsync(url);
      const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: '#b8b8b8', vertexColors: geo.hasAttribute('color'), metalness: 0.1, roughness: 0.7 }));
      mesh.name = url.split('/').pop().replace(/\.stl$/i, ''); const g = new THREE.Group(); g.add(mesh); return { root: g, clips: [] };
    }
    case 'dae': { const { ColladaLoader } = await L('ColladaLoader'); const c = await new ColladaLoader().loadAsync(url); return { root: c.scene, clips: c.scene.animations || [] }; }
    case 'usdz': { const { USDZLoader } = await L('USDZLoader'); return { root: await new USDZLoader().loadAsync(url), clips: [] }; }
    case 'usd': case 'usda': case 'usdc': { const { USDLoader } = await L('USDLoader'); return { root: await new USDLoader().loadAsync(url), clips: [] }; }
    default: throw new Error(`unknown format '.${ext}' (glb gltf obj fbx stl dae usdz usd ${IMG.join(' ')})`);
  }
}
async function loadImage(url) {
  const tex = await new THREE.TextureLoader().loadAsync(url);
  tex.colorSpace = THREE.SRGBColorSpace; tex.magFilter = THREE.NearestFilter; tex.minFilter = THREE.LinearFilter;
  const img = tex.image, w = img.width, h = img.height, aspect = w / h;
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h; const ctx = cv.getContext('2d'); ctx.drawImage(img, 0, 0);
  image = { w, h, aspect, data: ctx.getImageData(0, 0, w, h).data };
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(aspect * 2, 2), new THREE.MeshBasicMaterial({ map: tex, transparent: true }));
  plane.name = url.split('/').pop().replace(/\.\w+$/, ''); const g = new THREE.Group(); g.add(plane);
  const va = innerWidth / innerHeight, half = Math.max(1, aspect / va) * 1.05;
  activeCam = new THREE.OrthographicCamera(-half * va, half * va, half, -half, 0.01, 100); activeCam.position.set(0, 0, 5);
  if (grid) grid.visible = false;   // a floor grid would draw over the picture
  controls.object = activeCam; controls.enableRotate = false; controls.target.set(0, 0, 0); controls.update();
  return { root: g, clips: [] };
}

const url = q.get('model');
const ext = url ? (q.get('type') || url.split(/[?#]/)[0].split('.').pop()).toLowerCase() : null;
if (!url) { msg.textContent = 'add ?model=path/to/file (glb gltf obj fbx stl dae usdz png jpg webp)'; eye.ready = true; }
else {
  (IMG.includes(ext) ? loadImage(url) : loadModel(url, ext)).then(({ root, clips: c }) => {
    model = root; clips = c || [];
    // STL is usually Z-up (3D printing / CAD); &up=z or &up=y overrides for any format.
    const up = q.get('up') || (ext === 'stl' ? 'z' : 'y');
    if (up === 'z') model.rotation.x = -Math.PI / 2;
    scene.add(model);
    if (clips.length) mixer = new THREE.AnimationMixer(model);
    if (!image) {
      const k = centre();
      controls.target.set(...k.centre); camera.position.set(k.centre[0], k.centre[1] + k.radius * 0.3, k.centre[2] + k.radius * 2.6);
      camera.near = k.radius / 100; camera.far = k.radius * 50; camera.updateProjectionMatrix(); controls.update();
    }
    msg.textContent = image ? `${url} · ${image.w}×${image.h} px` : `${url} · ${meshes().length} parts`;
    eye.ready = true;
  }).catch((e) => { fail('ERR_EYE_MODEL_LOAD_01', `${url}: ${e.message || e}`); eye.ready = true; });
}

addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });
renderer.setAnimationLoop(() => { controls.update(); renderer.render(scene, activeCam); });
window.__viewer = { scene, get model() { return model; } };   // for eval checks from the driver
export { eye };
