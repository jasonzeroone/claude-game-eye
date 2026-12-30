#!/usr/bin/env node
// model-report.mjs: a text report on a .glb / .gltf file, so Claude can see why a model is heavy or broken
// without rendering it. Zero dependencies (Node 22+). DEV TOOL: never ship it.
//
//   node model-report.mjs model.glb                         parts, triangles, draw calls, materials, textures, findings
//   node model-report.mjs model.glb --deep                  + glTF-Transform's spec validator, if this project has
//                                                            @gltf-transform/cli installed (nothing is downloaded)
//   node model-report.mjs model.glb --budget-tris 50000 --budget-draws 60 --budget-tex 2048 --budget-mb 8
//   node model-report.mjs model.glb --deep --require-pass   also exit 3 if the validator finds errors (budgets always do)
//   --json   print JSON instead of Markdown     --out <dir>   write the report there (default: a new .eye/report_<time>/)
//
// Part names match game-eye's `legend` and `label` (three.js GLTFLoader naming), so findings line up with pictures.
// Exit codes: 0 report written, 1 could not read the model, 2 --deep tool could not start, 3 a check did not pass.

import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync } from 'node:fs';
import { resolve, dirname, join, basename, extname } from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

const GT_VERSION = '4.5.1';   // the glTF-Transform CLI --deep was tested with

// --- args -------------------------------------------------------------------------------
const argv = process.argv.slice(2);
const opt = { budgets: {} };
const files = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--deep') opt.deep = true;
  else if (a === '--require-pass') opt.requirePass = true;
  else if (a === '--json') opt.json = true;
  else if (a === '--out') opt.out = argv[++i];
  else if (a.startsWith('--budget-')) opt.budgets[a.slice(9)] = Number(argv[++i]);
  else if (a === '-h' || a === '--help') { console.log(readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1, 14).join('\n')); process.exit(0); }
  else files.push(a);
}
if (!files.length) { console.error('usage: node model-report.mjs <model.glb|.gltf> [--deep] [--budget-tris N] [--require-pass] [--json]'); process.exit(1); }
const file = resolve(files[0]);

// --- read the file ----------------------------------------------------------------------
let gltf, bin = null, fileBytes;
try {
  const buf = readFileSync(file); fileBytes = buf.length;
  if (buf.readUInt32LE(0) === 0x46546c67) {             // 'glTF' binary
    let o = 12;
    while (o < buf.length) {
      const len = buf.readUInt32LE(o), type = buf.readUInt32LE(o + 4);
      const chunk = buf.subarray(o + 8, o + 8 + len);
      if (type === 0x4e4f534a) gltf = JSON.parse(chunk.toString('utf8'));
      else if (type === 0x004e4942) bin = chunk;
      o += 8 + len;
    }
  } else gltf = JSON.parse(buf.toString('utf8'));
  if (!gltf || !gltf.asset) throw new Error('not a glTF 2.0 file');
} catch (e) { console.error(`ERR_EYE_REPORT_READ_01: cannot read ${file}: ${e.message}`); process.exit(1); }

const bufferData = (gltf.buffers || []).map((b, i) => {
  if (b.uri == null) return bin;
  if (b.uri.startsWith('data:')) return Buffer.from(b.uri.split(',')[1], 'base64');
  try { return readFileSync(join(dirname(file), decodeURIComponent(b.uri))); } catch { return null; }
});
const viewBytes = (vi) => {
  const v = gltf.bufferViews?.[vi]; const b = v && bufferData[v.buffer];
  return b ? b.subarray(v.byteOffset || 0, (v.byteOffset || 0) + v.byteLength) : null;
};

// --- names, exactly as three.js GLTFLoader + game-eye's partOf make them ------------------
const used = {};
const unique = (n) => { const s = String(n || '').replace(/\s/g, '_').replace(/[\[\].:\/]/g, '');
  if (s in used) return `${s}_${++used[s]}`; used[s] = 0; return s; };
