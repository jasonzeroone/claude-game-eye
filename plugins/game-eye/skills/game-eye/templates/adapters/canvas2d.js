/*@dev-only:start*/
// adapters/canvas2d.js: the eye for 2D <canvas> games. DEV ONLY. No three.js, no dependencies.
//   canvas2dAdapter({ canvas, entities: () => [{ name, x, y, w, h, visible, z?, type? }],
//                     camera?: () => ({ x, y, zoom }), setCamera?: ({ x, y, zoom }) => void })
// World units are whatever the game draws in. Screen = (world - camera) * zoom, in canvas pixels, top-left origin.
// `entities` are hit boxes in draw order (later = on top) unless they carry z (higher = on top).
// Picked automatically by attachEye when opts has getHitboxes (alias of entities) or ctx.

const r3 = (n) => Math.round(n * 1000) / 1000;

export function canvas2dAdapter(opts) {
  const canvas = opts.canvas || (opts.ctx && opts.ctx.canvas);
  const list = () => (opts.entities || opts.getHitboxes || (() => []))() || [];
  const camera = () => Object.assign({ x: 0, y: 0, zoom: 1 }, opts.camera ? opts.camera() : null);
  const marks = [];   // DOM dots { el, until }

  const view = () => {
    const c = camera(); const W = canvas ? canvas.width : innerWidth, H = canvas ? canvas.height : innerHeight;
    return { c, W, H, x0: c.x, y0: c.y, x1: c.x + W / c.zoom, y1: c.y + H / c.zoom };
  };
  const toWorld = (sx, sy) => { const v = view(); return [v.x0 + (sx * v.W) / v.c.zoom, v.y0 + (sy * v.H) / v.c.zoom]; };
  const order = (a) => a.map((e, i) => [e, i]).sort((p, q) => ((q[0].z ?? 0) - (p[0].z ?? 0)) || (q[1] - p[1])).map((p) => p[0]);
  const inside = (e, x, y) => x >= e.x && x <= e.x + e.w && y >= e.y && y <= e.y + e.h;
  const hit = (e, x, y) => ({ hit: e.name, part: e.name, dist: 0, point: [r3(x), r3(y)], normal: null, type: e.type || 'rect' });

  function pruneMarks() {
    const now = performance.now();
    for (let i = marks.length - 1; i >= 0; i--) if (now > marks[i].until) { marks[i].el.remove(); marks.splice(i, 1); }
  }

  return {
    name: 'canvas2d',
    canvas,
    partOf: (e) => e.name,

    stats: () => ({ entities: list().length, marks: marks.length }),

    getPose: () => { const c = camera(); return { pos: [r3(c.x), r3(c.y)], zoom: c.zoom }; },
    setPose: opts.setCamera ? (p) => {
      const c = camera(); opts.setCamera({ x: p.pos ? p.pos[0] : c.x, y: p.pos ? p.pos[1] : c.y, zoom: p.zoom ?? c.zoom });
    } : undefined,

    // Topmost visible entity under a screen point (0..1 of the canvas).
    raycast: (sx, sy) => {
      const [x, y] = toWorld(sx, sy);
      for (const e of order(list())) if (e.visible !== false && inside(e, x, y)) return hit(e, x, y);
      return null;
    },
    // Every visible entity under the point, top first (so label sees overlapped sprites too).
    raycastAll: (sx, sy) => {
      const [x, y] = toWorld(sx, sy);
      return order(list()).filter((e) => e.visible !== false && inside(e, x, y)).map((e) => hit(e, x, y));
    },

    // Entities nearest the view centre first; hidden ones listed with visible:false.
    listObjects: (radius = Infinity, limit = 40) => {
      const v = view(); const cx = (v.x0 + v.x1) / 2, cy = (v.y0 + v.y1) / 2;
      const out = list().map((e) => {
        const ex = e.x + e.w / 2, ey = e.y + e.h / 2, d = Math.hypot(ex - cx, ey - cy);
        return { name: e.name, type: e.type || 'rect', pos: [r3(ex), r3(ey)], dist: r3(d), visible: e.visible !== false,
          inView: e.x + e.w >= v.x0 && e.x <= v.x1 && e.y + e.h >= v.y0 && e.y <= v.y1, size: [r3(e.w), r3(e.h)] };
      }).filter((o) => o.dist <= radius).sort((a, b) => a.dist - b.dist);
      return { count: out.length, things: out.slice(0, limit) };
    },

    parts: (colorFor) => {
      const t = new Map();
      for (const e of list()) {
        const p = t.get(e.name) || { part: e.name, color: colorFor(e.name), tris: null, meshes: 0, hidden: true };
        p.meshes++; if (e.visible !== false) p.hidden = false; t.set(e.name, p);
      }
      return [...t.values()];
    },

    // A dot over the canvas at a world point for ttl s (DOM, never drawn into the game's canvas).
    mark: (pos, color = '#ff00ff', ttl = 5, size = 6) => {
      pruneMarks();
      const v = view(); const r = canvas ? canvas.getBoundingClientRect() : { left: 0, top: 0, width: v.W, height: v.H };
      const px = r.left + ((pos[0] - v.x0) * v.c.zoom / v.W) * r.width, py = r.top + ((pos[1] - v.y0) * v.c.zoom / v.H) * r.height;
      const el = document.createElement('div');
      el.style.cssText = `position:fixed;left:${px - size / 2}px;top:${py - size / 2}px;width:${size}px;height:${size}px;` +
        `border-radius:50%;background:${color};pointer-events:none;z-index:99998`;
      document.body.appendChild(el); marks.push({ el, until: performance.now() + ttl * 1000 });
      return { marks: marks.length };
    },
    // 'mask': a see-through box in each visible entity's colour over the canvas (DOM, a snapshot of this moment).
    setVisualMode: (mode, o = {}) => {
      const old = document.getElementById('eye-mask2d'); if (old) old.remove();
      if (mode !== 'mask') return { error: `canvas2d adapter has no visual mode '${mode}'` };
      if (!o.opacity) return { mask: false };
      const v = view(); const r = canvas ? canvas.getBoundingClientRect() : { left: 0, top: 0, width: v.W, height: v.H };
      const root = document.createElement('div'); root.id = 'eye-mask2d';
      root.style.cssText = `position:fixed;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;` +
        'overflow:hidden;pointer-events:none;z-index:99997';   // clipped to the canvas
      const shownList = list().filter((e) => e.visible !== false);
      for (const e of shownList) {
        const b = document.createElement('div');
        const L = ((e.x - v.x0) * v.c.zoom / v.W) * r.width, T = ((e.y - v.y0) * v.c.zoom / v.H) * r.height;
        b.style.cssText = `position:absolute;left:${L}px;top:${T}px;width:${(e.w * v.c.zoom / v.W) * r.width}px;` +
          `height:${(e.h * v.c.zoom / v.H) * r.height}px;background:${o.colorFor(e.name)};opacity:${o.opacity}`;
        root.appendChild(b);
      }
      document.body.appendChild(root);
      return { mask: true, opacity: o.opacity, meshes: shownList.length };
    },
    onFrame: undefined,   // the core samples frames with requestAnimationFrame instead
    tick: pruneMarks,
  };
}
/*@dev-only:end*/
