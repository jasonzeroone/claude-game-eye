import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,writeFileSync,readFileSync,readdirSync,existsSync,realpathSync} from 'node:fs';
import {basename,join} from 'node:path';
import {createRequire} from 'node:module';
import {workspaceContext} from '../plugins/game-eye/skills/game-eye/studio/context.mjs';
import {open} from '../plugins/game-eye/skills/game-eye/studio/app/run.mjs';

const libs=process.env.GAME_EYE_LIBS;
async function windowFor(t,allowPlay){
  const base=workspaceContext(process.cwd()).directory('.eye/Desktop5',true);
  const root=realpathSync(mkdtempSync(join(base,'lab-')));
  console.log('Scenario sandbox',basename(root));
  const web=join(root,'web');
  mkdirSync(web);
  writeFileSync(join(web,'index.html'),'<canvas></canvas><script>let done=false;window.__gameEyePlay={disposable:true,reset(){done=false},act(id){done=id==="learn"},observe(){return {state:{tutorial:{done}}}}}</script>');
  const {chromium}=createRequire(join(libs,'..','package.json'))('playwright');
  const app=await open({roots:[root],chromium,allowPlay,headless:true});
  t.after(()=>app.close());
  const {page}=app;
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  page.setDefaultTimeout(6000);
  await page.locator('#project option').first().waitFor({state:'attached'});
  return {page,root,errors};
}

test('Desktop builds a versioned scenario from an empty project and replays a disposable game with consent',
 {skip:!libs,timeout:50000},async t=>{
  const {root,page,errors}=await windowFor(t,true);
  const $=s=>page.locator(s);
  await $('#setup').click();
  await $('#start:enabled').waitFor();
  assert.equal(JSON.parse(readFileSync(join(root,'game-eye.json'))).development.entry,'web/index.html');
  await $('#scenarios').click();
  await $('#routeName').fill('Introduction');
  await $('[data-add="key"]').click();
  await $('[data-add="touch"]').click();
  await $('[data-add="wait"]').dragTo($('#stepList li').first());
  assert.equal(await $('#stepList li').count(),4);
  assert.equal(await $('#stepList li').first().getAttribute('data-kind'),'wait');
  await $('#stepList li').first().dragTo($('#stepList li').nth(2));
  assert.deepEqual(await $('#stepList li').evaluateAll(list=>list.map(x=>x.dataset.kind)),['action','key','wait','touch']);
  await $('#stepList li').first().locator('.stepSelect').click();
  await page.screenshot({path:join(root,'builder.png')});
  await $('#saveRoute').click();
  await $('#routeLibrary option:nth-child(2)').waitFor({state:'attached'});
  const folder=join(root,'.eye/scenarios');
  const current=readdirSync(folder)[0];
  const original=JSON.parse(readFileSync(join(folder,current)));
  assert.equal(original.name,'Introduction');
  assert.equal(original.steps[0].expect[0].path,'tutorial.done');
  await $('#stepList li').last().locator('.removeStep').click();
  await $('#saveRoute').click();
  await $('#routeLibrary option:nth-child(3)').waitFor({state:'attached'});
  assert.deepEqual(JSON.parse(readFileSync(join(folder,current))),original);
  await $('#routeLibrary').selectOption('.eye/scenarios/'+current);
  await $('#stepList li:nth-child(4)').waitFor();
  await $('#replayRoute').click();
  assert.equal(await $('#verifyReplay').isEnabled(),false);
  assert.equal(existsSync(join(root,'.eye/replays')),false);
  await $('#replayTrust').check();
  await $('#verifyReplay').click();
  await $('#routeStatus').getByText(/Passed/).waitFor({timeout:22000});
  assert.equal(readdirSync(join(root,'.eye/replays')).length,1);
  assert.deepEqual(errors,[]);
});

