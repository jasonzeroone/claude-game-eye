import assert from 'node:assert/strict';
import { test } from 'node:test';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
const project = process.env.GAME_EYE_TEST_PROJECT;
const game = () => import('../plugins/game-eye/skills/game-eye/qa/local-game.mjs');

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(),'game-eye-local-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true,maxRetries:3}));
  const entry = join(dir,'game.html');
  writeFileSync(entry,`<button id="open" onclick="next.hidden=false">Open</button>
    <button id="next" hidden>Next</button>
    <input value="private-sample">
    <div style="position:absolute;top:0;left:58px;width:2px;height:30px"></div>`);
  return {project,dir,entry,size:'390x844',record:true};
}
test('replay input, assert a checkpoint and record a disposable local game', {skip:!project}, async t=>{
  const { capture } = await game();
  const options = fixture(t);
  const session = await capture({...options,steps:['shot:Start','tap:open','expect:next','shot:Menu']});
  assert.deepEqual(session.frames.map(s=>s.id),['Start','Menu']);
  assert.ok(session.frames[1].controls.some(c=>c.name==='next'));
  assert.ok(session.frames.every(f=>!f.findings.some(i=>i.severity==='error')));
  assert.ok(!JSON.stringify(session).includes('private-sample'));
  assert.equal(readFileSync(join(options.dir,session.frames[1].file)).readUInt32BE(16),390);
  assert.ok(readFileSync(join(options.dir,session.recording)).length>100);
});

test('the replay language permits only named controls, bounded waits and unique shots', async()=>{
  const {validateSteps} = await game();
  for (const plan of [['tap:foo,.anything','shot:Menu'],['eval:foo'],['wait:30000'],['shot:A','shot:A'],['tap:start']]) {
    assert.throws(()=>validateSteps(plan),/scenario/);
  }
  validateSteps(['key:ArrowUp','wait:150','shot:Start']);
});

test('blocked taps stop the scenario with screenshot evidence and no remote requests', {skip:!project}, async t=>{
  const {capture} = await game();
  const options = fixture(t);
  writeFileSync(options.entry,`<button id="open">Open</button><div style="position:fixed;inset:0" id="veil"></div>
    <img src="https://example.invalid/no.png">`);
  const result = await capture({...options,steps:['shot:Start','tap:open','shot:Menu','shot:Done']});
  assert.equal(result.frames[0].findings.find(f=>f.controlId==='open-1')?.severity,'error');
  assert.equal(result.frames.length,2);
  assert.equal(result.frames[1].incomplete,true);
  assert.equal(result.frames[1].id,'Menu');
  assert.match(result.frames[1].findings[0].title,/open/);
  assert.ok(readFileSync(join(options.dir,result.frames[1].file)).length>100);
});

test('an anonymous control cannot inherit the identity of a now hidden control', {skip:!project}, async t=>{
  const {capture}=await game();
  const options=fixture(t);
  writeFileSync(options.entry,'<button hidden>Play</button><button>Back</button>');
  const {frames}=await capture({...options,record:false});
  assert.equal(frames[0].controls[0].ambiguous,true);
  assert.equal(frames[0].findings[0].ambiguous,true);
});
