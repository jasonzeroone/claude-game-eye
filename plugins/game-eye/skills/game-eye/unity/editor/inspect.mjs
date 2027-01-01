import { execFileSync } from 'node:child_process';
import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  realpathSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

function inside(project, path) {
  const part = relative(project, path);
  return part !== '..' && !part.startsWith('..' + sep) && !isAbsolute(part);
}

function absolute(path) {
  if (existsSync(path)) return realpathSync(path);
  if (dirname(path) === path) throw Error('Output drive unavailable.');
  return join(absolute(dirname(path)), basename(path));
}

function copyInputs(source, target) {
  const info = lstatSync(source);
  if (info.isFile()) return copyFileSync(source, target, constants.COPYFILE_EXCL);
  if (!info.isDirectory()) throw Error('Use regular files and directories only in the Unity project.');
  mkdirSync(target);
  for (const name of readdirSync(source)) copyInputs(join(source, name), join(target, name));
}

async function main() {
  const { values: { project, scene, out, 'keep-copy': keep } } = parseArgs({ options: {
    project: { type: 'string' }, scene: { type: 'string' }, out: { type: 'string' },
    'keep-copy': { type: 'boolean' },
  } });
  if (!project || !scene || !out) throw Error('Usage: inspect.mjs --project PATH --scene Assets/...unity --out DIR [--keep-copy]');
  if (!/^Assets\/[^\\:\x00-\x1f]+\.unity$/.test(scene) || scene.split('/').some(s => !s || s === '..' || s === '.'))
    throw Error('Expected a scene under Assets, using forward slashes.');
  const source = realpathSync(project), output = absolute(resolve(out));
  if (inside(source, output) || inside(source, realpathSync(tmpdir())))
    throw Error('Place the report and system temporary directory outside the source project.');
  for (const input of ['ProjectSettings/ProjectVersion.txt', 'Packages/manifest.json', scene]) {
    const path = join(source, input);
    if (!lstatSync(path).isFile() || !inside(source, realpathSync(path))) throw Error('Invalid Unity input: ' + input);
  }
  for (const file of ['manifest.json', 'packages-lock.json']) {
    const manifest = join(source, 'Packages', file);
    if (!existsSync(manifest)) continue;
    if (!lstatSync(manifest).isFile()) throw Error('Expected a regular package manifest.');
    const { dependencies } = JSON.parse(readFileSync(manifest, 'utf8').replace(/^\uFEFF/, ''));
    if (Object.values(dependencies ?? {}).some(d => /^file:/i.test(typeof d === 'string' ? d : d?.version)))
      throw Error('Use embedded packages in the copy. External file dependencies are unsupported.');
  }
  const json = join(output, 'editor.json'), log = join(output, 'editor.log');
  if (existsSync(json) || existsSync(log)) throw Error('Choose a new output directory for each inspection.');
  const scratch = mkdtempSync(join(tmpdir(), 'game-eye-editor-'));
  let success = false;
  try {
    for (const folder of ['Assets', 'Packages', 'ProjectSettings'])
      copyInputs(join(source, folder), join(scratch, folder));
    const editor = join(scratch, 'Assets/Editor');
    mkdirSync(editor, { recursive: true });
    copyFileSync(fileURLToPath(new URL('GameEyeInspection.cs', import.meta.url)),
      join(editor, 'GameEyeInspection.cs'), constants.COPYFILE_EXCL);
    writeFileSync(join(scratch, 'GameEye.scene'), scene);
    mkdirSync(output, { recursive: true });
    writeFileSync(log, '', { flag: 'wx' });
    console.error('Unity Editor log: ' + log);
    execFileSync('unity', ['run', scratch, '--timeout', '1200', '--log-file', log, '--no-tail',
      '--no-accelerator', '--non-interactive', '--', '-nographics', '-executeMethod', 'GameEyeInspection.InspectBatch'],
      { cwd: scratch, stdio: ['ignore', 2, 2], windowsHide: true });
    const report = JSON.parse(readFileSync(join(scratch, 'editor.json'), 'utf8'));
    if (report.summary.scene !== scene || !Array.isArray(report.findings)) throw Error('Unexpected Editor report.');
    report.summary.p95FrameMs = null;
    report.summary.peakMemoryMB = null;
    writeFileSync(json, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
    success = true;
    console.log(JSON.stringify({ file: json, summary: report.summary, copy: keep ? scratch : undefined }));
  } finally {
    if (!keep || !success) {
      // Windows may keep Editor or compiler handles open briefly after batch exit.
      try { await rm(scratch, { recursive: true, force: true, maxRetries: 9, retryDelay: 250 }); }
      catch (error) { console.error('Temporary copy needs cleanup: ' + scratch + ' (' + error.code + ')'); }
    }
  }
}

try { await main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
