#!/usr/bin/env node
// eye.mjs: Game Eye browser driver. DEV TOOL, never shipped. Zero dependencies (Node 22+).
// Opens a page in headless Chrome/Edge over the DevTools protocol, waits for window.__eye, runs commands, and
// prints one JSON line per command (also appended to <out>/eye.jsonl). `view` saves a PNG.
//
//   node tools/eye.mjs <url | file.html> [options] <command> [<command> ...]
//   node tools/eye.mjs http://localhost:8080 status probe "aim 0.5 0.5" view
//   node tools/eye.mjs --serve . "viewer.html?model=out/hero.glb" status "orbit 8" scan
//   node tools/eye.mjs --model out/hero.glb parts "orbit 8"        (any model or image, nothing to copy or set up)
//   node tools/eye.mjs dist/game.html "look {\"pos\":[0,6,12],\"target\":[0,0,0]}" view restore
//
// A command is one argument: a name, then numbers or one JSON value. Commands run in-page (see eye.js `help`)
// except these driver commands:
//   view [name]          render a fresh frame and save <out>/<name|view_N>.png
//   orbit <n> [pitch] [dist] [name]   n screenshots around the scene centre (model checks)
//   wait <ms>            let the game run
//   key <Key> [ms]       press a key (KeyboardEvent.key, e.g. w, 7, Space, ArrowUp)
//   click <x> <y>        click at a screen point (0..1)
//   eval <js>            evaluate an expression in the page, return its value
//   console              browser console + exceptions seen so far
//   flag <part> "reason" note a problem with a part: appends to .eye/labels_feedback.jsonl (kept across runs, with the
//                        run folder, page, camera pose and whether the part exists) without touching the model
//   flags [all]          the notes logged for this page (all = every page)
// Options: --out <dir> (default: a new .eye/run_<date>_<time>/ every run)  --size 1280x720  --timeout 45000  --serve <dir> (static server, url is a
// path under it)  --model <file> (open it in the viewer beside this script)  --vendor <dir> (local three.js for --model)
// --gpu (draw with the graphics chip, faster on big scenes; default: in software, the same everywhere)  --browser <exe>  --headed  --port <n> (attach to a Chrome already started with
// --remote-debugging-port=<n>, its first page).
// Exit code: 0 all commands ok; 1 a command failed or the page threw; 2 could not start/load.

import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, existsSync, rmSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, extname, normalize, sep, dirname, basename } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import http from 'node:http';

const argv = process.argv.slice(2);
const opt = { out: null, size: '1280x720', timeout: 45000 };
const cmds = [];
let target = null;
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--headed') opt.headed = true;
  else if (a === '--gpu') opt.gpu = true;
  else if (a.startsWith('--')) opt[a.slice(2)] = argv[++i];
  else if (!target) target = a;
  else cmds.push(a);
}
// --model <file>: serve the file's own folder, with the viewer from beside this script under /__eye/
const mounts = {};
if (opt.model) {
  if (!existsSync(opt.model)) { console.error(`no such file: ${opt.model}`); process.exit(2); }
  if (target) cmds.unshift(target);
  target = `__eye/viewer.html?model=${encodeURIComponent('/' + basename(opt.model))}`;
  opt.serve = dirname(resolve(opt.model)); mounts['/__eye/'] = dirname(fileURLToPath(import.meta.url));
  if (opt.vendor) { mounts['/__vendor/'] = resolve(opt.vendor); target += '&vendor=/__vendor'; }
}
if (!target) { console.error('usage: node eye.mjs <url|file> [options] <command>...   or   node eye.mjs --model <file> <command>...'); process.exit(2); }
const [W, H] = opt.size.split('x').map(Number);
// Every run gets its own new folder (.eye/run_<date>_<time>), so earlier pictures are never overwritten.
// --out <dir> picks a folder yourself; .eye/latest.txt names the newest run.
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '_').slice(0, 15);
let outDir = resolve(opt.out || join('.eye', `run_${stamp}`));
for (let n = 2; !opt.out && existsSync(outDir); n++) outDir = resolve(join('.eye', `run_${stamp}_${n}`));
mkdirSync(outDir, { recursive: true });
const feedbackFile = resolve('.eye', 'labels_feedback.jsonl');   // shared by all runs, never in a run folder
mkdirSync(resolve('.eye'), { recursive: true });
if (!opt.out) writeFileSync(resolve('.eye', 'latest.txt'), outDir + '\n');
const journal = join(outDir, 'eye.jsonl');