const GENERIC = /^(mesh|object|node|primitive|geometry)?[_. ]?\d*([_. ]\d+)*$/i;
const nodes = gltf.nodes || [];
const parentOf = new Map(); nodes.forEach((n, i) => (n.children || []).forEach((c) => parentOf.set(c, i)));
const nodeName = new Map();
const scene = gltf.scenes?.[gltf.scene ?? 0];
const visit = (i) => { if (nodes[i].name) nodeName.set(i, unique(nodes[i].name)); (nodes[i].children || []).forEach(visit); };
(scene ? scene.nodes : nodes.map((_, i) => i).filter((i) => !parentOf.has(i))).forEach(visit);
function partOfNode(i) {
  for (let n = i; n != null; n = parentOf.get(n)) { const nm = nodeName.get(n); if (nm && !GENERIC.test(nm)) return nm; }
  return nodeName.get(i) || `node_${i}`;
}

// --- geometry ---------------------------------------------------------------------------
const acc = gltf.accessors || [];
const parts = new Map();   // part -> { part, meshes, draws, tris, verts, materials:Set }
const matUse = new Map();  // material index -> Set(part)
let tris = 0, verts = 0, draws = 0;
const findings = [];
const unindexed = [], noNormals = [], noUV = [];
nodes.forEach((n, i) => {
  if (n.mesh == null) return;
  const mesh = gltf.meshes[n.mesh]; const part = partOfNode(i);
  const p = parts.get(part) || { part, meshes: 0, draws: 0, tris: 0, verts: 0, materials: new Set() };
  p.meshes++;
  for (const pr of mesh.primitives) {
    const mode = pr.mode ?? 4; const vc = acc[pr.attributes.POSITION]?.count || 0;
    const ic = pr.indices != null ? acc[pr.indices].count : vc;
    const t = mode === 4 ? ic / 3 : mode === 5 || mode === 6 ? Math.max(0, ic - 2) : 0;
    p.draws++; p.tris += t; p.verts += vc; draws++; tris += t; verts += vc;
    if (pr.indices == null) unindexed.push(part);
    if (!pr.attributes.NORMAL) noNormals.push(part);
    if (pr.material != null) {
      p.materials.add(pr.material);
      if (!matUse.has(pr.material)) matUse.set(pr.material, new Set()); matUse.get(pr.material).add(part);
      const m = gltf.materials[pr.material]; const pbr = m.pbrMetallicRoughness || {};
      if ((pbr.baseColorTexture || m.normalTexture) && !pr.attributes.TEXCOORD_0) noUV.push(part);
    }
  }
  parts.set(part, p);
});

// --- textures ---------------------------------------------------------------------------
function imageSize(b) {
  if (!b || b.length < 24) return null;
  if (b.readUInt32BE(0) === 0x89504e47) return [b.readUInt32BE(16), b.readUInt32BE(20)];                       // PNG
  if (b[0] === 0xff && b[1] === 0xd8) {                                                                       // JPEG
    for (let o = 2; o < b.length - 9;) {
      if (b[o] !== 0xff) { o++; continue; }
      const m = b[o + 1], len = b.readUInt16BE(o + 2);
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [b.readUInt16BE(o + 7), b.readUInt16BE(o + 5)];
      o += 2 + len;
    }
  }
  if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {                        // WebP
    const k = b.toString('ascii', 12, 16);
    if (k === 'VP8X') return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
    if (k === 'VP8L') { const v = b.readUInt32LE(21); return [1 + (v & 0x3fff), 1 + ((v >> 14) & 0x3fff)]; }
    if (k === 'VP8 ') return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
  }
  return null;
}
const count = (a) => { const c = new Map(); for (const x of a) c.set(x, (c.get(x) || 0) + 1); return [...c].map(([k, n]) => (n > 1 ? `${k} ×${n}` : k)); };
const SLOTS = [['baseColor', (m) => m.pbrMetallicRoughness?.baseColorTexture], ['metalRough', (m) => m.pbrMetallicRoughness?.metallicRoughnessTexture],
  ['normal', (m) => m.normalTexture], ['occlusion', (m) => m.occlusionTexture], ['emissive', (m) => m.emissiveTexture]];
