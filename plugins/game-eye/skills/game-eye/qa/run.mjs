import { parseArgs } from 'node:util';
import { createHash } from 'node:crypto';
import { basename, join, resolve } from 'node:path';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { renderDashboard } from './dashboard.mjs';
import { checkBuild, compareFindings } from './compare.mjs';
import { compareImages } from './images.mjs';

const read = file => JSON.parse(readFileSync(file,'utf8'));
const save = (file,data) => writeFileSync(file,JSON.stringify(data,null,2)+'\n');
const arg = { type:'string' };
function options() {
  if (process.argv.includes('--help')) {
    process.stdout.write(`Game Eye 2.0 · local playtests
  before [--project DIR] [--game FILE.html] [--sizes 390x844,844x390,1280x720]
         [--steps LIST] [--record] [--tolerance 0]
  after  [--project DIR]
Both accept --out DIR (default .eye/qa) and --editor FILE.json.
Without --game, use a disposable Sands Era II project with a current WebGL player.
See qa/guide.md for local-only setup and how to read the report.\n`);
    process.exit(0);
  }
  const {values:v, positionals} = parseArgs({allowPositionals:true, options:{
    project:arg, game:arg, out:arg, sizes:arg, steps:arg, record:{type:'boolean'}, tolerance:arg, editor:arg,
  }});
  const mode = positionals[0];
  if (positionals.length !== 1 || !['before','after'].includes(mode))
    throw Error('Use before [--project DIR] [--game FILE] [--sizes 390x844,1280x720] [--steps LIST] [--record] or after [--project DIR]. Both accept --out DIR.');
  const out = resolve(v.out || '.eye/qa');
  const project = realpathSync(v.project || '.');
  const stateFile = join(out,'state.json');
  const state = existsSync(stateFile) ? read(stateFile) : { history:[] };
  if (mode === 'after' && !state.baseline) throw Error('No baseline here. Run before first.');
  const sizes = (v.sizes ?? '390x844,844x390,1280x720').split(',');

  if (v.game && (!/\.html?$/i.test(v.game) || !existsSync(v.game))) throw Error('Use a local HTML entry file.');
  const identity = createHash('sha256').update(project).digest('hex');
  function session(key) {
    if (!/^run-[A-Za-z0-9]{6}$/.test(key)) throw Error('Invalid run identifier.');
    const saved = read(join(out,key,'session.json'));
    if (saved.identity !== identity) throw Error('Different project. Use its original --project or a new --out.');
    return saved;
  }
  const baseline = mode === 'after' ? session(state.baseline) : null;
  const previous = baseline && session(state.latest);
  if (baseline && ['game','steps','sizes','record','tolerance'].some(k=>k in v))
    throw Error('After uses the baseline scenario. Run before to change options.');
  const plan = baseline?.plan ?? { sizes, steps:v.steps?.split(','), record:!!v.record,
    entry:v.game && realpathSync(v.game), tolerance:Number(v.tolerance ?? 0) };
  if (!Array.isArray(plan.sizes) || !plan.sizes.length || plan.sizes.length>16 ||
    new Set(plan.sizes).size !== plan.sizes.length ||
    !plan.sizes.every(size=>typeof size==='string' && /^\d{3,4}x\d{3,4}$/.test(size) &&
      size.split('x').every(d=>+d>=240 && +d<=4096)))
    throw Error('Expected up to 16 unique viewports, with each side between 240 and 4096.');
  if (!Number.isInteger(plan.tolerance) || plan.tolerance<0 || plan.tolerance>255) throw Error('Expected tolerance in 0–255.');
  const editor = v.editor && read(v.editor);
  if (editor && (!editor.summary?.scene || !Array.isArray(editor.findings)))
    throw Error('Expected a Unity Game Eye editor.json report.');
  if (previous?.scene && editor && previous.scene !== editor.summary.scene)
    throw Error('Editor scene does not match this scenario.');
  return { mode,out,project,plan,state,stateFile,identity,baseline,previous,editor };
}

