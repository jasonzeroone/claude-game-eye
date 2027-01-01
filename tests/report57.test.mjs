import {test} from 'node:test';
import assert from 'node:assert/strict';
import {renderSight} from '../plugins/game-eye/skills/game-eye/studio/sight/report.mjs';

const object={id:'cache:1',label:'cache',x:76,y:45,w:28,h:30,vx:-8,vy:0,layer:'midground'};
const step={frame:1,t:0,width:160,height:90,image:'frame-0001.png',
  lines:['[OBSERVED]: Cache in view','[INFERRED]: Near a pillar','[PREDICTION]: Shift left','[CALIBRATION]: None','[ACTION]: Move right'],
  observed:[object],inferred:[],predictions:[{id:object.id,x:65,y:45,w:28,h:30}]};

test('the sight report admits only numbered PNGs, isolates log text and excludes private capture data',()=>{
  const html=renderSight([{...step,lines:['</script><img src=x>',...step.lines.slice(1)],
    observed:[{...object,metadata:'private-capture'}],trace:'internal-trace'}]);
  assert.match(html,/default-src 'none'/);
  assert.match(html,/script-src 'sha256-/);
  assert.doesNotMatch(html,/unsafe-inline|<img src=x>|private-capture|internal-trace/);
  assert.match(html,/frame-0001\.png/);
  for(const image of ['../a.png','file:///tmp/a.png','https://example.invalid/a.png','frame-0001.png?value=1']){
    assert.throws(()=>renderSight([{...step,image}]),/image/i);
  }
  assert.throws(()=>renderSight([]),/frame/i);
});

import {createRequire} from 'node:module';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {mkdtempSync,writeFileSync} from 'node:fs';
import {deflateSync} from 'node:zlib';
import {chunk} from '../plugins/game-eye/skills/game-eye/qa/images.mjs';
import {workspaceContext} from '../plugins/game-eye/skills/game-eye/studio/context.mjs';

const libs=process.env.GAME_EYE_LIBS;
test('offline playback compares prior forecasts to current sightings and keeps hidden objects distinct',{skip:!libs},async t=>{
  const {chromium}=createRequire(join(libs,'..','package.json'))('playwright');
  const browser=await chromium.launch({args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1360,height:850},serviceWorkers:'block'});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
  await page.route(/^https?:/,r=>{errors.push('External request');return r.abort()});
  page.setDefaultTimeout(2600);
  const dir=mkdtempSync(join(workspaceContext(process.cwd()).directory('.eye/report57',true),'run-'));
  const header=Buffer.alloc(13);
  header.writeUInt32BE(160,0);header.writeUInt32BE(90,4);header[8]=8;header[9]=2;
  const rows=Buffer.alloc(90*481);
  for(let y=0;y<90;y++)rows.fill(47,481*y+1,481*(y+1));
  const png=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]);
  const second={...step,frame:2,t:.2,image:'frame-0002.png',
    observed:[{...object,x:62}],inferred:[{...object,id:'pillar:2',x:110,status:'occluded'},{...object,id:'drone:3',x:-80,status:'out-of-frame'}],
    lines:['[OBSERVED]: Object at x=62','[INFERRED]: Pillar occluded','[PREDICTION]: Move left','[CALIBRATION]: Offset 3 px','[ACTION]: Hold']};
  for(const frame of [step,second])writeFileSync(join(dir,frame.image),png);
  writeFileSync(join(dir,'index.html'),renderSight([{...step,predictions:[
    ...step.predictions,{id:'unsure:4',x:null,y:12,w:23,h:34}
  ]},second]));
  await page.goto(pathToFileURL(join(dir,'index.html')).href);
  const count=type=>page.locator('svg rect.'+type).count();
  assert.equal(await count('observed'),1);
  assert.equal(await count('forecast'),0);
  await page.keyboard.press('ArrowRight');
  await page.getByLabel('Prior forecast').check();
  assert.equal(await count('forecast'),1);
  assert.equal(await count('inferred'),1);
  assert.equal(await page.locator('svg rect.forecast').getAttribute('x'),'51');
  assert.equal(await page.locator('svg rect.observed').getAttribute('x'),'48');
  assert.match(await page.locator('main').innerText(),/Offset 3 px/);
  const labelsFit=()=>page.evaluate(()=>{
    const [a,b]=[...document.querySelectorAll('#overlay text')].map(el=>el.getBoundingClientRect());
    return a.height<=20&&b.height<=20&&(a.right<=b.left||b.right<=a.left||a.bottom<=b.top||b.bottom<=a.top);
  });
  assert.ok(await labelsFit());
  await page.screenshot({path:join(dir,'report.png')});
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:join(dir,'phone.png'),fullPage:true});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  assert.ok(await page.evaluate(()=>[...document.querySelectorAll('td')].every(cell=>cell.getBoundingClientRect().right<=innerWidth)));
  assert.ok(await labelsFit());
  await page.getByRole('button',{name:'Previous frame'}).click();
  assert.equal(await count('inferred'),0);
  await page.getByRole('button',{name:'Play',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('img').getAttribute('src')==='frame-0002.png');
  assert.deepEqual(errors,[]);
});
