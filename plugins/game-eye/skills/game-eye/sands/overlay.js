// Only injected into the disposable loopback WebGL preview, never the game build.
import { attachEye } from '../templates/eye.js';

const find = selector => document.querySelector(selector);
const round = n => Math.round(n * 1000) / 1000;
const control = 'button, input:not([type=hidden]), select, a[href], [role=button]';
const names = new Map([['Collection', 'Army'], ['Capital', 'Palace'], ['home', 'Capital']]);

function state() {
  const home = find('#capital');
  const page = home ? 'Capital' : find('#place')?.dataset.page ?? null;
  const scene = find('#capital .city-scene')?.getBoundingClientRect();
  const world = find('#capital .city-world')?.getBoundingClientRect();
  const zoom = scene && world?.width && world.height
    ? round(scene.width / Math.max(world.width, world.height * 1672 / 941)) : null;
  const screen = find('.march-command-host') ? 'Command' : home ? 'Capital' : names.get(page) ?? page ?? 'Unity';
  return { screen, page, viewport: [innerWidth, innerHeight], dialog: !!find('dialog[open]'), zoom };
}

// Never include input values, unbounded player text or the wallet snapshot.
function nameOf(node) {
  const go = node.dataset.go;
  if (go) return names.get(go) ?? go.slice(0, 48);
  return (node.dataset.site || node.id || node.getAttribute('aria-label') ||
    node.classList[0] || node.localName).slice(0, 64);
}

function topAt(x, y) {
  const node = document.elementFromPoint(x, y);
  return node?.closest(control) ?? node;
}