test('Mobile-width scenario authoring remains accessible and cannot bypass disabled gameplay',
 {skip:!libs,timeout:25000},async t=>{
  const {page,root,errors}=await windowFor(t,false);
  await page.setViewportSize({width:390,height:844});
  const $=s=>page.locator(s);
  await $('#scenarios').click();
  await $('#routeName').waitFor();
  await $('[data-add="pad"]').click();
  await $('#stepList li').last().locator('.moveUp').click();
  assert.equal(await $('#stepList li').first().getAttribute('data-kind'),'pad');
  assert.equal(await $('#replayRoute').isEnabled(),false);
  assert.equal(await page.evaluate(()=>document.body.scrollWidth),390);
  assert.equal(await $('#builder').evaluate(d=>d.scrollWidth<=d.clientWidth),true);
  await page.screenshot({path:join(root,'mobile.png')});
  await $('#routeName').fill('Invalid name!');
  await $('#saveRoute').click();
  assert.equal(existsSync(join(root,'.eye/scenarios')),false);
  assert.deepEqual(errors,[]);
});


test('Desktop keeps edits on cancel, handles typed checks and supports keyboard sequence editing',
 {skip:!libs,timeout:25000},async t=>{
  const {root,page,errors}=await windowFor(t,false);
  const $=s=>page.locator(s);
  await $('#scenarios').click();
  await $('#newRoute').click();
  await $('[data-add=pointer]').click();
  await page.getByLabel('X position').fill('0.075');
  await page.getByLabel('Mechanic').fill('tap');
  await $('#addCheck').click();
  await page.getByLabel('State path').fill('player.coins');
  await page.getByLabel('Type',{exact:true}).selectOption('number');
  await page.getByLabel('Comparison').selectOption('gte');
  await page.getByLabel('Value',{exact:true}).fill('2.5');
  await $('#closeBuilder').click();
  await $('#keepEditing').click();
  await $('[data-add=wait]').click();
  await $('#stepList li').last().locator('.stepSelect').press('Alt+ArrowUp');
  assert.equal(await $('#stepList li').first().getAttribute('data-kind'),'wait');
  await $('#stepList li').first().locator('.copyStep').click();
  await $('#saveRoute').click();
  await $('#routeLibrary option:nth-child(2)').waitFor({state:'attached'});
  const folder=join(root,'.eye/scenarios');
  const route=JSON.parse(readFileSync(join(folder,readdirSync(folder)[0])));
  assert.equal(route.steps.length,3);
  assert.equal(route.steps[2].x,.075);
  assert.deepEqual(route.steps[2].expect,[{path:'player.coins',op:'gte',value:2.5}]);
  assert.deepEqual(errors,[]);
});


test('Desktop can stop an active replay, retains the draft and permits another replay',
 {skip:!libs,timeout:32000},async t=>{
  const {root,page,errors}=await windowFor(t,true);
  const $=s=>page.locator(s);
  await $('#scenarios').click();
  await page.getByLabel('Delay (ms)').fill('30000');
  assert.equal(await $('#stopReplay').count(),1);
  const start=async()=>{
    await $('#replayRoute').click();
    await $('#replayTrust').check();
    await $('#verifyReplay').click();
  };
  await start();
  await $('#stopReplay:enabled').waitFor();
  assert.equal(await $('#saveRoute').isEnabled(),false);
  for(let i=0;i<200&&!existsSync(join(root,'.eye/replays'));i++)
    await new Promise(resolve=>setTimeout(resolve,30));
  assert.ok(existsSync(join(root,'.eye/replays')));
  await $('#stopReplay').click();
  await $('#routeStatus').getByText(/Replay stopped/).waitFor();
  const replays=join(root,'.eye/replays');
  assert.ok(readdirSync(replays).every(dir=>!existsSync(join(replays,dir,'measurements.json'))));
  assert.equal(existsSync(join(root,'.eye/studio')),false);
  assert.equal(await page.getByLabel('Delay (ms)').inputValue(),'30000');
  await page.getByLabel('Delay (ms)').fill('0');
  await start();
  await $('#routeStatus').getByText(/Passed/).waitFor({timeout:15000});
  assert.deepEqual(errors,[]);
});

test('workspace refuses duplicate replays atomically and close aborts outstanding work',async()=>{
  const {workspace}=await import('../plugins/game-eye/skills/game-eye/studio/app/workspace.mjs');
  const root=workspaceContext(process.cwd()).directory('.eye/Desktop5',true);
  const desk=workspace([root],{allowPlay:true});
  const input={type:'replay',project:0,play:true,route:{},entry:'missing/index.html'};
  const first=desk.request(input).catch(e=>e);
  const other=desk.request(input);
  desk.close();
  await assert.rejects(other,/already running/);
  assert.deepEqual(await first,{stopped:true});
  await assert.rejects(desk.request(input),/closed/);
});
