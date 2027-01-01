import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const skill = fileURLToPath(new URL('../plugins/game-eye/skills/game-eye/', import.meta.url));

function inspect(t, commands, script = '') {
  const page = mkdtempSync(join(tmpdir(), 'sands overlay '));
  t.after(() => rmSync(page, { recursive: true, force: true, maxRetries: 3 }));
  cpSync(join(skill, 'templates'), join(page, 'templates'), { recursive: true });
  cpSync(join(skill, 'sands', 'overlay.js'), join(page, 'sands', 'overlay.js'));
  writeFileSync(join(page, 'game.html'), `<!doctype html>
    <style>body{margin:0}button{width:100px;height:60px}#cover{position:absolute;left:100px;top:0;width:100px;height:60px}</style>
    <canvas id="game" hidden></canvas><main id="capital">
    <nav class="city-dock"><button data-go="Marches">Marches</button><button data-go="Collection">Army</button><button data-go="Lands" disabled>Lands</button></nav>
    <div id="cover"></div><canvas></canvas></main>
    <script>${script}</script>
    <script type="module" src="./sands/overlay.js"></script>`);
  const output = execFileSync(process.execPath, [
    join(skill, 'templates', 'eye.mjs'), '--serve', '.', 'game.html', '--size', '400x300', '--timeout', '6000', ...commands,
  ], { cwd: page, encoding: 'utf8', timeout: 16000 });
  return output.trim().split('\n').map(JSON.parse).slice(1).map(row => row.result);
}

test('Sands sees topmost screen controls and distinguishes disabled from blocked', t => {
  const [status, { controls }, aim, scan, probe] = inspect(t, ['status', 'controls', 'aim 0.125 0.1', 'scan', 'probe 4 5']);
  assert.equal(status.state.screen, 'Capital');
  assert.equal(controls[0].clickable, true);
  assert.equal(controls[1].blockedBy, 'cover');
  assert.equal(controls[2].disabled, true);
  assert.equal(controls[2].clickable, false);
  assert.equal(aim.hit, 'Marches');
  assert.equal(scan.count, 3);
  assert.deepEqual(Object.values(probe.legend).slice(0, 2), ['Marches', 'cover']);
});

test('Unity replies must match the current request ID and use normalized coordinates', t => {
  const [, first, second, invalid] = inspect(t, [
    'eval window.__gameEyeResponse={id:1,frame:0}; setInterval(()=>{const r=window.__gameEyeRequest; if(r)window.__gameEyeResponse={...r,frame:34}},20)',
    'unity', 'unity 0.2 0.9', 'eval __eye.run("unity", [-1, 2]).then(r => !!r.error)',
  ]);
  assert.deepEqual(first, { id: 1, x: 0.5, y: 0.5, frame: 34 });
  assert.deepEqual(second, { id: 2, x: 0.2, y: 0.9, frame: 34 });
  assert.equal(invalid, true);
});

test('visit waits for the destination and refuses arbitrary actions', t => {
  const [denied, arrival, departure] = inspect(t, [
    'eval __eye.run("visit", ["logout"]).then(r=>!!r.error)', 'visit Marches', 'visit Capital',
  ], `
    const home = document.querySelector('#capital');
    const place = document.createElement('main');
    place.id = 'place';
    place.dataset.page = 'Marches';
    place.innerHTML = '<button class="place-home" data-go="home">Home</button>';
    home.querySelector('button').onclick = () => setTimeout(() => home.replaceWith(place), 50);
    place.querySelector('button').onclick = () => setTimeout(() => place.replaceWith(home), 50);
  `);
  assert.equal(denied, true);
  assert.equal(arrival.screen, 'Marches');
  assert.equal(departure.screen, 'Capital');
});

test('crossing opens the Palace command and waits for the Unity canvas', t => {
  const [result] = inspect(t, ['crossing'], `
    const home = document.querySelector('#capital');
    home.querySelector('nav').innerHTML = '<button data-go="all">All features</button>';
    home.insertAdjacentHTML('beforeend', '<dialog><input><div class="city-results"><button data-go="Capital">Palace</button></div></dialog>');
    home.querySelector('nav button').onclick = () => home.querySelector('dialog').showModal();
    home.querySelector('dialog button').onclick = () => {
      const place = document.createElement('main');
      place.id = 'place';
      place.dataset.page = 'Capital';
      place.innerHTML = '<button data-go="command">Take command</button>';
      home.replaceWith(place);
      place.querySelector('button').onclick = () => setTimeout(() => {
        document.querySelector('#game').hidden = false;
        place.remove();
      }, 100);
    };
  `);
  assert.equal(result.screen, 'Unity');
});

test('actors capture only sprite draws in the latest Capital frame, including offscreen anchors', t => {
  const [, result, , afterExit] = inspect(t, [
    'eval render(0)', 'actors', 'eval document.querySelector("#capital").remove()', 'actors',
  ], `
    const canvas = document.querySelector('#capital canvas');
    canvas.className = 'traffic';
    canvas.style.cssText = 'position:absolute;left:20px;top:10px;width:300px;height:150px';
    canvas.width = 600;
    canvas.height = 300;
    const ctx = canvas.getContext('2d');
    const person = new Image();
    const shadow = document.createElement('canvas');
    window.SandsTravel = { roles: { guard: 0, carrier: 16 }, drawWalker(_, sprite) { return sprite; } };
    window.render = () => new Promise(resolve => {
      SandsTravel.drawWalker(ctx, person, 0, 3);
      requestAnimationFrame(() => requestAnimationFrame(() => {
        ctx.translate(-100, 220);
        SandsTravel.drawWalker(ctx, shadow, 17, 6);
        if (SandsTravel.drawWalker(ctx, person, 17, 6) !== person) throw Error('Render result changed');
        resolve(true);
      }));
    });
  `);
  assert.equal(result.count, 1);
  assert.deepEqual(result.actors, [{ role: 'carrier', x: -30, y: 120, frame: 6 }]);
  assert.equal(afterExit.count, 0);
});

test('clearing the Capital canvas discards actors even without another sprite draw', t => {
  const [, before, , cleared, , redrawn, unchanged] = inspect(t, [
    'eval draw(2)', 'actors', 'eval wipe()', 'actors', 'eval draw(5)', 'actors', 'eval untouched()',
  ], `
    const canvas = document.querySelector('#capital canvas');
    const ctx = canvas.getContext('2d');
    const other = document.createElement('canvas').getContext('2d');
    const clear = other.clearRect;
    window.SandsTravel = { roles: { guard: 0 }, drawWalker(ctx) { ctx.fillRect(0, 0, 2, 2); } };
    window.draw = frame => SandsTravel.drawWalker(ctx, new Image(), 0, frame);
    window.wipe = () => ctx.clearRect(0, 0, canvas.width, canvas.height);
    window.untouched = () => other.clearRect === clear && ctx.getImageData(0, 0, 1, 1).data[3] === 255;
  `);
  assert.equal(before.count, 1);
  assert.equal(cleared.count, 0);
  assert.deepEqual(redrawn.actors.map(actor => actor.frame), [5]);
  assert.equal(unchanged, true);
});
