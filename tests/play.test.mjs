import assert from 'node:assert/strict';
import { test } from 'node:test';
import { join, resolve } from 'node:path';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { analyze } from '../plugins/game-eye/skills/game-eye/studio/play/index.mjs';

const root = process.env.GAME_EYE_TEST_PROJECT;
const live = { skip: !root };

function fixture(t, code) {
  const dir = mkdtempSync(join(tmpdir(), 'game-eye-play-'));
  const out = join(dir,'reports');
  mkdirSync(join(dir,'game'));
  mkdirSync(out);
  t.after(()=>rmSync(dir,{recursive:true,force:true,maxRetries:4}));
  function update(js) {
    writeFileSync(join(dir,'game','index.html'),'<title>Play test</title><h1>Tower</h1><script>'+js+'</script>');
  }
  update(code);
  const read = path => readFileSync(join(out,path),'utf8');
  return {
    out, read, update,
    run: (options,baseline) => analyze({entry:'game/index.html',...options}, {baseline,
      root, out, resolveFile: name => resolve(dir,name),
    }),
  };
}

const tower = `
  let floor;
  window.__gameEyePlay = {
    disposable: true,
    reset(seed) { floor = seed % 2; },
    observe() {
      return { area: 'Floor'+floor, state:{tutorial:{done: floor===2}},
        actions: floor<2 ? [{id:'climb',tags:['tutorial']}] : [], terminal:floor===2 };
    },
    act(id) { if (id==='climb') floor++; }
  };
`;

test('a disposable player reaches a tutorial goal and records its exact seed and inputs', live, async t=>{
  const {run} = fixture(t,tower);
  const report = await run({seed:22,goals:['tutorial.done']});
  assert.equal(report.summary.goalsReached,1);
  assert.equal(report.summary.steps,2);
  assert.equal(report.summary.seed,22);
  assert.deepEqual(report.goals[0].inputs,['climb','climb']);
  assert.deepEqual(report.areas,['Floor0','Floor1','Floor2']);
  assert.deepEqual(report.findings,[]);
});

test('playtest rejects invalid budgets, action scripts and URLs before launching',async()=>{
  for (const options of [{entry:'https://test.invalid/x.html'},{budget:-1},{budget:9000001},
    {seed:'ok'},{profile:'wild'},{goals:['secrets.__proto__']},{goals:[{path:'hp',op:'eval',value:0}]},
    {expectedAreas:['https://example.invalid']},{budget:0},{seconds:999999}]) {
    await assert.rejects(analyze({entry:'index.html',...options},{}),/Invalid playtest/);
  }
});

test('reject a build without opt-in and block network before start',live,async t=>{
  const game=fixture(t,tower.replace('disposable: true','disposable: false'));
  await assert.rejects(game.run({}),/disposable/);
  game.update(tower.replace('reset(seed) {','async reset(seed) { try { await fetch("https://example.invalid/remote"); } catch { floor=2; return; }'));
  const report=await game.run({goals:['tutorial.done']});
  assert.equal(report.summary.steps,0);
  assert.equal(report.summary.goalsReached,1);
});

test('goals support numeric thresholds and explicitly expected false values',live,async t=>{
  const level=tower.replace('tutorial:{done: floor===2}','hp:10-floor, dead:false');
  const report=await fixture(t,level).run({goals:[{path:'hp',op:'lte',value:8},{path:'dead',value:false}]});
  assert.equal(report.summary.goalsReached,2);
  assert.deepEqual(report.goals.map(goal=>goal.inputs),[['climb'],[]]);
});

const fork = `
  let room,restores=0;
  window.__gameEyePlay={
    disposable:true,reset(){room='Camp'}, save(){return room},
    restore(checkpoint){room=checkpoint;restores++;},
    observe(){return {area:room,state:{equipment:{shield:room==='Armory'},enemy:{hp:room==='Arena'?0:10}},
      terminal:room!=='Camp',actions:room==='Camp'?
        [{id:'equip',tags:['inventory']},{id:'fight',tags:['combat']}]:[]}},
    act(id){room=id==='fight'?'Arena':'Armory'}
  };
`;
test('fighter and collector cover alternate decisions through restored checkpoints',live,async t=>{
  const {run}=fixture(t,fork);
  const goals=['equipment.shield',{path:'enemy.hp',value:0}];
  const fighter=await run({goals,profile:'fighter',expectedAreas:['Arena','Armory','Tower']});
  assert.deepEqual(fighter.areas,['Camp','Arena','Armory']);
  assert.equal(fighter.summary.restores,1);
  assert.equal(fighter.summary.goalsReached,2);
  assert.deepEqual(fighter.goals.map(g=>g.inputs),[['equip'],['fight']]);
  assert.ok(fighter.findings.some(f=>f.id==='unreached.Tower'));
  const collector=await run({goals,profile:'collector',budget:1});
  assert.deepEqual(collector.areas,['Camp','Armory']);
  assert.equal(collector.summary.exhaustive,false);
  assert.ok(collector.findings.some(f=>f.id==='unverified.enemy.hp'));
});

