import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { renderDashboard } from '../plugins/game-eye/skills/game-eye/qa/dashboard.mjs';

const driver = fileURLToPath(new URL('../plugins/game-eye/skills/game-eye/templates/eye.mjs', import.meta.url));
const run = { name: 'Sands', created: '2026-12-29T01:00:00Z', notes: [], history: [] };
const shot = { id: 'Palace', size: '390x844', after: 'after.png', issues: [] };
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1N8AAAAASUVORK5CYII=';

function inspect(t, data, size, ...expressions) {
  const project = mkdtempSync(join(tmpdir(), 'game eye report '));
  t.after(() => rmSync(project, { recursive: true, force: true, maxRetries: 3 }));
  for (const file of ['before.png', 'after.png', 'diff.png']) writeFileSync(join(project, file), Buffer.from(png, 'base64'));
  // Signal readiness to the test driver before entering the offline report's CSP.
  const html = renderDashboard(data).replace('<head>', '<head><script>window.__eye={ready:true}</script>');
  writeFileSync(join(project, 'report.html'), html);
  return execFileSync(process.execPath, [driver, 'report.html', '--size', size, '--timeout', '5000',
    ...expressions.map(e => 'eval ' + e)], {
    cwd: project, encoding: 'utf8', timeout: 60000,
  }).trim().split('\n').map(JSON.parse).slice(1).map(row => row.result);
}

test('the first local capture displays safely at phone width without inventing a comparison', t => {
  const name = '</script><img src=https://example.invalid/><script>window.bad=true</script>';
  const [title, visible, loaded, overflow, injected] = inspect(t, { ...run, name, frames: [shot] }, '320x568',
    'document.querySelector("h1").textContent', 'document.body.innerText',
    'Array.from(document.images).some(i => i.src.endsWith("/after.png") && i.naturalWidth)',
    'document.documentElement.scrollWidth > innerWidth',
    '!!window.bad || !!document.querySelector("[src^=https]")');
  assert.equal(title, name);
  assert.match(visible, /First capture/i);
  assert.match(visible, /Palace/);
  assert.doesNotMatch(visible, /pixels changed/i);
  assert.equal(loaded, true);
  assert.equal(overflow, false);
  assert.equal(injected, false);
});

const difference = { ...shot, before: 'before.png', diff: 'diff.png', changed: 1.25 };
const toggle = label => `document.querySelector('button[aria-label="${label}"]').click()`;

test('split comparison opens a real diff and recording with a keyboard-accessible divider', t => {
  const [visible, split, , diff, , playback] = inspect(t, { ...run, baseline: '2026-12-28T01:00:00Z',
    frames: [{ ...difference, recording: '390x844/tour.webm' }] }, '1366x768',
    'document.body.innerText', 'document.querySelector("input[type=range]").value',
    toggle('Difference'), 'document.querySelector("figure img").getAttribute("src")',
    toggle('Recording'), 'document.querySelector("video[controls]").getAttribute("src")');
  assert.match(visible, /1\.25%/);
  assert.equal(split, '50');
  assert.equal(diff, 'diff.png');
  assert.equal(playback, '390x844/tour.webm');
});

const issue = { id: 'nav', title: 'Blocked Palace', detail: 'The dock intercepts the tap.',
  severity: 'warning', status: 'new', rect: [10, 20, 160, 75] };
test('a status filter finds the affected frame and locates the control on the right capture', t => {
  const [, active, , mark, , , resolved, , missing, overflow] = inspect(t, {
    ...run, baseline: '2026-12-28T01:00:00Z', frames: [
      { ...difference, issues: [{ ...issue, status: 'resolved' }] },
      { ...difference, id: 'Lands', issues: [issue], metrics: { controls: 13 } },
      { id: 'Army', size: '320x568', issues: [{ ...issue, rect: undefined, status: 'unverified' }] },
    ] }, '390x844', toggle('New'), 'document.body.innerText', toggle('Locate Blocked Palace'),
    'document.querySelector("figure [role=img]").getBoundingClientRect().width > 0',
    toggle('Resolved'), toggle('Locate Blocked Palace'), 'document.querySelector("figure img").getAttribute("src")',
    toggle('Unverified'), 'document.body.innerText', 'document.documentElement.scrollWidth > innerWidth');
  assert.match(active, /Lands/);
  assert.match(active, /controls/i);
  assert.equal(mark, true);
  assert.equal(resolved, 'before.png');
  assert.match(missing, /No capture available/);
  assert.equal(overflow, false);
});

test('history links stay local while the Unity inspection remains part of issue review', t => {
  const dated = { created: run.created, issues: 1, new: 1, resolved: 0, frames: 1 };
  const [review, , history, links, , media, overflow] = inspect(t, {
    ...run, notes: ['Editor only'], frames: [{ ...shot, after: '//host/share.png', recording: 'http://example.invalid/play.webm' }],
    editor: { href: 'editor.json', summary: { cameras: 2 },
      findings: [{ ...issue, title: 'Camera clipping', status: 'observed', rect: undefined }] },
    history: [
      { ...dated, href: 'report.html' },
      { ...dated, href: '../older/report.html', created: '2026-12-27T01:00:00Z' },
      { ...dated, href: 'javascript:alert(1)//.html' },
      { ...dated, href: '../../private/report.html' },
    ],
  }, '320x568', toggle('Observed') + ' || document.body.innerText', toggle('History'), 'document.body.innerText',
  'Array.from(document.links, a => a.getAttribute("href"))', toggle('Review'),
  'document.querySelectorAll("video,img").length', 'document.documentElement.scrollWidth > innerWidth');
  assert.match(review, /cameras/i);
  assert.match(review, /Camera clipping/);
  assert.match(history, /recorded findings/i);
  assert.ok(links.includes('../older/report.html') && links.includes('editor.json'));
  assert.ok(links.every(link => ['report.html', '../older/report.html', 'editor.json'].includes(link)));
  assert.equal(media, 0);
  assert.equal(overflow, false);
});

test('verified fixes link to the captured problem even when the baseline was clear', t=>{
  const [, src] = inspect(t,{...run,baseline:run.created,frames:[
    {...difference,issues:[{...issue,status:'resolved',evidence:'diff.png'}]},
  ]},'1280x720',toggle('Locate Blocked Palace'),'document.querySelector("figure img").getAttribute("src")');
  assert.equal(src,'diff.png');
});

test('changed checkpoints display the pixel difference and largest channel change', t=>{
  const [list, caption] = inspect(t,{...run,baseline:run.created,frames:[{...difference,maxDelta:12}]},
    '1280x720','document.getElementById("list").innerText','document.getElementById("change").innerText');
  assert.match(list,/1.25%/);
  assert.match(caption,/12\/255/);
});
