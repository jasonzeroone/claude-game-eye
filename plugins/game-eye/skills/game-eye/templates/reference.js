// reference.js: the reference-image loop for viewer.html. DEV TOOL, never shipped.
// Put a reference picture beside (or over) the model, frame the model to match, then measure the difference:
//   ref <image> [side|overlay|off] [opacity]   show the picture: left half (model moves to the right half) or on top
//   fit [top bottom] [yaw] [from to]           frame the model so it spans the same height as the figure in the picture
//                                              (from/to: slice of the model, e.g. 0.13 0.52 = neck to hips)
//   silhouette                                 the picture's figure outline (plain backgrounds), widths per band
//   compare [bands]                            picture outline vs model outline band by band, plus overall proportions
//   guides [[y,"label"],...] [parts]           lines across both halves: picture landmarks (0 = top of the picture)
//                                              and the model's own part tops/bottoms (e.g. "head,hands")
//   extents [parts]                            each part's top/bottom/left/right on screen (0..1 of the model panel)
//   palette [n]                                main colours of the picture vs the model's material colours (nearest, ΔE)
// Busy photo backgrounds (no clean outline): look at the picture, place landmarks yourself with guides, and compare
// those numbers with extents.

export function referenceCommands({ THREE, renderer, getCamera, meshes, partOf, controls, getModel }) {
  let st = null;   // { url, img, mode, opacity, data:{w,h,px}, sil }
  const layer = () => {
    let el = document.getElementById('eye-ref');
    if (!el) { el = document.createElement('div'); el.id = 'eye-ref'; el.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:9000'; document.body.appendChild(el); }
    return el;
  };
  const panel = () => renderer.domElement.getBoundingClientRect();
  const W = () => innerWidth, H = () => innerHeight;

  function setCanvas(x, w) {
    const c = renderer.domElement; c.style.position = 'fixed'; c.style.left = `${x}px`; c.style.top = '0';
    renderer.setSize(w, H()); const cam = getCamera();
    if (cam.isPerspectiveCamera) { cam.aspect = w / H(); cam.updateProjectionMatrix(); }
  }
  // where the picture is drawn on screen (object-fit: contain inside its box)
  function imgRect() {
    const box = st.mode === 'side' ? { x: 0, y: 0, w: W() / 2, h: H() } : { x: 0, y: 0, w: W(), h: H() };
    const k = Math.min(box.w / st.data.w, box.h / st.data.h); const w = st.data.w * k, h = st.data.h * k;
    return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
  }
  function drawImg() {
    const L = layer(); L.querySelectorAll('.ref-img').forEach((e) => e.remove());
    const r = imgRect(); const im = document.createElement('img'); im.className = 'ref-img'; im.src = st.url;
    im.style.cssText = `position:absolute;left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px;` +
      (st.mode === 'overlay' ? `opacity:${st.opacity}` : '');
    if (st.mode === 'side') { const bg = document.createElement('div'); bg.className = 'ref-img'; bg.style.cssText = `position:absolute;left:0;top:0;width:${W() / 2}px;height:${H()}px;background:#111`; L.appendChild(bg); }
    L.appendChild(im);
  }
  const loadImage = (url) => new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error(`ERR_EYE_REF_LOAD_01: cannot load ${url}`)); im.src = url; });
  function pixels(im, max = 400) {
    const k = Math.min(1, max / Math.max(im.width, im.height)); const w = Math.round(im.width * k), h = Math.round(im.height * k);
    const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); x.drawImage(im, 0, 0, w, h);
    return { w, h, px: x.getImageData(0, 0, w, h).data, ow: im.width, oh: im.height };
  }
  const r3 = (n) => Math.round(n * 1000) / 1000;

  // --- outline of the figure in the picture ------------------------------------------------
  function imageSilhouette(bands = 20, thr = 48) {
    const { w, h, px } = st.data; const at = (x, y) => (y * w + x) * 4;
    const border = [];
    for (let x = 0; x < w; x += 2) border.push(at(x, 0), at(x, h - 1));
    for (let y = 0; y < h; y += 2) border.push(at(0, y), at(w - 1, y));
    const med = [0, 1, 2].map((c) => { const v = border.map((i) => px[i + c]).sort((a, b) => a - b); return v[v.length >> 1]; });
    const spread = border.filter((i) => Math.hypot(px[i] - med[0], px[i + 1] - med[1], px[i + 2] - med[2]) > thr).length / border.length;
    if (spread > 0.25) return { plain: false, background: med, note: 'busy background: no clean outline. Place landmarks with guides and compare with extents.' };
    const fig = (x, y) => { const i = at(x, y); return Math.hypot(px[i] - med[0], px[i + 1] - med[1], px[i + 2] - med[2]) > thr; };
    const rows = [];
    for (let y = 0; y < h; y++) { let l = -1, r = -1; for (let x = 0; x < w; x++) if (fig(x, y)) { if (l < 0) l = x; r = x; } rows.push(l < 0 ? null : [l, r]); }
    const o = outline(rows, w, h, bands, { plain: true, background: med });
    // a 'figure' touching all four edges is the background itself (dark vignettes fool the median): treat as busy
    if (o.top < 0.01 && o.bottom > 0.99 && o.left < 0.01 && o.right > 0.99)
      return { plain: false, background: med, note: 'the outline fills the whole picture: busy background. Place landmarks with guides and compare with extents.' };
    return o;
  }
  // shared: rows of [left,right] (or null) in pixels -> top/bottom, band widths relative to figure height
  function outline(rows, w, h, bands, extra = {}) {
    const ys = rows.map((r, i) => (r ? i : -1)).filter((i) => i >= 0);
    if (!ys.length) return { ...extra, empty: true };
    const top = ys[0], bot = ys[ys.length - 1], fh = bot - top + 1;
    let minL = w, maxR = 0; rows.forEach((r) => { if (r) { minL = Math.min(minL, r[0]); maxR = Math.max(maxR, r[1]); } });
    const widths = [];
    for (let b = 0; b < bands; b++) {
      let mx = 0; const y0 = top + Math.floor(b * fh / bands), y1 = top + Math.floor((b + 1) * fh / bands);
      for (let y = y0; y < Math.max(y1, y0 + 1); y++) if (rows[y]) mx = Math.max(mx, rows[y][1] - rows[y][0] + 1);
      widths.push(r3(mx / fh));
    }
    return { ...extra, top: r3(top / h), bottom: r3((bot + 1) / h), left: r3(minL / w), right: r3((maxR + 1) / w),
      aspect: r3((maxR - minL + 1) / fh), widths, widthNote: 'width of each band / figure height, band 0 = top' };
  }
  // the model's outline in its panel, from a ray grid
  function modelSilhouette(bands = 20, crop = null, gw = 80, gh = 120) {
    const p = window.__eye.cmds.probe(gw, gh);
    if (p.error) return p;
    let lines = p.rows;
    // crop to the picture figure's vertical span (panel fractions), so a torso chart compares with the torso only
    if (crop) lines = lines.slice(Math.max(0, Math.floor(crop[0] * gh)), Math.min(gh, Math.ceil(crop[1] * gh)));
    const rows = lines.map((line) => { const l = line.search(/[^.]/); if (l < 0) return null; let r = line.length - 1; while (line[r] === '.') r--; return [l, r]; });
    return outline(rows, gw, rows.length, bands);
  }

  // --- screen extents of parts -------------------------------------------------------------
  function extents(list) {
    const cam = getCamera(); const want = list ? String(list).split(',').map((s) => s.trim().toLowerCase()) : null;
    const out = {}; const v = new THREE.Vector3();
    for (const o of meshes()) {
      if (!o.visible) continue;
      const part = partOf(o); if (want && !want.some((w) => part.toLowerCase().includes(w))) continue;
      const pos = o.geometry.attributes.position; const step = Math.max(1, Math.floor(pos.count / 3000));
      const e = out[part] || { part, top: 1, bottom: 0, left: 1, right: 0 };
      for (let i = 0; i < pos.count; i += step) {
        v.fromBufferAttribute(pos, i); if (o.isSkinnedMesh) o.applyBoneTransform(i, v); v.applyMatrix4(o.matrixWorld).project(cam);
        const sx = (v.x + 1) / 2, sy = (1 - v.y) / 2;
        e.top = Math.min(e.top, sy); e.bottom = Math.max(e.bottom, sy); e.left = Math.min(e.left, sx); e.right = Math.max(e.right, sx);
      }
      out[part] = e;
    }
    return Object.values(out).map((e) => ({ part: e.part, top: r3(e.top), bottom: r3(e.bottom), left: r3(e.left), right: r3(e.right) }))
      .sort((a, b) => a.top - b.top);
  }

  // --- colours ---------------------------------------------------------------------------
  const toLab = ([r, g, b]) => {
    const f = (c) => { c /= 255; return c > 0.04045 ? ((c + 0.055) / 1.055) ** 2.4 : c / 12.92; };
    const R = f(r), G = f(g), B = f(b);
    const X = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047, Y = R * 0.2126 + G * 0.7152 + B * 0.0722, Z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
    const t = (x) => (x > 0.008856 ? Math.cbrt(x) : 7.787 * x + 16 / 116);
    return [116 * t(Y) - 16, 500 * (t(X) - t(Y)), 200 * (t(Y) - t(Z))];
  };
  const dE = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const hex = (c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
  function kmeans(samples, k) {
    let cs = []; for (let i = 0; i < k; i++) cs.push(samples[Math.floor((i + 0.5) * samples.length / k)].slice());
    // seed spread by sorting on lightness
    samples.sort((a, b) => a[0] + a[1] + a[2] - (b[0] + b[1] + b[2])); cs = cs.map((_, i) => samples[Math.floor((i + 0.5) * samples.length / k)].slice());
    let assign = new Array(samples.length).fill(0);
    for (let it = 0; it < 12; it++) {
      const sum = cs.map(() => [0, 0, 0, 0]);
      samples.forEach((s, i) => { let best = 0, bd = Infinity; cs.forEach((c, j) => { const d = (s[0] - c[0]) ** 2 + (s[1] - c[1]) ** 2 + (s[2] - c[2]) ** 2; if (d < bd) { bd = d; best = j; } }); assign[i] = best; const t = sum[best]; t[0] += s[0]; t[1] += s[1]; t[2] += s[2]; t[3]++; });
      cs = cs.map((c, j) => (sum[j][3] ? [sum[j][0] / sum[j][3], sum[j][1] / sum[j][3], sum[j][2] / sum[j][3]] : c));
    }
    const n = cs.map(() => 0); assign.forEach((a) => n[a]++);
    return cs.map((c, j) => ({ rgb: c, share: n[j] / samples.length })).filter((c) => c.share > 0).sort((a, b) => b.share - a.share);
  }
  function modelColours() {
    const tally = new Map();
    for (const o of meshes()) {
      if (!o.visible) continue; const g = o.geometry; const tris = (g.index ? g.index.count : g.attributes.position.count) / 3;
      for (const m of [].concat(o.material)) {
        if (!m || !m.color) continue; const c = m.color.clone(); const rgb = [0, 0, 0]; c.getRGB(c, THREE.SRGBColorSpace);
        rgb[0] = c.r * 255; rgb[1] = c.g * 255; rgb[2] = c.b * 255;
        const k = m.name || hex(rgb); const t = tally.get(k) || { material: k, rgb, tris: 0, textured: !!m.map }; t.tris += tris; tally.set(k, t);
      }
    }
    const total = [...tally.values()].reduce((a, t) => a + t.tris, 0) || 1;
    return [...tally.values()].map((t) => ({ ...t, share: t.tris / total })).sort((a, b) => b.share - a.share);
  }

  function drawSwatches(refCols, modelCols) {
    const L = layer(); L.querySelectorAll('.ref-pal').forEach((e) => e.remove());
    const strip = (cols, x, w, title) => {
      const d = document.createElement('div'); d.className = 'ref-pal';
      d.style.cssText = `position:absolute;left:${x + 8}px;bottom:8px;width:${w - 16}px;display:flex;gap:2px;align-items:stretch;font:11px system-ui;color:#fff`;
      const t = document.createElement('div'); t.textContent = title; t.style.cssText = 'padding:2px 6px;background:#000b;white-space:nowrap'; d.appendChild(t);
      cols.forEach((c) => { const s = document.createElement('div'); s.style.cssText = `flex:${Math.max(0.06, c.share)};background:${hex(c.rgb)};min-height:22px;` +
        'display:flex;align-items:center;justify-content:center;text-shadow:0 0 3px #000;overflow:hidden;white-space:nowrap'; s.textContent = c.label || ''; d.appendChild(s); });
      L.appendChild(d);
    };
    const half = st && st.mode === 'side' ? W() / 2 : W();
    strip(refCols, 0, half, 'picture');
    if (modelCols) strip(modelCols, st && st.mode === 'side' ? W() / 2 : 0, half, 'model');
  }

  function drawGuides(lines, partLines) {
    const L = layer(); L.querySelectorAll('.ref-guide').forEach((e) => e.remove());
    const add = (x, y, w, label, col, side) => {
      const ln = document.createElement('div'); ln.className = 'ref-guide';
      ln.style.cssText = `position:absolute;left:${x}px;top:${y}px;width:${w}px;border-top:1px dashed ${col}`;
      const t = document.createElement('div'); t.className = 'ref-guide'; t.textContent = label;
      t.style.cssText = `position:absolute;top:${y - 15}px;${side === 'left' ? `left:${x + 4}px` : `left:${x + w - 4}px;transform:translateX(-100%)`};` +
        `font:11px system-ui;color:${col};background:#000a;padding:0 4px;white-space:nowrap`;
      L.append(ln, t);
    };
    if (st && lines) { const r = imgRect(); lines.forEach(([y, label]) => add(r.x, r.y + y * r.h, st.mode === 'side' ? W() - r.x : r.w, label, '#ffd400', 'left')); }   // runs across the model too
    const p = panel();
    (partLines || []).forEach(([y, label]) => add(p.left, p.top + y * p.height, p.width, label, '#00e5ff', 'right'));
  }

  return {
    ref: async (url, mode = 'side', opacity = 0.5) => {
      if (mode === 'off' || url === 'off') {
        document.getElementById('eye-ref')?.remove(); setCanvas(0, W()); st = null; return { ref: false };
      }
      const img = await loadImage(url);
      st = { url, img, mode, opacity, data: pixels(img) };
      setCanvas(mode === 'side' ? W() / 2 : 0, mode === 'side' ? W() / 2 : W());
      drawImg(); renderer.render(window.__viewer.scene, getCamera());
      return { ref: url, mode, size: [img.width, img.height], picture: (({ x, y, w, h }) => ({ x: r3(x / W()), y: r3(y / H()), w: r3(w / W()), h: r3(h / H()) }))(imgRect()) };
    },

    silhouette: (bands = 20) => (st ? imageSilhouette(bands) : { error: 'no picture: ref <image> first' }),

    // frame the model to span [top, bottom] of its panel (default: the picture figure's own top/bottom), seen from yaw°
    // from/to: which slice of the model's height (0 = top of head, 1 = feet) goes to [top, bottom]: a torso-only
    // picture is `fit null null 0 0.13 0.52` (neck to hips). Default 0 1 (the whole model).
    fit: (top, bottom, yaw = 0, from = 0, to = 1) => {
      const model = getModel(); if (!model) return { error: 'no model loaded' };
      const nil = (v) => v == null || v === 'null' || v === '-';
      if (nil(top)) top = null; if (nil(bottom)) bottom = null; yaw = +yaw || 0; from = +from || 0; to = to == null ? 1 : +to;
      if (top == null && st) {
        const s = imageSilhouette(); const r = imgRect(), p = panel();
        if (s.plain) { top = (r.y + s.top * r.h - p.top) / p.height; bottom = (r.y + s.bottom * r.h - p.top) / p.height; }
      }
      if (top == null) { top = 0.05; bottom = 0.95; }
      if (from !== 0 || to !== 1) { const whole = (bottom - top) / (to - from); top -= from * whole; bottom = top + whole; }
      const cam = getCamera(); const b = new THREE.Box3().setFromObject(model); const c = b.getCenter(new THREE.Vector3()); const sz = b.getSize(new THREE.Vector3());
      const span = bottom - top; const tanH = Math.tan((cam.fov * Math.PI / 180) / 2);
      const depth = Math.max(sz.x, sz.z) / 2;
      const d = sz.y / (span * 2 * tanH) + depth;               // distance so the height covers `span` of the panel
      const vis = 2 * (d - depth) * tanH;                       // visible height at the model's front plane
      const mid = (top + bottom) / 2; const camY = c.y - (0.5 - mid) * vis;
      const a = yaw * Math.PI / 180;
      let dist = d, y = camY;
      const place = () => { cam.position.set(c.x + Math.sin(a) * dist, y, c.z + Math.cos(a) * dist);
        controls.target.set(c.x, y, c.z); cam.lookAt(c.x, y, c.z); controls.update(); cam.updateMatrixWorld(true); };
      // perspective makes the first guess short: measure the real on-screen span and correct (converges in 2-3 passes)
      let got = null;
      for (let pass = 0; pass < 6; pass++) {
        place();
        const ex = extents(); const t = Math.min(...ex.map((e) => e.top)), b2 = Math.max(...ex.map((e) => e.bottom));
        got = { top: t, bottom: b2 };
        const k = (b2 - t) / span; const midErr = (t + b2) / 2 - mid;
        if (Math.abs(k - 1) < 0.005 && Math.abs(midErr) < 0.003) break;
        dist = c.z !== undefined ? (dist - depth) * k + depth : dist;
        y -= midErr * 2 * (dist - depth) * tanH;      // model sits low on screen (midErr > 0): lower the camera so it rises
      }
      renderer.render(window.__viewer.scene, cam);
      return { wanted: { top: r3(top), bottom: r3(bottom) }, got: { top: r3(got.top), bottom: r3(got.bottom) }, yaw, distance: r3(dist) };
    },

    compare: (bands = 20) => {
      if (!st) return { error: 'no picture: ref <image> first' };
      const a = imageSilhouette(bands); if (!a.plain) return a;
      const r = imgRect(), p = panel();
      const crop = [(r.y + a.top * r.h - p.top) / p.height, (r.y + a.bottom * r.h - p.top) / p.height];
      const b = modelSilhouette(bands, crop); if (b.empty || b.error) return { error: 'model not visible in its panel', model: b };
      const diff = a.widths.map((w, i) => ({ band: i, picture: w, model: b.widths[i], ratio: w ? r3(b.widths[i] / w) : null }));
      const off = diff.filter((d) => d.ratio != null && (d.ratio > 1.15 || d.ratio < 0.87) && Math.max(d.picture, d.model) > 0.03)
        .map((d) => `band ${d.band} (${Math.round(d.band / bands * 100)}-${Math.round((d.band + 1) / bands * 100)}% down): model ${d.ratio > 1 ? 'wider' : 'narrower'} x${d.ratio}`);
      return { picture: { aspect: a.aspect }, model: { aspect: b.aspect }, aspectRatio: r3(b.aspect / a.aspect), different: off, bands: diff,
        note: 'width per band / figure height; x1 = same. Bands differ > 15% are listed in `different`.' };
    },

    extents: (list) => extents(list),

    // guides [[0.07,"top of head"],[0.2,"chin"]] "head,hand": yellow = picture landmarks, cyan = model part tops
    guides: (lines = [], parts) => {
      const pl = []; if (parts) for (const e of extents(parts)) pl.push([e.top, `${e.part} top`], [e.bottom, `${e.part} bottom`]);
      drawGuides(lines, pl); return { picture: lines.length, model: pl.length };
    },

    palette: (n = 6) => {
      if (!st) return { error: 'no picture: ref <image> first' };
      const { w, h, px } = st.data; const s = imageSilhouette(); const samples = [];
      const bg = s.plain ? s.background : null;
      for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
        const i = (y * w + x) * 4; if (px[i + 3] < 128) continue;
        if (bg && Math.hypot(px[i] - bg[0], px[i + 1] - bg[1], px[i + 2] - bg[2]) < 48) continue;   // skip a plain background
        samples.push([px[i], px[i + 1], px[i + 2]]);
      }
      const ref = kmeans(samples, n); const mod = modelColours();
      const rows = ref.map((c) => {
        const L = toLab(c.rgb); let best = null, bd = Infinity;
        for (const m of mod) { const d = dE(L, toLab(m.rgb)); if (d < bd) { bd = d; best = m; } }
        return { color: hex(c.rgb), share: r3(c.share), nearestMaterial: best ? best.material : null, materialColor: best ? hex(best.rgb) : null,
          deltaE: best ? Math.round(bd) : null };
      });
      drawSwatches(ref.map((c) => ({ ...c, label: `${Math.round(c.share * 100)}%` })), mod.slice(0, 8).map((m) => ({ rgb: m.rgb, share: m.share, label: m.material })));
      return { picture: rows, model: mod.map((m) => ({ material: m.material, color: hex(m.rgb), share: r3(m.share), textured: m.textured })),
        note: 'deltaE: < 10 close, 10-25 noticeably different, > 25 a different colour. Textured materials show their tint only.' };
    },
  };
}