const texUse = new Map();   // image index -> [ 'material/slot' ]
(gltf.materials || []).forEach((m, mi) => {
  for (const [slot, get] of SLOTS) {
    const t = get(m); if (!t) continue; const src = gltf.textures?.[t.index]?.source; if (src == null) continue;
    if (!texUse.has(src)) texUse.set(src, []); texUse.get(src).push(`${m.name || 'material_' + mi}/${slot}`);
  }
});
const hashes = new Map();
const images = (gltf.images || []).map((im, i) => {
  let b = null;
  if (im.bufferView != null) b = viewBytes(im.bufferView);
  else if (im.uri?.startsWith('data:')) b = Buffer.from(im.uri.split(',')[1], 'base64');
  else if (im.uri) { try { b = readFileSync(join(dirname(file), decodeURIComponent(im.uri))); } catch { b = null; } }
  const size = imageSize(b);
  const gpuMB = size ? (size[0] * size[1] * 4 * 4 / 3) / 1048576 : null;   // RGBA8 + mipmaps
  const h = b ? createHash('sha256').update(b).digest('hex').slice(0, 12) : null;
  if (h) { if (!hashes.has(h)) hashes.set(h, []); hashes.get(h).push(i); }
  return { index: i, name: im.name || im.uri || `image_${i}`, mime: im.mimeType || extname(im.uri || '').slice(1) || null,
    w: size?.[0] ?? null, h: size?.[1] ?? null, kb: b ? Math.round(b.length / 102.4) / 10 : null,
    gpuMB: gpuMB != null ? Math.round(gpuMB * 10) / 10 : null, usedBy: count(texUse.get(i) || []), missing: !b };
});
const gpuMB = Math.round(images.reduce((a, t) => a + (t.gpuMB || 0), 0) * 10) / 10;

// --- findings ---------------------------------------------------------------------------
const uniq = (a) => [...new Set(a)];
const pow2 = (n) => n > 0 && (n & (n - 1)) === 0;
const sorted = [...parts.values()].sort((a, b) => b.tris - a.tris);
if (sorted[0] && tris && sorted[0].tris / tris > 0.4) findings.push(`${sorted[0].part} holds ${Math.round(sorted[0].tris / tris * 100)}% of all triangles`);
for (const t of images) {
  if (t.missing) findings.push(`texture ${t.name} is missing (file not found)`);
  if (t.w && Math.max(t.w, t.h) > 2048) findings.push(`texture ${t.name} is ${t.w}×${t.h} (over 2048): ${t.gpuMB} MB of GPU memory`);
  if (t.w && (!pow2(t.w) || !pow2(t.h))) findings.push(`texture ${t.name} is ${t.w}×${t.h}, not a power of two`);
  if (!t.usedBy.length) findings.push(`texture ${t.name} is not used by any material`);
}
for (const [h, list] of hashes) if (list.length > 1) findings.push(`textures ${list.map((i) => images[i].name).join(', ')} are identical files (dedup)`);
(gltf.materials || []).forEach((m, i) => { if (!matUse.has(i)) findings.push(`material ${m.name || 'material_' + i} is not used`); });
if (unindexed.length) findings.push(`not indexed (no shared vertices, larger file): ${uniq(unindexed).join(', ')}`);
if (noNormals.length) findings.push(`no normals (flat or broken shading): ${uniq(noNormals).join(', ')}`);
if (noUV.length) findings.push(`textured but no UVs: ${uniq(noUV).join(', ')}`);
// identical materials (same settings, maybe different copies): each copy can cost a state change; share one
const matKey = new Map();
(gltf.materials || []).forEach((m, i) => { const k = JSON.stringify({ ...m, name: undefined }); if (!matKey.has(k)) matKey.set(k, []); matKey.get(k).push(i); });
for (const list of matKey.values()) if (list.length > 1) {
  const names = uniq(list.map((i) => gltf.materials[i].name || `material_${i}`));
  findings.push(`${list.length} identical copies of material ${names.join(' / ')} (could share one)`);
}
const emptyNodes = nodes.filter((n) => n.mesh == null && n.camera == null && !n.children?.length && n.skin == null && !n.extensions).length;
if (emptyNodes) findings.push(`${emptyNodes} empty node(s)`);