function controls() {
  const root = find('#capital, #place');
  const rows = [];
  const occurrences = new Map();
  for (const node of root?.querySelectorAll(control) ?? []) {
    const name = nameOf(node);
    const key = node.id || node.dataset.go || node.dataset.site || node.classList[0] || name;
    const occurrence = 1 + (occurrences.get(key) ?? 0);
    occurrences.set(key, occurrence);
    if (!node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
    const { left, top, width, height, bottom, right } = node.getBoundingClientRect();
    if (!width || !height || right <= 0 || bottom <= 0 || left >= innerWidth || top >= innerHeight) continue;
    const x = left + width / 2, y = top + height / 2;
    const disabled = node.matches(':disabled, [aria-disabled=true]') || !!node.closest('[inert]');
    const samples = [[x, y], [x - width * .3, y], [x + width * .3, y],
      [x, y - height * .3], [x, y + height * .3]].map(([px, py]) => {
      const hit = topAt(px, py);
      return hit === node ? null : hit ? nameOf(hit) : 'offscreen';
    });
    const blockedBy = samples[0];
    rows.push({
      id: `html:${key.slice(0, 80)}:${occurrence}`, name, go: node.dataset.go?.slice(0, 48) ?? null,
      rect: [left, top, width, height].map(round), center: [round(x / innerWidth), round(y / innerHeight)],
      clickable: !disabled && !blockedBy, disabled, blockedBy,
      clipped: left < -1 || top < -1 || right > innerWidth + 1 || bottom > innerHeight + 1,
      hitCount: samples.filter(value => value === null).length, sampleCount: samples.length,
      blockers: [...new Set(samples.filter(Boolean))],
    });
    if (rows.length === 160) break;
  }
  return { count: rows.length, controls: rows, blocked: rows.filter(r => !r.disabled && r.blockedBy).map(r => r.name) };
}

const validPoint = (x, y) => [x, y].every(v => Number.isFinite(v) && v >= 0 && v <= 1);
function raycast(sx, sy) {
  if (!validPoint(sx, sy)) return null;
  const x = Math.min(innerWidth - 1, sx * innerWidth), y = Math.min(innerHeight - 1, sy * innerHeight);
  const node = topAt(x, y);
  if (!node) return null;
  const hit = nameOf(node);
  return { hit, part: hit, point: [round(x), round(y)], type: node.localName, dist: null };
}

function listObjects(_radius, limit) {
  const { count, controls: rows } = controls();
  return { count, things: rows.slice(0, Math.max(0, limit)).map(({ name, rect, blockedBy, disabled }) => ({
    name, type: 'control', pos: rect.slice(0, 2), size: rect.slice(2), blockedBy, disabled,
  })) };
}

async function waitFor(read, timeout) {
  const end = performance.now() + timeout;
  do {
    const result = read();
    if (result) return result;
    await new Promise(resolve => setTimeout(resolve, 30));
  } while (performance.now() < end);
  return null;
}

let requestId = 0, pending = false;
async function unity(x = 0.5, y = 0.5) {
  if (!validPoint(x, y)) return { error: 'Unity coordinates must be between 0 and 1' };
  if (pending) return { error: 'Another Unity probe is pending' };
  const id = ++requestId;
  pending = true;
  window.__gameEyeResponse = null;
  window.__gameEyeRequest = { id, x, y };
  try {
    const response = await waitFor(() => window.__gameEyeResponse?.id === id && window.__gameEyeResponse, 6000);
    return response ?? { error: 'Unity probe timed out. Run the instrumented development build.' };
  } finally {
    pending = false;
    if (window.__gameEyeRequest?.id === id) window.__gameEyeRequest = null;
  }
}

const destinations = new Map([
  ['Capital', 'home'], ['Army', 'Collection'], ['Marches', 'Marches'], ['Lands', 'Lands'],
]);

// Reduced motion paints the city onto a static background and skips the animated canvases.
function capitalReady() {
  return find('#capital canvas') || (find('#capital .city-scene')?.style.backgroundImage &&
    find('#capital #city-motion:not([hidden])'));
}

async function arrive(screen) {
  return await waitFor(() => {
    if (find('#capital[aria-busy=true], #place[aria-busy=true], #place .place-scene.loading')) return;
    if (screen === 'Capital' && !capitalReady()) return;
    const current = state();
    if (current.screen === screen) return current;
  }, 12000) ?? { error: 'Timed out waiting for ' + screen };
}

async function visit(screen) {
  const go = destinations.get(screen);
  if (!go) return { error: 'Visit Capital, Marches, Army or Lands' };
  if (state().screen === screen) return arrive(screen);
  if (find('dialog[open]')) return { error: 'Close the open dialog before navigating' };
  const selector = go === 'home' ? '#place .place-home[data-go=home]' :
    `:is(#capital .city-dock, #place .place-dock) button[data-go="${go}"]`;
  const link = find(selector);
  if (!link || link.disabled) return { error: 'Navigation unavailable for ' + screen };
  link.click();
  return arrive(screen);
}

async function crossing() {
  const home = await visit('Capital');
  if (home.error) return home;
  if (home.dialog) return { error: 'Close the open dialog before entering the crossing' };
  find('#capital .city-dock [data-go=all]')?.click();
  const search = find('#capital dialog[open] input');
  if (!search) return { error: 'Capital feature list is unavailable' };
  search.value = 'Capital';
  search.dispatchEvent(new Event('input', { bubbles: true }));
  const palace = find('#capital .city-results button[data-go=Capital]');
  if (!palace || palace.disabled) return { error: 'Palace is unavailable' };
  palace.click();
  const room = await arrive('Palace');
  if (room.error) return room;
  find('#place dialog.place-panel[open] .place-bar button[aria-label=Close]')?.click();
  const command = find('#place[data-page=Capital] button[data-go=command]');
  if (!command || command.disabled || find('dialog[open]')) return { error: 'No crossing in the preview fixture' };
  command.click();
  if (!await waitFor(() => !find('#place, #capital') && find('#game')?.checkVisibility(), 12000)) {
    return { error: 'The Unity canvas did not return after entering the crossing' };
  }
  await window.__eye.cmds.frame();
  return state();
}

// The preview loads travel.js before this script. nile.js then captures drawWalker.
// Record each sprite's foot anchor before terrain cutouts, HUD overlays and cropping.
const draws = new WeakMap();
function observeCanvas(ctx) {
  const batch = { time: null, sprites: [] };
  const clear = ctx.clearRect;
  // Nile starts each traffic pass by clearing this canvas, even on empty frames.
  // Only wrap the observed instance. A paused canvas retains its last draw.
  const installed = Reflect.set(ctx, 'clearRect', function (...args) {
    const result = clear.apply(this, args);
    if (this === ctx) batch.sprites.length = 0;
    return result;
  });
  if (!installed) return null;
  draws.set(ctx.canvas, batch);
  return batch;
}

function observeWalkers(travel) {
  if (!travel?.drawWalker || !travel.roles) return;
  const draw = travel.drawWalker;
  const roles = Object.entries(travel.roles).sort((a, b) => b[1] - a[1]);
  travel.drawWalker = function (ctx, image, pose, frame) {
    const result = draw.apply(this, arguments);
    if (!(image instanceof HTMLImageElement)) return result; // shadows use a canvas
    if (!ctx.canvas.closest?.('#capital')) return result;
    const batch = draws.get(ctx.canvas) ?? observeCanvas(ctx);
    if (!batch) return result;
    const time = document.timeline.currentTime;
    if (batch.time !== time) {
      batch.time = time;
      batch.sprites.length = 0;
    }
    if (batch.sprites.length < 128) {
      const { e, f } = ctx.getTransform();
      const role = roles.find(([, base]) => pose >= base)?.[0] ?? 'unknown';
      batch.sprites.push({ role, e, f, frame });
    }
    return result;
  };
}

function actors() {
  const actors = [];
  for (const canvas of document.querySelectorAll('#capital canvas')) {
    const batch = draws.get(canvas);
    if (!batch || !canvas.width || !canvas.height) continue;
    const rect = canvas.getBoundingClientRect();
    for (const { role, e, f, frame } of batch.sprites) {
      const x = round(rect.left + e * rect.width / canvas.width);
      const y = round(rect.top + f * rect.height / canvas.height);
      actors.push({ role, x, y, frame });
    }
  }
  return { source: 'Capital sprite draws', units: 'viewport CSS pixels', count: actors.length, actors };
}

function start() {
  if (find('#intro') || !(capitalReady() || find('#place[data-page]'))) {
    setTimeout(start, 80);
    return;
  }
  const eye = attachEye({
    adapter: { name: 'sands', canvas: find('#game'), raycast, listObjects },
    state, commands: { controls, unity, visit, crossing, actors },
  });
  // The DOM provides stacking order, with no physical depth.
  const probe = eye.cmds.probe;
  eye.cmds.probe = (w = 48, h = 18) => {
    if (![w, h].every(Number.isInteger) || w < 1 || h < 1 || w * h > 10000) return { error: 'Invalid probe grid' };
    const result = probe(w, h);
    return { ...result, depth: null, depthNote: 'DOM hit test only. Use unity for scene geometry.' };
  };
}

if (location.hostname === '127.0.0.1') {
  observeWalkers(window.SandsTravel);
  start();
}