test('distinguishes a dead end and a closed cycle from an incomplete route',live,async t=>{
  const {run}=fixture(t,`
    let area;
    window.__gameEyePlay={
      disposable:true,reset(){area='Start'},act(id){area=id},
      observe(){return {area,state:{},actions:({Start:['Cave','Loop'],Cave:[],Loop:['Hall'],Hall:['Loop']})[area].map(id=>({id}))}}
    };
  `);
  const report=await run({});
  assert.equal(report.summary.exhaustive,true);
  assert.ok(report.findings.some(f=>f.id==='softlock.Cave'));
  assert.equal(report.findings.filter(f=>f.id.startsWith('cycle.')).length,1);
  const partial=await run({budget:1});
  assert.ok(!partial.findings.some(f=>f.id.startsWith('cycle.')));
});

test('a portable playtest journal keeps synchronized actions, checkpoints, positions, marked warnings and video',live,async t=>{
  const {run,read,out}=fixture(t,fork.replace("return {area:room,","console.warn('checkpoint token=private-value'); return {entities:[{id:'scout',pos:[1,2,3]}],area:room,")
    // Exercise runtime redaction separately from the hardcoded credential check.
    .replace('state:{equipment','state:{password:room+"-runtime",equipment'));
  const report=await run({record:true,ui:true,profile:'fighter'});
  const artifact=name=>report.artifacts.find(a=>a.path.endsWith(name)).path;
  const journal=read(artifact('timeline.jsonl'));
  const rows=journal.trim().split('\n').map(JSON.parse);
  assert.deepEqual(rows.map(x=>x.action),['reset','fight','restore','equip']);
  assert.equal(rows[2].parent,0);
  assert.equal(rows[1].area,'Arena');
  assert.equal(rows[1].entities[0].pos[1],2);
  assert.equal(rows[0].ui.width,1280);
  assert.ok(rows[1].logs.some(log=>log.type==='warning' && log.ms>=0));
  assert.ok(rows.every((row,i)=>!i || row.ms>=rows[i-1].ms));
  assert.ok(!journal.includes('private-value'));
  assert.ok(!journal.includes('Arena-runtime'));
  assert.match(read(artifact('timeline.html')),/video/);
  const video=readFileSync(join(out,artifact('play.webm')));
  assert.equal(video.subarray(0,4).toString('hex'),'1a45dfa3');
});

test('minimizes a failing game invariant, replays it and safely recognizes a fix',live,async t=>{
  const bug=`
    let room;
    window.__gameEyePlay={
      disposable:true,reset(){room='Start'},act(id){room=id},
      observe(){return {area:room,state:{coins:room==='buy'?-1:0},terminal:room==='buy',
        actions:room==='Start'?[{id:'side',tags:['quest']},{id:'buy'}]:room==='side'?[{id:'buy'}]:[]}}
    };
  `;
  const {run,read,update}=fixture(t,bug);
  const report=await run({profile:'quest',rules:[{id:'balance',path:'coins',op:'gte',value:0}]});
  const failed=report.findings.find(f=>f.id==='rule.balance');
  assert.equal(failed.severity,'error');
  const artifact=report.artifacts.find(a=>a.path.endsWith('case-1.json'));
  const saved=JSON.parse(read(artifact.path));
  assert.deepEqual(saved.inputs,['buy']);
  assert.equal(saved.originalSteps,2);
  const replay='reports/'+artifact.path;
  assert.equal((await run({replay})).summary.outcome,'reproduced');
  update(bug.replace("?-1:0","?3:0"));
  assert.equal((await run({replay})).summary.outcome,'resolved');
  update(bug.replaceAll('coins','unrelated'));
  assert.equal((await run({replay})).summary.outcome,'unverified');
  update(bug.replaceAll("'buy'","'shop'"));
  assert.equal((await run({replay})).summary.outcome,'unverified');
});

