import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
const cli = fileURLToPath(new URL('../plugins/game-eye/skills/game-eye/qa/run.mjs',import.meta.url));
const project = process.env.GAME_EYE_TEST_PROJECT;

function workspace(t) {
  const cwd = mkdtempSync(join(tmpdir(),'eye-replay-'));
  t.after(()=>rmSync(cwd,{recursive:true,force:true,maxRetries:3}));
  return { cwd, run:(...args)=>spawnSync(process.execPath,[cli,...args],{cwd,encoding:'utf8',timeout:90000}) };
}

test('replay refuses a missing baseline and invalid viewport before launching a game',t=>{
  const {run} = workspace(t);
  assert.match(run('after').stderr,/baseline/i);
  assert.match(run('before','--sizes','390x844,90000x1000').stderr,/viewport/i);
});

test('two viewport baseline captures are portable and repeatable', {skip:!project}, t=>{
  const {cwd,run}=workspace(t);
  const page = join(cwd,'test.html');
  writeFileSync(page,'<button style="padding:12px" id="start">Play</button>');
  const start=run('before','--project',project,'--game',page,'--sizes','390x844,1280x720');
  assert.equal(start.status,0,start.stderr);
  const { report }=JSON.parse(start.stdout);
  const baseline=JSON.parse(readFileSync(join(dirname(report),'report.json')));
  assert.ok(readFileSync(report,'utf8').includes('Start'));
  assert.equal(baseline.frames.length,2);
  assert.ok(baseline.frames.every(f=>f.id==='Start' && f.after && !f.before));
});

test('after replays the pinned plan, shows new and resolved findings and keeps older reports', {skip:!project},t=>{
  const {cwd,run}=workspace(t);
  const page = join(cwd,'test.html');
  const fixture = '<button style="padding:12px" id="start">Play</button>';
  const check=(code,...args)=>{
    const result=run(...args,'--project',project);
    assert.equal(result.status,code,result.stderr || result.stdout);
    const {report}=JSON.parse(result.stdout);
    return JSON.parse(readFileSync(join(dirname(report),'report.json')));
  };
  writeFileSync(page,fixture);
  const before=check(0,'before','--game',page,'--sizes','320x568');
  writeFileSync(page,fixture+'<div id="veil" style="position:fixed;inset:0;background:orange"></div>');
  const first=check(3,'after');
  assert.equal(first.baseline,before.created);
  assert.ok(first.frames[0].changed>90 && first.frames[0].diff);
  assert.equal(first.frames[0].issues[0].status,'new');
  writeFileSync(page,fixture);
  const next=check(0,'after');
  assert.equal(next.frames[0].changed,0);
  assert.equal(next.frames[0].issues[0].status,'resolved');
  assert.equal(next.history.length,3);
});

test('editor evidence is tracked separately and an omitted scan never closes issues', {skip:!project},t=>{
  const {cwd,run} = workspace(t);
  writeFileSync(join(cwd,'play.html'),'<h1>Capital</h1>');
  const model = findings => writeFileSync(join(cwd,'editor.json'),JSON.stringify({summary:{scene:'Delta'},
    lights:[{path:'Main',enabled:true}],findings}));
  model([{id:'dark-light/Main',title:'Dark light',detail:'Review',severity:'warning'}]);
  const runEditor = (...args) => {
    const call=run(...args,'--project',project);
    assert.equal(call.status,0,call.stderr);
    return JSON.parse(readFileSync(join(dirname(JSON.parse(call.stdout).report),'report.json')));
  };
  const before = runEditor('before','--game','play.html','--sizes','390x844','--editor','editor.json');
  assert.equal(before.editor.findings[0].status,'observed');
  assert.equal(runEditor('after').editor.findings[0].status,'unverified');
  model([]);
  assert.equal(runEditor('after','--editor','editor.json').editor.findings[0].status,'resolved');
});

test('replay shows skipped screens, retains the first baseline and verifies recovery', {skip:!project},t=>{
  const {cwd,run}=workspace(t);
  const scene = '<button id="go" style="padding:10px">Go</button>';
  const page=join(cwd,'index.html');
  const replay = (code,...args)=>{
    const r = run(...args,'--project',project);
    assert.equal(r.status,code,r.stderr);
    return JSON.parse(readFileSync(join(dirname(JSON.parse(r.stdout).report),'report.json')));
  };
  writeFileSync(page,scene);
  const start = replay(0,'before','--game',page,'--sizes','320x568','--steps','shot:Intro,tap:go,shot:Board,shot:End');
  writeFileSync(page,scene+'<div style="position:fixed;inset:0"></div>');
  const incomplete = replay(2,'after');
  const [,board,end] = incomplete.frames;
  assert.ok(board.issues.some(x=>x.severity==='error'));
  assert.ok(end.issues.some(x=>x.status==='unverified'));
  assert.ok(end.before && !end.after && !end.diff);
  writeFileSync(page,scene);
  const restored = replay(0,'after');
  assert.equal(restored.baseline,start.created);
  assert.ok(restored.frames[1].issues.some(x=>x.status==='resolved'));
  assert.ok(!restored.frames[2].issues.length);
});
