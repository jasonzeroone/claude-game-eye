// Both runners use the same disposable fixture, current player check and network policy.
import { createRequire } from 'node:module';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { player, playerFiles } from './build.mjs';

// Serve only the four private build assets from the cache. All other content comes
// from the existing preview. Allow navigation reads, never economic actions.
async function intercept(route, origin, directory, enableCrossing) {
  const request = route.request();
  const url = new URL(request.url());
  if (['data:', 'blob:'].includes(url.protocol)) return route.continue();
  if (url.origin !== origin) return route.abort();
  if (request.method() === 'GET') {
    const file = playerFiles.find(f => '/Build/' + f === url.pathname);
    if (!file) return localResponse(route);
    const contentType = file.endsWith('.wasm') ? 'application/wasm' :
      file.endsWith('.js') ? 'text/javascript' : 'application/octet-stream';
    return route.fulfill({ path: join(directory, file), contentType });
  }
  if (request.method() !== 'POST') return route.abort();
  if (url.pathname === '/session') return localResponse(route);
  if (url.pathname !== '/wallet') return route.abort();
  let op;
  try { op = request.postDataJSON()?.op; } catch { return route.abort(); }
  if (!['view', 'refresh'].includes(op)) return route.abort();
  if (!enableCrossing) return localResponse(route);
  const response = await route.fetch({ maxRedirects: 0 });
  if (response.status() >= 300 && response.status() < 400) return route.abort();
  if (!response.ok()) return route.fulfill({ response });
  const json = await response.json();
  // Use the same visual fixture as Checks/Materials-local/crossing.cjs.
  if (json.page === 'Capital') {
    json.crossing = { stamp: 'preview', progress: 0, land: 0, difficulty: 1, boss: -1, service: 0, side: 0 };
  }
  return route.fulfill({ response, json });
}

async function localResponse(route) {
  // Redirects can bypass the original URL check in a browser route.
  const response = await route.fetch({ maxRedirects: 0 });
  if (response.status() >= 300 && response.status() < 400) return route.abort();
  return route.fulfill({ response });
}

export async function withPreview({ era, width, height, snapshot, crossing, touch, recordDir }, task) {
  const { directory, fingerprint, current } = player(era, { snapshot });
  if (!current) console.error('Inspecting an older Unity snapshot against the current browser interface.');
  const entry = join(era, 'Checks/Screen02-local/preview.cjs');
  const fromGame = createRequire(entry);
  const { preview } = fromGame(entry);
  const { chromium } = fromGame('playwright');
  const { outputFiles } = await fromGame('esbuild').build({
    entryPoints: [fileURLToPath(new URL('overlay.js', import.meta.url))],
    format: 'iife', platform: 'browser', bundle: true, write: false,
  });
  const executablePath = ['C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome', '/usr/bin/chromium'].find(path => existsSync(path));
  const server = await preview(0, 2, false, false, true, { overlay: '\n;' + outputFiles[0].text });
  let browser;
  try {
    if (!server.listening) await once(server, 'listening');
    const origin = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({ executablePath, args: ['--disable-background-networking',
      '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--use-angle=swiftshader'] });
    const context = await browser.newContext({
      viewport: { width, height }, serviceWorkers: 'block', hasTouch: !!touch,
      ...(touch !== undefined && { reducedMotion: 'reduce' }),
      ...(recordDir && { recordVideo: { dir: recordDir, size: { width, height } } }),
    });
    if (!context.routeWebSocket) throw Error('Use Playwright with WebSocket routing for isolated replay.');
    await context.routeWebSocket('**/*', socket => socket.close());
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message.slice(0, 220)));
    page.on('console', msg => {
      if (msg.type() === 'error' || /Exception:/.test(msg.text())) errors.push(msg.text().slice(0, 220));
    });
    await page.context().route('**/*', route => intercept(route, origin, directory, crossing));
    await page.goto(origin + '/#review', { waitUntil: 'domcontentloaded' });
    try {
      await page.waitForFunction(() => window.__eye?.ready, null, { timeout: 90000 });
    } catch (error) {
      throw Error('Local preview did not start. ' + (errors.slice(-3).join(' ') || error.message));
    }
    return await task({ page, errors, fingerprint, current });
  } finally {
    try { await browser?.close(); } finally { server.close(); }
  }
}
