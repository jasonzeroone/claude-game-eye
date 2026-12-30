/*@dev-only:start*/
// eye.js: lets Claude look at a running browser game.  DEV ONLY: never ship.  Engine-agnostic core.
// Drop next to the game's code (with the adapters/ folder), then once the game is running:
//   import { attachEye } from './eye.js';
//   attachEye({ THREE, scene, camera, renderer, controls, state, entities, commands })   // three.js game
//   attachEye({ canvas, entities: () => hitboxes, camera: () => ({ x, y, zoom }), state }) // 2D canvas game
//   attachEye({ state, commands })                                                         // anything else
// Drive it from outside with tools/eye.mjs (Chrome DevTools), or by hand in the console:
//   await __eye.run('status')   await __eye.run('probe', [48, 18])
//
// Everything returns plain JSON. Nothing here adds game content or touches the sim RNG.
//
// Adapter contract (all methods optional except name). Pass opts.adapter, or let attachEye pick one:
//   THREE + scene -> three;  getHitboxes or ctx -> canvas2d;  otherwise -> none.
//   name: string
//   canvas?: HTMLCanvasElement                     where labels and marks are drawn over
//   stats?() -> { draws, triangles, geometries, textures, marks, ... }
//   getPose?() -> { pos, dir, yaw, pitch, fov } | null
//   setPose?(p) -> void                             p = { pos, target } | { yaw, pitch } | { fov }
//   raycast?(sx, sy, maxDist) -> { hit, part, dist, point, normal, type, uv? } | null     (sx, sy in 0..1)
//   raycastAll?(sx, sy, maxDist) -> [hit, ...]      every hit up to the first opaque one (label sees through glass)
//   listObjects?(radius, limit) -> { count, things: [{ name, type, pos, dist, visible, inView, size }] }
//   parts?(colorFor) -> [{ part, color, tris, meshes, hidden }]
//   partOf?(object) -> part name
//   mark?(pos, color, ttl, size) -> { marks }
//   setVisualMode?(mode, opts) -> any               'mask' with { opacity, colorFor }
//   onFrame?(fn)                                    call fn(now) on every game render (else the core uses rAF)
//   render?()                                       draw one frame now (before a screenshot)
//   tick?()                                         housekeeping, called every sampled frame

import { threeAdapter } from './adapters/three.js';
import { canvas2dAdapter } from './adapters/canvas2d.js';
import { noneAdapter } from './adapters/none.js';

const RING = 100;
const errors = [];
const push = (kind, msg) => {
  errors.push({ t: Math.round(performance.now()), kind, msg: String(msg).slice(0, 500) });
  if (errors.length > RING) errors.shift();
};
// Capture errors from the moment this module loads, even before attachEye.
if (!window.__eyeErrHooked) {
  window.__eyeErrHooked = true;
  addEventListener('error', (e) => push('error', e.message + (e.filename ? ` @ ${e.filename}:${e.lineno}` : '')));
  addEventListener('unhandledrejection', (e) => push('rejection', e.reason && (e.reason.stack || e.reason.message) || e.reason));
  for (const lvl of ['error', 'warn']) {
    const orig = console[lvl].bind(console);
    console[lvl] = (...a) => { push(lvl, a.map((x) => (x && x.stack) || (typeof x === 'object' ? safeJson(x) : x)).join(' ')); orig(...a); };
  }
}

function safeJson(x) { try { return JSON.stringify(x); } catch { return String(x); } }
const r3 = (n) => Math.round(n * 1000) / 1000;
const bare = (n) => String(n).replace(/\[\d+\]$/, '');   // drop an instance suffix