function emit(obj) {
  const line = JSON.stringify({ t: new Date().toISOString(), ...obj });
  console.log(line); appendFileSync(journal, line + '\n');
}

// ---------- optional static server (so ES modules and .glb load without file:// limits) ----------
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json',
  '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.css': 'text/css', '.wasm': 'application/wasm', '.ktx2': 'image/ktx2', '.hdr': 'application/octet-stream' };
async function serve(dir) {
  const home = resolve(dir);
  const srv = http.createServer((req, res) => {
    let path; try { path = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname); } catch { res.writeHead(400); return res.end(); }
    const at = Object.keys(mounts).find((m) => path.startsWith(m)), root = at ? mounts[at] : home;
    const p = normalize(join(root, at ? path.slice(at.length) : path));
    if (!p.startsWith(root + sep) && p !== root) { res.writeHead(403); return res.end(); }
    let f = p; try { if (statSync(f).isDirectory()) f = join(f, 'index.html'); } catch { res.writeHead(404); return res.end(); }
    try { const b = readFileSync(f); res.writeHead(200, { 'content-type': MIME[extname(f).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store' }); res.end(b); }
    catch { res.writeHead(404); res.end(); }
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { srv, base: `http://127.0.0.1:${srv.address().port}/` };
}

// ---------- browser ----------
function findBrowser() {
  const c = [opt.browser,
    'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome-stable', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge'];
  return c.find((p) => p && existsSync(p));
}

class CDP {
  constructor(ws) { this.ws = ws; this.id = 0; this.wait = new Map(); this.on = {};
    ws.onmessage = (m) => { const d = JSON.parse(m.data);
      if (d.id && this.wait.has(d.id)) { const { res, rej } = this.wait.get(d.id); this.wait.delete(d.id); d.error ? rej(new Error(d.error.message)) : res(d.result); }
      else if (d.method && this.on[d.method]) this.on[d.method](d.params); };
  }
  send(method, params = {}) { const id = ++this.id; this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((res, rej) => this.wait.set(id, { res, rej })); }
  static open(url) { return new Promise((res, rej) => { const ws = new WebSocket(url); ws.onopen = () => res(new CDP(ws)); ws.onerror = rej; }); }
}

async function launch() {
  if (opt.port) return { port: Number(opt.port), kill() {} };
  const exe = findBrowser();
  if (!exe) throw new Error('No Chrome/Edge found: pass --browser <exe>');
  const prof = mkdtempSync(join(tmpdir(), 'eye-'));
  const args = [opt.headed ? '' : '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${prof}`,
    '--no-first-run', '--no-default-browser-check', opt.gpu ? (process.platform === 'linux' ? '--use-angle=gl' : '') : '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist', '--enable-webgl', '--allow-file-access-from-files', `--window-size=${W},${H}`,
    '--autoplay-policy=no-user-gesture-required', 'about:blank'].filter(Boolean);
  const p = spawn(exe, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  const port = await new Promise((res, rej) => {
    let buf = ''; const to = setTimeout(() => rej(new Error('browser did not open DevTools in 20 s')), 20000);
    p.stderr.on('data', (d) => { buf += d; const m = buf.match(/DevTools listening on ws:\/\/[^:]+:(\d+)\//); if (m) { clearTimeout(to); res(Number(m[1])); } });
    p.on('exit', (c) => rej(new Error(`browser exited (${c})`)));
  });
  return { port, kill() { try { p.kill(); } catch {} setTimeout(() => { try { rmSync(prof, { recursive: true, force: true }); } catch {} }, 800); } };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function parseCmd(s) {
  // name, then tokens split on spaces outside [] {} "". Each token: JSON if it parses, else number, else string.
  const i = s.indexOf(' '); const name = i < 0 ? s : s.slice(0, i); const rest = i < 0 ? '' : s.slice(i + 1).trim();
  if (!rest) return { name, args: [] };
  if (name === 'eval') return { name, args: [rest] };
  const toks = []; let cur = '', depth = 0, inStr = false;
  for (let k = 0; k < rest.length; k++) {
    const ch = rest[k];
    if (inStr) { cur += ch; if (ch === '\\') cur += rest[++k] ?? ''; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') { inStr = true; cur += ch; continue; }
    if (ch === '[' || ch === '{') depth++;
    if (ch === ']' || ch === '}') depth--;
    if (/\s/.test(ch) && depth === 0) { if (cur) toks.push(cur); cur = ''; continue; }
    cur += ch;
  }
  if (depth !== 0 || inStr) throw new Error(`unbalanced brackets or quotes in: ${rest}`);
  if (cur) toks.push(cur);
  const val = (t) => { if (/^[[{"]/.test(t)) return JSON.parse(t); return t !== '' && !isNaN(t) ? Number(t) : t; };
  return { name, args: toks.map(val) };
}

// ---------- main ----------
let browser, server, failed = false, shot = 0;
try {
  let url = target;
  if (opt.serve) { server = await serve(opt.serve); url = server.base + target.replace(/^\/+/, ''); }
  else if (!/^[a-z]+:\/\//i.test(target)) url = pathToFileURL(resolve(target)).href;

  browser = await launch();
  const list = await (await fetch(`http://127.0.0.1:${browser.port}/json/list`)).json();
  const page = list.find((t) => t.type === 'page');
  const cdp = await CDP.open(page.webSocketDebuggerUrl);
  const consoleLog = []; let exceptions = 0;
  cdp.on['Runtime.consoleAPICalled'] = (p) => consoleLog.push({ type: p.type, text: p.args.map((a) => a.value ?? a.description ?? a.type).join(' ').slice(0, 500) });
  cdp.on['Runtime.exceptionThrown'] = (p) => { exceptions++; consoleLog.push({ type: 'exception', text: (p.exceptionDetails.exception?.description || p.exceptionDetails.text).slice(0, 800) }); };
  cdp.on['Log.entryAdded'] = (p) => { if (p.entry.level === 'error') consoleLog.push({ type: 'log-error', text: `${p.entry.text} ${p.entry.url || ''}`.slice(0, 500) }); };
  await cdp.send('Runtime.enable'); await cdp.send('Page.enable'); await cdp.send('Log.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });

  const loaded = new Promise((r) => { cdp.on['Page.loadEventFired'] = r; });
  const t0 = Date.now();
  await cdp.send('Page.navigate', { url });
  // Cancel the losing timer so a successful run can exit before the load deadline.
  let loadTimer;
  const deadline = new Promise(resolve => { loadTimer = setTimeout(resolve, opt.timeout); });
  await Promise.race([loaded, deadline]);
  clearTimeout(loadTimer);
  const ev = async (expression) => {
    const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  let ready = false;
  while (Date.now() - t0 < Number(opt.timeout)) { if (await ev('!!(window.__eye && window.__eye.ready)').catch(() => false)) { ready = true; break; } await sleep(250); }
  if (!ready) {
    emit({ cmd: 'open', ok: false, url, error: `window.__eye not ready after ${opt.timeout} ms (is attachEye called? dev build?)`, console: consoleLog.slice(-20) });
    process.exitCode = 2;
  } else {
    emit({ cmd: 'open', ok: true, url, ms: Date.now() - t0 });
    const run = (name, args) => ev(`window.__eye.run(${JSON.stringify(name)}, ${JSON.stringify(args)})`);
    const png = async (name) => {
      await run('frame', []);
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
      const f = join(outDir, `${name || `view_${++shot}`}.png`); writeFileSync(f, Buffer.from(data, 'base64')); return f;
    };
    for (const raw of cmds) {
      const s = Date.now();
      try {
        const { name, args } = parseCmd(raw);
        let result;
        if (name === 'view') result = { file: await png(args[0]) };
        else if (name === 'orbit') {
          const [n = 8, pitch = 15, dist, base = 'orbit'] = args; const files = [];
          const c = await run('centre', []);
          if (c && c.error) throw new Error(`orbit needs a 'centre' command in the page (viewer.html has one): ${c.error}`);
          const d = dist || c.radius * 2.6;
          try {
            for (let k = 0; k < n; k++) {
              const yaw = (360 / n) * k, y = (yaw * Math.PI) / 180, p = (pitch * Math.PI) / 180;
              const pos = [c.centre[0] + Math.sin(y) * Math.cos(p) * d, c.centre[1] + Math.sin(p) * d, c.centre[2] + Math.cos(y) * Math.cos(p) * d];
              const lr = await run('look', [{ pos, target: c.centre, hold: true }]);
              if (lr && lr.error) throw new Error(`orbit stopped at ${Math.round(yaw)} deg: ${lr.error}`);
              files.push(await png(`${base}_${String(Math.round(yaw)).padStart(3, '0')}`));
            }
          } finally { await run('restore', []); }   // never leave the camera held
          result = { files };
        }
        else if (name === 'wait') { await sleep(args[0] || 1000); result = { waited: args[0] || 1000 }; }
        else if (name === 'key') {
          if (args[0] === undefined) throw new Error('key needs a key name, e.g. key w, key Space, key ArrowUp');
          const key = args[0] === 'Space' ? ' ' : String(args[0]); const code = key === ' ' ? 'Space' : /^[0-9]$/.test(key) ? `Digit${key}` : /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : key;
          await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, text: key.length === 1 ? key : undefined });
          await sleep(args[1] || 80);
          await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code }); result = { key };
        }
        else if (name === 'click') {
          const x = args[0] * W, y = args[1] * H;
          for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased'])
            await cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
          result = { x, y };
        }
        else if (name === 'eval') result = await ev(args[0]);
        else if (name === 'console') result = consoleLog.slice(-50);
        else if (name === 'flag') {
          const [part, ...why] = args;
          if (!part) throw new Error('flag needs a part name and a reason: flag hoodmesh "normals look inverted"');
          const legend = await run('legend', []).catch(() => null);
          const row = Array.isArray(legend) ? legend.find((e) => e.part === String(part)) : null;
          const st = await run('status', []);
          const entry = { t: new Date().toISOString(), part: String(part), reason: why.join(' ') || '(no reason given)',
            known: Array.isArray(legend) ? !!row : null, color: row ? row.color : null, page: target,
            run: outDir, camera: st && st.camera };
          appendFileSync(feedbackFile, JSON.stringify(entry) + '\n');
          result = { logged: feedbackFile, ...entry, ...(Array.isArray(legend) && !row ? { warning: `no part named '${part}' in this page (see legend)` } : {}) };
        }
        else if (name === 'flags') {
          const rows = existsSync(feedbackFile) ? readFileSync(feedbackFile, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
          result = args[0] === 'all' ? rows : rows.filter((r) => r.page === target);
        }
        else result = await run(name, args);
        const bad = result && typeof result === 'object' && !Array.isArray(result) && result.error;
        if (bad) failed = true;
        emit({ cmd: raw, ok: !bad, ms: Date.now() - s, result });
      } catch (e) { failed = true; emit({ cmd: raw, ok: false, error: e.message }); }
    }
    if (exceptions) { failed = true; emit({ cmd: 'summary', ok: false, exceptions, console: consoleLog.filter((c) => c.type === 'exception').slice(-5) }); }
  }
  cdp.ws.close();
} catch (e) { emit({ cmd: 'open', ok: false, error: e.message }); process.exitCode = 2; }
finally { browser && browser.kill(); server && server.srv.close(); if (failed && !process.exitCode) process.exitCode = 1; }