// --- budgets ----------------------------------------------------------------------------
const B = opt.budgets; const checks = [];
const maxTex = images.reduce((a, t) => Math.max(a, t.w || 0, t.h || 0), 0);
if (B.tris != null) checks.push({ check: 'triangles', value: tris, budget: B.tris, pass: tris <= B.tris });
if (B.draws != null) checks.push({ check: 'draw calls', value: draws, budget: B.draws, pass: draws <= B.draws });
if (B.tex != null) checks.push({ check: 'largest texture px', value: maxTex, budget: B.tex, pass: maxTex <= B.tex });
if (B.mb != null) checks.push({ check: 'file MB', value: Math.round(fileBytes / 104857.6) / 10, budget: B.mb, pass: fileBytes / 1048576 <= B.mb });

// --- --deep: glTF-Transform's validator (Khronos rules) --------------------------------
let validation = null;
if (opt.deep) {
  // Only the copy installed in this project; nothing is downloaded, and no shell sees the file name.
  const pkg = resolve('node_modules/@gltf-transform/cli/package.json');
  if (!existsSync(pkg)) {
    console.error(`ERR_EYE_REPORT_DEEP_02: --deep needs glTF-Transform in this project. Install it with: npm install --save-dev @gltf-transform/cli@${GT_VERSION}`);
    process.exit(2);
  }
  const info = JSON.parse(readFileSync(pkg, 'utf8')), bin2 = typeof info.bin === 'string' ? info.bin : info.bin['gltf-transform'];
  const r = spawnSync(process.execPath, [join(dirname(pkg), bin2), 'validate', file, '--format', 'csv'], { encoding: 'utf8', maxBuffer: 64 << 20 });
  if (r.status !== 0 && !/^code,/m.test(r.stdout || '')) {
    console.error(`ERR_EYE_REPORT_DEEP_01: glTF-Transform could not run (${(r.stderr || r.error?.message || '').trim().split('\n').pop()})`);
    process.exit(2);
  }
  const SEV = ['errors', 'warnings', 'infos', 'hints'];
  validation = { tool: `glTF-Transform ${info.version} validate`, errors: 0, warnings: 0, infos: 0, hints: 0, codes: {} };
  for (const line of (r.stdout || '').split(/\r?\n/).slice(1)) {
    const m = line.match(/^([A-Z0-9_]+),.*,(\d),([^,]*)$/); if (!m) continue;
    const sev = SEV[+m[2]] || 'hints'; validation[sev]++;
    const k = `${m[1]} (${sev.slice(0, -1)})`; validation.codes[k] = (validation.codes[k] || 0) + 1;
  }
  checks.push({ check: 'validator errors', value: validation.errors, budget: 0, pass: validation.errors === 0 });
}

// --- output -----------------------------------------------------------------------------
const r1 = (n) => Math.round(n * 10) / 10;
const report = {
  file: basename(file), bytes: fileBytes, generator: gltf.asset.generator || null,
  extensions: gltf.extensionsUsed || [], nodes: nodes.length, meshes: (gltf.meshes || []).length, parts: parts.size,
  drawCalls: draws, triangles: tris, vertices: verts, materials: (gltf.materials || []).length, textures: images.length, textureGpuMB: gpuMB,
  animations: (gltf.animations || []).map((a, i) => a.name || `animation_${i}`), skins: (gltf.skins || []).length,
  partTable: sorted.map((p) => ({ part: p.part, tris: p.tris, share: tris ? r1(p.tris / tris * 100) : 0, draws: p.draws, verts: p.verts,
    materials: [...p.materials].map((i) => gltf.materials[i].name || `material_${i}`) })),
  materialTable: (gltf.materials || []).map((m, i) => ({ material: m.name || `material_${i}`, parts: [...(matUse.get(i) || [])],
    alpha: m.alphaMode || 'OPAQUE', doubleSided: !!m.doubleSided, extensions: Object.keys(m.extensions || {}) })),
  textureTable: images, findings, validation, checks,
  pass: checks.every((c) => c.pass),
};