async function run() {
  const {mode,out,project,plan,state,stateFile,identity,baseline,previous,editor} = options();
  const adapter = plan.entry ? await import('./local-game.mjs') : await import('../sands/scenario.mjs');
  plan.steps ??= adapter.defaultSteps;
  const name = plan.entry ? basename(plan.entry) : 'Sands Era II';
  mkdirSync(out,{recursive:true});
  const dir = mkdtempSync(join(out,'run-'));
  const key = basename(dir);
  const created = new Date().toISOString();
  const session = {identity,plan,created,runs:{},pending:{}};
  const data = {name,created,baseline:baseline?.created,frames:[],history:state.history,notes:[
    'Simulated browser sizes. Frame times include headless rendering and any recording overhead.',
  ]};
  for (const size of plan.sizes) {
    const result = await adapter.capture({...plan,project,dir:join(dir,size),size});
    if (!plan.entry) checkBuild(session.runs[plan.sizes[0]], result);
    session.runs[size] = result;
    const references = baseline?.runs[size].frames ?? [];
    const ids = new Set([...references,...result.frames].map(f=>f.id));
    for (const id of ids) {
      const ref = references.find(f=>f.id===id);
      const frame = result.frames.find(f=>f.id===id);
      const prior = previous?.pending[size+':'+id];
      const issues = compareFindings(prior && {findings:prior},frame,ref);
      for (const issue of issues) {
        if (frame && issue.status !== 'unverified' && issue.status !== 'resolved')
          issue.evidence = '../'+key+'/'+size+'/'+frame.file;
      }
      session.pending[size+':'+id] = issues.filter(row=>row.status!=='resolved');
      if (!frame) issues.push({id:'skipped',status:'unverified',severity:'info',title:'Checkpoint skipped',
        detail:'Replay stopped before reaching this screen. Only the baseline is available.'});
      const row = {id,size,issues,metrics:frame?.metrics,
        recording:result.recording && size+'/'+result.recording};
      if (frame) row.after = size+'/'+frame.file;
      if (ref) {
        if (!/^[\w-]+\.png$/.test(ref.file)) throw Error('Invalid baseline image name.');
        row.before = '../'+state.baseline+'/'+size+'/'+ref.file;
        if (frame && !frame.incomplete) {
          const diff = compareImages(readFileSync(join(dir,row.before)),readFileSync(join(dir,row.after)),plan.tolerance);
          row.diff = size+'/change-'+data.frames.length+'.png';
          writeFileSync(join(dir,row.diff),diff.png);
          row.changed = diff.changed;
          row.maxDelta = diff.maxDelta;
          row.bounds = diff.bounds;
        }
      }
      data.frames.push(row);
    }
  }
  if (editor || previous?.scene) {
    session.scene = editor?.summary.scene ?? previous.scene;
    const findings = compareFindings(previous?.editor, editor);
    session.editor = {findings:findings.filter(issue=>issue.status!=='resolved')};
    data.editor = {summary:editor?.summary ?? {scene:session.scene,scan:'Missing'},findings};
    if (editor) {
      data.editor.href = 'editor.json';
      save(join(dir,'editor.json'),editor);
    } else data.notes.push('No new Editor scan. Earlier Editor issues remain unverified.');
  }
  save(join(dir,'session.json'),session);
  const issues = [...data.frames.flatMap(f=>f.issues), ...data.editor?.findings ?? []];
  const count = status => issues.filter(i=>i.status===status).length;
  const summary = {created,frames:data.frames.filter(f=>f.after).length,issues:issues.length-count('resolved'),
    new:count('new'),resolved:count('resolved'),unverified:count('unverified'),href:'../'+key+'/report.html'};
  data.history = [summary,...data.history];
  const report = join(dir,'report.html');
  save(join(dir,'report.json'),data);
  writeFileSync(report,renderDashboard(data));
  const complete = Object.values(session.runs).every(r=>r.frames.length && !r.frames.some(f=>f.incomplete));
  if (complete && mode === 'before') state.baseline = key;
  if (complete || mode === 'after') state.latest = key;
  state.history = data.history;
  save(join(dir,'state.tmp'),state);
  renameSync(join(dir,'state.tmp'),stateFile);
  process.stdout.write(JSON.stringify({...summary,report,complete})+'\n');
  if (!complete) process.exitCode = 2;
  else if (summary.new || issues.some(i=>i.severity==='error' && i.status!=='resolved')) process.exitCode = 3;
}

console.log = console.error;
run().catch(error=>{console.error(error.message);process.exitCode=1;});