// Stable colour per part: FNV-1a hash of the name -> hue, so a part has the same colour in every view and session.
// Colour is never the only cue: tags always carry the name too.
export function colorFor(name) {
  let h = 0x811c9dc5;
  for (let i = 0; i < name.length; i++) { h ^= name.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  const hue = h % 360, light = (h >>> 9) & 1 ? 58 : 70, sat = (h >>> 10) & 1 ? 85 : 70;
  return `hsl(${hue}, ${sat}%, ${light}%)`;
}

function pickAdapter(opts) {
  if (opts.adapter) return opts.adapter;
  if (opts.THREE && opts.scene) return threeAdapter(opts);
  if (opts.getHitboxes || opts.ctx) return canvas2dAdapter(opts);
  return noneAdapter(opts);
}

export function attachEye(opts = {}) {
  const A = pickAdapter(opts);
  const no = (what) => ({ error: `${what} not supported by ${A.name} adapter` });
  const frames = [];          // last 120 frame intervals (ms)
  let lastT = 0;
  let held = null;            // camera pose re-applied every frame while set
  let saved = null;           // pose before the first look, for restore()
  const watches = new Map();  // name -> getter
  const notes = [];           // flag notes made in-page (eye.mjs writes them to a file instead)

  function tick(now) {
    if (lastT) { frames.push(now - lastT); if (frames.length > 120) frames.shift(); }
    lastT = now;
    if (held && A.setPose) A.setPose(held);
    if (A.tick) A.tick();
  }
  if (A.onFrame) A.onFrame(tick);
  else { const loop = (t) => { tick(t); requestAnimationFrame(loop); }; requestAnimationFrame(loop); }   // dev-only sampler

  const canvasEl = () => A.canvas || opts.canvas || null;
  const rayAll = (sx, sy, d) => (A.raycastAll ? A.raycastAll(sx, sy, d) : [A.raycast(sx, sy, d)].filter(Boolean));

  // --- label overlay (DOM over the canvas, never inside the scene) -----------------------
  function drawLabels(parts, title, meta = 'tris', notHere = []) {
    let root = document.getElementById('eye-labels'); if (root) root.remove();
    const el = canvasEl();
    const cv = el ? el.getBoundingClientRect() : { left: 0, top: 0, width: innerWidth, height: innerHeight };
    root = document.createElement('div'); root.id = 'eye-labels';
    root.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:99999;font:12px/1.2 system-ui,sans-serif';
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('width', innerWidth); svg.setAttribute('height', innerHeight);
    svg.style.cssText = 'position:absolute;inset:0';
    root.appendChild(svg);
    if (title) {
      const t = document.createElement('div'); t.textContent = title;
      t.style.cssText = 'position:absolute;left:50%;top:8px;transform:translateX(-50%);color:#fff;background:#000a;padding:3px 10px;border-radius:4px;font-size:14px';
      root.appendChild(t);
    }
    const sides = { left: [], right: [] };
    for (const p of parts) (p.x < 0.5 ? sides.left : sides.right).push(p);
    const top = 36, bottom = innerHeight - 12;
    for (const [side, list] of Object.entries(sides)) {
      list.sort((a, b) => a.y - b.y);
      // each tag at its part's height, pushed apart to a minimum gap, then shifted back up if it runs off the bottom
      const gap = Math.min(22, (bottom - top) / Math.max(1, list.length));
      const fs = gap < 15 ? 10 : 12;
      const ys = list.map((p) => Math.max(top, cv.top + p.y * cv.height));
      for (let i = 1; i < ys.length; i++) ys[i] = Math.max(ys[i], ys[i - 1] + gap);
      const over = ys.length ? ys[ys.length - 1] - bottom : 0;
      if (over > 0) for (let i = ys.length - 1; i >= 0; i--) ys[i] = Math.max(top + gap * i, ys[i] - over);
      list.forEach((p, i) => {
        const ax = cv.left + p.x * cv.width, ay = cv.top + p.y * cv.height;
        const ly = ys[i];
        const col = p.color || colorFor(p.name);
        const extra = [meta === 'tris' || meta === 'both' ? (p.tris != null ? `${p.tris.toLocaleString('en')} tris` : '') : '',
          meta === 'cells' || meta === 'both' ? `${p.cells} cells` : ''].filter(Boolean).join(' · ');
        const tag = document.createElement('div');
        const sw = document.createElement('span');
        sw.style.cssText = `display:inline-block;width:${fs - 2}px;height:${fs - 2}px;background:${col};border:1px solid #000;` +
          `border-radius:2px;vertical-align:-1px;margin-${side === 'left' ? 'right' : 'left'}:5px`;
        const txt = document.createElement('span'); txt.textContent = p.name;
        const ex = document.createElement('span'); ex.textContent = extra ? `  ${extra}` : ''; ex.style.cssText = 'opacity:.65;font-size:.9em';
        if (side === 'left') tag.append(sw, txt, ex); else tag.append(txt, ex, sw);
        tag.style.cssText = `position:absolute;top:${ly - fs * 0.75}px;${side}:8px;color:#fff;background:#000c;` +
          `border:1px solid ${col};padding:1px 5px;border-radius:3px;font-size:${fs}px;white-space:nowrap`;
        root.appendChild(tag);
        const tw = tag.getBoundingClientRect().width;
        const lx = side === 'left' ? 8 + tw : innerWidth - 8 - tw;
        const line = document.createElementNS(svgNS, 'line');
        Object.entries({ x1: lx, y1: ly, x2: ax, y2: ay, stroke: col, 'stroke-width': 1.2, 'stroke-opacity': 0.9 }).forEach(([k, v]) => line.setAttribute(k, v));
        const dot = document.createElementNS(svgNS, 'circle');
        Object.entries({ cx: ax, cy: ay, r: 3, fill: col, stroke: '#000', 'stroke-width': 1 }).forEach(([k, v]) => dot.setAttribute(k, v));
        svg.appendChild(line); svg.appendChild(dot);
      });
    }
    if (notHere.length) {
      const f = document.createElement('div');
      f.textContent = `Not visible from here: ${notHere.join(', ')}`;
      f.style.cssText = 'position:absolute;left:50%;bottom:6px;transform:translateX(-50%);max-width:70%;color:#ddd;' +
        'background:#000b;padding:2px 8px;border-radius:3px;font-size:11px;text-align:center';
      root.appendChild(f);
    }
    document.body.appendChild(root);
  }

  // --- commands --------------------------------------------------------------------------
  const cmds = {
    help: () => Object.keys(cmds),

    status: () => {
      const s = frames.length ? [...frames].sort((a, b) => a - b) : [];
      const avg = s.length ? s.reduce((a, b) => a + b, 0) / s.length : 0;
      const st = A.stats ? A.stats() || {} : {};
      const { draws = null, triangles = null, geometries = null, textures = null, marks = 0, ...more } = st;
      const el = canvasEl();
      return {
        fps: avg ? r3(1000 / avg) : null, worstMs: s.length ? r3(s[s.length - 1]) : null,
        p95Ms: s.length ? r3(s[Math.floor(s.length * 0.95)]) : null, samples: s.length,
        draws, triangles, geometries, textures,
        camera: A.getPose ? A.getPose() : null, held: !!held, marks,
        errors: errors.length, lastError: errors[errors.length - 1] || null,
        canvas: el ? [el.width, el.height] : null,
        state: opts.state ? opts.state() : undefined,
        adapter: A.name, ...more,
      };
    },

    // Named things (and the game's own entity list for 3D), nearest first.
    scan: (radius = Infinity, limit = 40) => {
      if (!A.listObjects) return no('scan');
      const r = A.listObjects(radius, limit);
      const ents = A.name === 'three' && opts.entities ? opts.entities() : undefined;
      return { count: r.count, things: r.things, entities: ents };
    },

    // What is at a screen point (0..1, 0..1; default centre).
    aim: (sx = 0.5, sy = 0.5, maxDist) => {
      if (!A.raycast) return no('aim');
      const h = A.raycast(sx, sy, maxDist);
      if (!h) return { hit: null };
      return { hit: h.hit, dist: h.dist, point: h.point, normal: h.normal, type: h.type, uv: h.uv };
    },

    // Text sight: a w×h grid of rays -> one letter per object, '.' = nothing. Plus a depth grid.
    probe: (w = 48, h = 18, maxDist) => {
      if (!A.raycast) return no('probe');
      const legend = {}; const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
      const rows = []; const depth = []; let n = 0; let far = 0; let unlisted = 0;
      const grid = [];
      for (let y = 0; y < h; y++) {
        const row = [];
        for (let x = 0; x < w; x++) {
          const hit = A.raycast((x + 0.5) / w, (y + 0.5) / h, maxDist);
          row.push(hit ? { k: bare(hit.hit), d: hit.dist } : null);
          if (hit && hit.dist > far) far = hit.dist;
        }
        grid.push(row);
      }
      const keyOf = {};
      for (const row of grid) {
        let line = ''; let dl = '';
        for (const c of row) {
          if (!c) { line += '.'; dl += ' '; continue; }
          if (!(c.k in keyOf)) {
            if (n < letters.length) { keyOf[c.k] = letters[n++]; legend[keyOf[c.k]] = c.k; }
            else { keyOf[c.k] = '?'; unlisted++; }          // more than 62 objects: '?' = unlisted, never in legend
          }
          line += keyOf[c.k];
          dl += String(Math.min(9, Math.floor((c.d / (far || 1)) * 10)));
        }
        rows.push(line); depth.push(dl);
      }
      return { w, h, legend, rows, depth, depthNote: `0 = nearest, 9 = ${r3(far)} m`,
        rowNote: 'row 0 = top of screen, column 0 = left', overflow: unlisted > 0, unlisted };
    },

    // Move the camera. {pos:[x,y,z], target:[x,y,z]} or {yaw, pitch} in degrees, {fov}, {hold:true}
    look: (p = {}) => {
      if (!A.setPose) return no('look');
      cmds.unlabel();
      if (!saved) saved = { ...(A.getPose ? A.getPose() : {}), target: null };
      held = p.hold ? p : null;
      A.setPose(p);
      if (A.render) A.render();
      return A.getPose ? A.getPose() : { ok: true };
    },

    restore: () => {
      cmds.unlabel();
      held = null;
      if (saved && A.setPose) { A.setPose({ pos: saved.pos, yaw: saved.yaw, pitch: saved.pitch, fov: saved.fov, zoom: saved.zoom }); saved = null; }
      return A.getPose ? A.getPose() : { ok: true };
    },

    // Render now and wait two frames so a screenshot shows the current state.
    frame: () => new Promise((res) => {
      if (A.render) A.render();
      requestAnimationFrame(() => requestAnimationFrame(() => res({ ok: true })));
    }),

    // A marker at a world point for `ttl` seconds.
    mark: (pos, color = '#ff00ff', ttl = 5, size) => (A.mark ? A.mark(pos, color, ttl, size) : no('mark')),

    // Label every visible part on screen: a ray grid finds the cells each part really owns (so parts hidden behind
    // others are not labelled), then name tags with leader lines are drawn over the canvas as a DOM overlay.
    // by = 'part' (default) or 'material'. Returns shown parts with screen anchors, and the ones not visible here.
    label: (w = 128, h = 72, by = 'part', minCells = 2, title = '', meta = 'tris') => {
      if (!A.raycast) return no('label');
      const keyOf = (hit) => (by === 'material' ? bare(hit.hit) : (hit.part != null ? hit.part : bare(hit.hit).split(':')[0]));
      const cells = new Map();
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const seen = new Set();
        for (const hit of rayAll((x + 0.5) / w, (y + 0.5) / h)) {
          const k = keyOf(hit);
          if (seen.has(k)) continue; seen.add(k);
          if (!cells.has(k)) cells.set(k, []);
          cells.get(k).push([(x + 0.5) / w, (y + 0.5) / h]);
        }
      }
      const table = new Map((A.parts ? A.parts(colorFor) : []).map((p) => [p.part, p]));
      const parts = [];
      for (const [name, list] of cells) {
        if (list.length < minCells) continue;
        const cx = list.reduce((a, c) => a + c[0], 0) / list.length, cy = list.reduce((a, c) => a + c[1], 0) / list.length;
        // anchor on the part itself: its cell nearest the centroid (a ring's centroid is in its hole)
        let best = list[0], bd = Infinity;
        for (const c of list) { const d = (c[0] - cx) ** 2 + (c[1] - cy) ** 2; if (d < bd) { bd = d; best = c; } }
        const info = table.get(by === 'material' ? name.split(':')[0] : name);
        parts.push({ name, x: r3(best[0]), y: r3(best[1]), cells: list.length, color: colorFor(name), tris: info ? info.tris : null });
      }
      const seenParts = new Set(parts.map((p) => (by === 'material' ? p.name.split(':')[0] : p.name)));
      const notHere = [...table.keys()].filter((k) => !seenParts.has(k)).sort()
        .map((k) => (table.get(k).hidden ? `${k} (hidden)` : k));
      drawLabels(parts, title, meta, notHere);
      return { shown: parts.length, parts: parts.sort((a, b) => b.cells - a.cells), notVisibleHere: notHere };
    },
    unlabel: () => { const o = document.getElementById('eye-labels'); if (o) o.remove(); return { ok: true }; },

    // Every part: stable colour, triangles, mesh count, hidden. Same colours as label and mask.
    legend: () => (A.parts ? A.parts(colorFor).sort((a, b) => a.part.localeCompare(b.part)) : no('legend')),

    // Object-ID pass: tint every visible part with its colour (0.45 default; 1 = flat ID colours). `mask 0` = off.
    mask: (opacity = 0.45) => (A.setVisualMode ? A.setVisualMode('mask', { opacity, colorFor }) : no('mask')),

    errors: (clear = false) => { const e = [...errors]; if (clear) errors.length = 0; return e; },

    watch: (name, expr) => { watches.set(name, new Function(`return (${expr});`)); return [...watches.keys()]; },
    watched: () => { const o = {}; for (const [k, f] of watches) { try { o[k] = f(); } catch (e) { o[k] = `ERR ${e.message}`; } } return o; },

    // In-page note. Run through eye.mjs, `flag` is handled by the driver and saved to .eye/labels_feedback.jsonl.
    flag: (part, ...why) => {
      const n = { t: new Date().toISOString(), part: String(part ?? ''), reason: why.join(' ') || '(no reason given)' };
      notes.push(n); console.info('[eye flag]', n.part, n.reason);
      return { ...n, saved: 'in page only (use eye.mjs to keep it in .eye/labels_feedback.jsonl)', notes: notes.length };
    },
  };
  if (opts.commands) Object.assign(cmds, opts.commands);   // game-specific: spawn, tp, fast(n), scene jumps

  window.__eye = {
    ready: true,
    cmds,
    adapter: A.name,
    partOf: (o, id) => (A.partOf ? A.partOf(o, id) : String(o && o.name)),
    colorFor,
    async run(name, args = []) {
      const f = cmds[name];
      if (!f) return { error: `unknown command '${name}'`, commands: Object.keys(cmds) };
      try { return await f(...(Array.isArray(args) ? args : [args])); }
      catch (e) { push('eye', e.stack || e.message); return { error: e.message }; }
    },
  };
  return window.__eye;
}
/*@dev-only:end*/
