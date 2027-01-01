import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';

const read=name=>readFileSync(new URL(name,import.meta.url),'utf8').replace(/\r\n?/g,'\n');
const styles=read('./dashboard.css');
const script=read('./dashboard.js');
const hash=value=>createHash('sha256').update(value).digest('base64');

export function render(report) {
  const data=JSON.stringify(report).replaceAll('<','\\u003c');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; img-src 'self' blob:; media-src 'self' blob:; style-src 'sha256-${hash(styles)}'; script-src 'sha256-${hash(script)}'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Game Eye · Studio</title><style>${styles}</style></head>
<body>
<header><div class="bar">
  <strong><svg width="36" height="30" viewBox="0 0 40 30" fill="none" aria-hidden="true"><path d="M2 15Q20 -10 38 15Q20 40 2 15Z" stroke="currentColor" stroke-width="3"/><circle cx="20" cy="15" r="7" fill="currentColor"/><circle cx="22" cy="12" r="2" fill="#183433"/></svg> Game Eye</strong>
  <span class="tag">Studio / 5.9</span><span class="spacer"></span>
  <label class="button">Open reports<input id="import" type="file" accept="application/json" multiple></label>
  <button id="export">JSON ↓</button><button id="print">Print / PDF</button>
</div></header>
<main>
<p id="message" role="status"></p>
<div class="bar"><div class="spacer"><div class="eyebrow" id="stamp"></div><h1 id="name"></h1>
<div id="meta"></div></div><select aria-label="Open project" id="project" hidden></select><b id="state"></b></div>
<div class="grid" id="scores"></div>
<nav><a href="#findings">Findings</a><a href="#evidence">Evidence</a><a href="#compare">Compare</a><a href="#history">History</a><a href="#gate">Release checks</a></nav>
<div class="layout">
<div><section id="findings">
<div class="bar"><h2 class="spacer">Findings</h2><span id="count"></span></div>
<div class="bar filters"><input id="search" type="search" placeholder="Find an issue or file" aria-label="Search findings">
<select id="severity" aria-label="Severity"><option value="">All severities</option><option>error</option><option>warning</option><option>info</option></select>
<select id="status" aria-label="Status"><option value="active">Active</option><option value="">All states</option><option>new</option><option>observed</option><option>open</option><option>resolved</option><option>unverified</option></select></div>
<div id="issues"></div></section>
<section id="evidence"><h2>Evidence</h2><div id="modules"></div></section>
<section id="compare"><h2>Compare recordings</h2><p>Choose two local videos to review at the same time.</p>
<div class="pair"><div><input aria-label="Before video" type="file" accept="video/*" id="before"><video muted controls id="left"></video></div>
<div><input aria-label="After video" type="file" accept="video/*" id="after"><video muted controls id="right"></video></div></div>
<button id="sync">Play together</button> <button id="reset">Rewind</button></section>
</div>
<aside><section id="history"><h2>History</h2><div id="trend"></div></section>
<section id="gate"><h2>Release checks</h2><div id="checks"></div></section>
<section><h2>Performance</h2><div id="performance"></div></section></aside>
</div>
<footer>Game Eye 5.9 · Local report · Results apply to the recorded workload and configured checks.</footer>
</main>
<script id="data" type="application/json">${data}</script><script>${script}</script></body></html>`;
}
