import {test} from 'node:test';
import assert from 'node:assert/strict';
import {renderSight} from '../plugins/game-eye/skills/game-eye/studio/sight/report.mjs';

const spatial={resolution:256,screen:165,world:12,remembered:3,recalled:1,recycled:0,
  screenPreview:Array.from({length:1024},(_,i)=>i>=325&&i<330?1:0),
  worldPreview:Array.from({length:1024},(_,i)=>i===155?2:i===200?3:0),
  symbols:[{id:'arch:1',symbol:'AZ',worldId:'private-id'}],snapshot:'private-memory'};
const object={id:'arch:1',x:40,y:30,w:24,h:20,layer:'foreground',
  retention:{lifetime:'mission',score:.815,signals:{importance:'private-signals'}}};
const frame={frame:1,t:0,width:160,height:90,image:'frame-0001.png',spatial,
  lines:['arch in view','opening','move closer','None','forward'],observed:[object]};

test('Mneme replay keeps only bounded previews, display symbols and retention summaries',()=>{
  const html=renderSight([frame]);
  assert.match(html,/"screen":165/);
  assert.match(html,/"symbol":"AZ"/);
  assert.match(html,/"lifetime":"mission"/);
  assert.doesNotMatch(html,/private-id|private-signals|private-memory/);
  const malformed=renderSight([{...frame,spatial:{...spatial,screenPreview:['private-preview']}}]);
  assert.doesNotMatch(malformed,/private-preview|"screen":165/);
});

import {createRequire} from 'node:module';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {mkdtempSync,writeFileSync} from 'node:fs';
import {deflateSync} from 'node:zlib';
import {chunk} from '../plugins/game-eye/skills/game-eye/qa/images.mjs';
import {workspaceContext} from '../plugins/game-eye/skills/game-eye/studio/context.mjs';

const libs=process.env.GAME_EYE_LIBS;
test('both Mneme maps follow the frame and stay readable on a phone, including older recordings',{skip:!libs},async t=>{
  const {chromium}=createRequire(join(libs,'..','package.json'))('playwright');
  const browser=await chromium.launch({args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1350,height:940},serviceWorkers:'block'});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
  await page.route(/^https?:/,r=>{errors.push('external request');return r.abort()});
  const dir=mkdtempSync(join(workspaceContext(process.cwd()).directory('.eye/gridui59',true),'run-'));
  const header=Buffer.alloc(13);
  header.writeUInt32BE(160);header.writeUInt32BE(90,4);header[8]=8;header[9]=2;
  const png=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),chunk('IDAT',deflateSync(Buffer.alloc(481*90))),chunk('IEND',Buffer.alloc(0))]);
  writeFileSync(join(dir,frame.image),png);
  writeFileSync(join(dir,'index.html'),renderSight([frame,{...frame,frame:2,t:.2,
    spatial:{...spatial,screen:0,screenPreview:Array(1024).fill(0)}},{...frame,frame:3,t:.4,spatial:undefined}]));
  await page.goto(pathToFileURL(join(dir,'index.html')).href);
  const group=page.getByRole('region',{name:'Mneme'});
  assert.ok(await group.isVisible());
  assert.equal(await group.getByRole('img').count(),2);
  assert.match(await group.innerText(),/165/);
  assert.match(await page.locator('#objects').innerText(),/AZ.*arch:1/s);
  assert.match(await page.locator('#objects').innerText(),/mission/);
  const image=()=>group.locator('canvas').first().evaluate(c=>c.toDataURL());
  const before=await image();
  await page.keyboard.press('ArrowRight');
  assert.notEqual(before,await image());
  assert.match(await group.innerText(),/0 occupied/);
  assert.match(await group.innerText(),/Camera -165/);
  await page.keyboard.press('ArrowRight');
  assert.equal(await group.isVisible(),false);
  await page.keyboard.press('ArrowLeft');await page.keyboard.press('ArrowLeft');
  await page.screenshot({path:join(dir,'desktop.png'),fullPage:true});
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:join(dir,'mobile.png'),fullPage:true});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  assert.ok(await page.evaluate(()=>[...document.querySelectorAll('canvas,td')].every(c=>c.getBoundingClientRect().right<=innerWidth)));
  assert.deepEqual(errors,[]);
});