const md = [];
md.push(`# Model report: ${report.file}`, '');
md.push(`${(fileBytes / 1048576).toFixed(2)} MB · ${report.generator || 'unknown generator'}${report.extensions.length ? ' · ' + report.extensions.join(', ') : ''}`, '');
md.push(`| triangles | draw calls | parts | vertices | materials | textures | texture GPU memory | animations |`, '|---|---|---|---|---|---|---|---|');
md.push(`| ${tris.toLocaleString('en')} | ${draws} | ${parts.size} | ${verts.toLocaleString('en')} | ${report.materials} | ${images.length} | ${gpuMB} MB | ${report.animations.length} |`, '');
if (checks.length) {
  md.push('## Checks', '', '| check | value | budget | result |', '|---|---|---|---|');
  for (const c of checks) md.push(`| ${c.check} | ${c.value.toLocaleString('en')} | ${c.budget.toLocaleString('en')} | ${c.pass ? 'pass' : '**FAIL**'} |`);
  md.push('');
}
md.push('## Findings', '', ...(findings.length ? findings.map((f) => `- ${f}`) : ['- none']), '');
if (validation) {
  md.push(`## Validator (${validation.tool})`, '', `${validation.errors} errors · ${validation.warnings} warnings · ${validation.infos} infos · ${validation.hints} hints`, '');
  for (const [k, n] of Object.entries(validation.codes).sort((a, b) => b[1] - a[1])) md.push(`- ${k}: ${n}`);
  md.push('');
}
md.push('## Parts (heaviest first; names match game-eye legend)', '', '| part | tris | share | draws | materials |', '|---|---|---|---|---|');
for (const p of report.partTable) md.push(`| ${p.part} | ${p.tris.toLocaleString('en')} | ${p.share}% | ${p.draws} | ${p.materials.join(', ')} |`);
md.push('', '## Textures', '', '| # | name | type | size | file KB | GPU MB | used by |', '|---|---|---|---|---|---|---|');
for (const t of images) md.push(`| ${t.index} | ${t.name} | ${t.mime || '?'} | ${t.w ? `${t.w}×${t.h}` : '?'} | ${t.kb ?? '?'} | ${t.gpuMB ?? '?'} | ${t.usedBy.join(', ') || '(unused)'} |`);
md.push('', '## Materials', '', '| material | alpha | double-sided | parts |', '|---|---|---|---|');
const mrows = new Map();   // collapse copies that share a name and settings
for (const m of report.materialTable) {
  const k = `${m.material}|${m.alpha}|${m.doubleSided}`; const r = mrows.get(k) || { ...m, parts: [], copies: 0 };
  r.parts.push(...m.parts); r.copies++; mrows.set(k, r);
}
for (const m of mrows.values()) md.push(`| ${m.material}${m.copies > 1 ? ` ×${m.copies}` : ''} | ${m.alpha} | ${m.doubleSided ? 'yes' : ''} | ${uniq(m.parts).join(', ') || '(unused)'} |`);
md.push('');

// every run in a new folder, like eye.mjs
const now = new Date(); const p2 = (n) => String(n).padStart(2, '0');
const stamp = `${now.getFullYear()}${p2(now.getMonth() + 1)}${p2(now.getDate())}_${p2(now.getHours())}${p2(now.getMinutes())}${p2(now.getSeconds())}`;
let outDir = resolve(opt.out || join('.eye', `report_${stamp}`));
for (let n = 2; !opt.out && existsSync(outDir); n++) outDir = resolve(join('.eye', `report_${stamp}_${n}`));
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'report.md'), md.join('\n'));
writeFileSync(join(outDir, 'report.json'), JSON.stringify(report, null, 2));
console.log(opt.json ? JSON.stringify(report) : md.join('\n'));
console.error(`report written to ${outDir}`);
// a budget over always fails; validator errors fail only with --require-pass
const failed = checks.filter((c) => !c.pass && (c.check !== 'validator errors' || opt.requirePass));
process.exit(failed.length ? 3 : 0);
