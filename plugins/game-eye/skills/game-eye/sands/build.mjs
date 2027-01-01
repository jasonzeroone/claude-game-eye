import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const playerFiles = ['Union.data', 'Union.wasm', 'Union.loader.js', 'Union.framework.js'];
const probes = fileURLToPath(new URL('../unity/', import.meta.url));

function sources(era) {
  const project = join(era, 'SandsOfConquest');
  if (!existsSync(join(project, 'Assets/Scenes/Delta.unity')) ||
      !existsSync(join(era, 'Checks/Screen02-local/preview.cjs'))) {
    throw Error('Expected the SandsUnity.local directory containing the Era II project and local preview.');
  }
  const files = new Map();
  function collect(folder) {
    for (const item of readdirSync(join(project, folder), { withFileTypes: true })) {
      const name = join(folder, item.name);
      if (item.isDirectory()) collect(name);
      else if (item.isFile()) files.set(name, join(project, name));
      else throw Error('Expected regular project files: ' + name);
    }
  }
  for (const dir of ['Assets', 'Packages', 'ProjectSettings']) collect(dir);
  files.set('Assets/Editor/GameEyeBuild.cs', join(probes, 'GameEyeBuild.cs'));
  files.set('Assets/GameEyeProbe.cs', join(probes, 'GameEyeProbe.cs'));
  files.set('Assets/Plugins/WebGL/GameEyeProbe.jslib', join(probes, 'GameEyeProbe.jslib'));
  return files;
}

function fingerprintOf(files) {
  const hash = createHash('sha256');
  for (const [name, file] of [...files].sort()) {
    hash.update(name).update('\0').update(createHash('sha256').update(readFileSync(file)).digest());
  }
  return hash.digest('hex');
}

export function player(era, { build = false, snapshot } = {}) {
  if (snapshot !== undefined && !/^[a-f0-9]{64}$/.test(snapshot))
    throw Error('Expected a 64-character player fingerprint from a previous run.');
  const files = sources(resolve(era));
  let current = fingerprintOf(files);
  const fingerprint = snapshot ?? current;
  // A Codex sandbox can give each process a different temporary LOCALAPPDATA.
  const cacheRoot = process.platform === 'win32' ? join(homedir(), 'AppData', 'Local') : join(homedir(), '.cache');
  const cache = join(cacheRoot, 'GameEye', 'EraII');
  const directory = join(cache, fingerprint.slice(0, 20));
  if (!existsSync(directory)) {
    if (snapshot) throw Error('The requested player is not cached.');
    if (!build) throw Error('No current Game Eye player. Run sands/build.mjs with the SandsUnity.local path first.');
    mkdirSync(cache, { recursive: true });
    const scratch = mkdtempSync(join(cache, 'building-'));
    const project = join(scratch, 'Project');
    const log = join(scratch, 'build.log');
    for (const [name, file] of files) {
      const dest = join(project, name);
      mkdirSync(dirname(dest), { recursive: true });
      copyFileSync(file, dest);
    }
    const copied = [...files.keys()].map(name => [name, join(project, name)]);
    if (fingerprintOf(copied) !== fingerprint) {
      rmSync(scratch, { recursive: true, force: true });
      throw Error('Unity files changed during the copy. Retry after the edit completes.');
    }
    writeFileSync(join(project, 'GameEye.scratch'), fingerprint);
    console.error('Building the isolated Sands player. Unity log: ' + log);
    execFileSync('unity', ['run', project, '--timeout', '1800', '--log-file', log,
      '--no-tail', '--', '-buildTarget', 'WebGL', '-executeMethod', 'GameEyeBuild.Build'],
      { cwd: project, windowsHide: true, stdio: ['ignore', 2, 2] });
    const output = join(project, 'Preview/Union/Build');
    const ready = join(scratch, 'ready');
    mkdirSync(ready);
    for (const name of playerFiles) copyFileSync(join(output, name), join(ready, name));
    if (!readFileSync(join(ready, 'Union.framework.js'), 'utf8').includes('__gameEyeResponse'))
      throw Error('Missing Unity bridge in the new build. See ' + log);
    copyFileSync(log, join(ready, 'build.log'));
    writeFileSync(join(ready, 'inputs.sha256'), fingerprint);
    renameSync(ready, directory);
    // Windows can retain Unity file handles after the verified player is published.
    try { rmSync(scratch, { recursive: true, force: true, maxRetries: 9, retryDelay: 250 }); }
    catch (error) { console.error('Temporary copy needs cleanup: ' + scratch + ' (' + error.code + ')'); }
    current = fingerprintOf(sources(resolve(era)));
    if (current !== fingerprint) console.error('Unity inputs changed during compilation. Rebuild for a current result.');
  }
  if (!playerFiles.every(name => existsSync(join(directory, name)))) throw Error('Incomplete Game Eye player: ' + directory);
  if (readFileSync(join(directory, 'inputs.sha256'), 'utf8').trim() !== fingerprint)
    throw Error('Game Eye player fingerprint mismatch.');
  return { directory, fingerprint, current: fingerprint === current };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , era, flag] = process.argv;
  if (!era || (flag && flag !== '--check')) throw Error('Usage: node sands/build.mjs <SandsUnity.local> [--check]');
  console.log(JSON.stringify(player(era, { build: !flag })));
}