test('records the final input and preceding state even when a game action throws',live,async t=>{
  const {run,read}=fixture(t,tower.replace('floor++;','throw Error("token=private");'));
  const report=await run({record:true});
  assert.ok(report.findings.some(f=>f.id==='play.interrupted' && f.severity==='error'));
  const lines=read(report.artifacts.find(a=>a.path.endsWith('timeline.jsonl')).path);
  assert.ok(!lines.includes('private'));
  const rows=lines.trim().split('\n').map(JSON.parse);
  assert.deepEqual(rows.map(r=>r.action),['reset','climb']);
  assert.equal(rows[1].interrupted,true);
  assert.ok(rows[0].picture);
});

test('a recorded branch replays only its own legal inputs and detects changed state',live,async t=>{
  const {run,update}=fixture(t,fork);
  const baseline=await run({profile:'fighter'});
  const replay='reports/'+baseline.artifacts.find(a=>a.path.endsWith('actions.json')).path;
  const first=await run({replay,until:1});
  assert.equal(first.summary.outcome,'matched');
  assert.equal(first.summary.steps,1);
  const last=await run({replay});
  assert.equal(last.summary.steps,1);
  assert.equal(last.summary.outcome,'matched');
  update(fork.replace("shield:room==='Armory'","shield:false"));
  assert.equal((await run({replay})).summary.outcome,'diverged');
  await assert.rejects(run({replay,until:200000}),/frame/);
});

test('bundled training room reaches both quest endings and its offline viewer can rewind',live,async t=>{
  const {createRequire}=await import('node:module');
  const {pathToFileURL,fileURLToPath}=await import('node:url');
  const source=readFileSync(fileURLToPath(new URL('../plugins/game-eye/skills/game-eye/studio/play/demo/index.html',import.meta.url)),'utf8');
  const {run,out}=fixture(t,'');
  writeFileSync(join(out,'../game/index.html'),source);
  const report=await run({goals:['quest.pact','quest.defended','tutorial.done','equipment.shield'],record:true});
  assert.equal(report.summary.goalsReached,4);
  assert.equal(report.summary.exhaustive,true);
  const {chromium}=createRequire(join(root,'package.json'))('playwright');
  const browser=await chromium.launch();
  try {
    const page=await browser.newPage();
    const viewer=report.artifacts.find(a=>a.path.endsWith('timeline.html'));
    await page.goto(pathToFileURL(join(out,viewer.path)).href);
    assert.match(await page.innerText('#step'),/#0/);
    await page.click('#next');
    assert.match(await page.innerText('#step'),/#1/);
    await page.click('#branch');
    assert.match(await page.innerText('#step'),/#0/);
    await page.click('#film');
    assert.ok(await page.locator('#video').isVisible());
    await page.locator('#video').evaluate(async video=>{await video.play();video.pause();});
  } finally {await browser.close();}
});


test('flags browser errors in the report without leaking application log text', live, async t=>{
  const {run}=fixture(t,tower.replace('floor++;',"{ console.error('token=private'); floor++; }"));
  const result=await run({});
  assert.equal(result.findings.find(f=>f.id==='play.console')?.severity,'error');
  assert.equal(result.summary.browserErrors,1);
  assert.ok(!JSON.stringify(result).includes('private'));
});

test('a diverged restore stops exploration and records the incorrect checkpoint',live,async t=>{
  const {run,read}=fixture(t,fork.replace('room=checkpoint','room="Wrong"'));
  const result=await run({});
  assert.equal(result.summary.exhaustive,false);
  assert.equal(result.findings.find(f=>f.id==='play.diverged')?.severity,'error');
  assert.match(read(result.artifacts.find(a=>a.path.endsWith('timeline.jsonl')).path), /"area":"Wrong"/);
});


test('baseline verification rechecks the failing route before crediting a fix', live, async t=>{
  const source=tower.replace('tutorial:{done: floor===2}','hp:floor===2?0:10');
  const {run,update}=fixture(t,source);
  const config={rules:[{id:'health',path:'hp',op:'gte',value:1}]};
  const baseline=await run(config);
  assert.ok(baseline.findings.some(f=>f.id==='rule.health'));
  update(source.replace('floor===2?0:10','floor===2?1:10'));
  assert.ok((await run(config,baseline)).verified.includes('rule.health'));
  update(source.replace('floor===2?0:10','floor===2?undefined:10'));
  assert.ok(!(await run(config,baseline)).verified.includes('rule.health'));
});
