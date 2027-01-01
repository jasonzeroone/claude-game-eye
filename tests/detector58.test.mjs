import {mkdirSync,mkdtempSync,writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {join} from 'node:path';
import {openBench} from '../plugins/game-eye/skills/game-eye/studio/sight/bench.mjs';
import {workspaceContext} from '../plugins/game-eye/skills/game-eye/studio/context.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {openDetector,detectorAvailable} from '../plugins/game-eye/skills/game-eye/studio/sight/detector/index.mjs';

test('offline detection refuses malformed queries and ignores model locations from game data',async t=>{
  const home=process.env.GAME_EYE_DETECTOR_HOME;
  t.after(()=>{if(home===undefined)delete process.env.GAME_EYE_DETECTOR_HOME;else process.env.GAME_EYE_DETECTOR_HOME=home});
  delete process.env.GAME_EYE_DETECTOR_HOME;
  for(const labels of [[],[''],[' ','dog'],['horse','Horse'],['abc\n123'],['x'.repeat(65)],Array.from({length:33},(_,i)=>String(i))]){
    await assert.rejects(openDetector({labels}),/labels/);
  }
  for(const threshold of [NaN,0,2,'0.1'])await assert.rejects(openDetector({labels:['tree'],threshold}),/threshold/);
  for(const value of ['','.','http://example.invalid','//example.invalid/share','\\\\example.invalid\\share']){
    process.env.GAME_EYE_DETECTOR_HOME=value;
    assert.equal(detectorAvailable(),false);
    await assert.rejects(openDetector({labels:['tree'],home,model:'ignored'}),/GAME_EYE_DETECTOR_HOME/);
  }
});

test('offline OWL-ViT locates an object in an unannotated game screenshot', {
  skip:!process.env.GAME_EYE_LIBS||!detectorAvailable(),
  timeout:65000
},async t=>{
  const labels=['sun','yellow box','box','orange box','drone','tower','elephant'];
  const fetch=globalThis.fetch;
  t.after(()=>{globalThis.fetch=fetch});
  globalThis.fetch=()=>{throw Error('Unexpected model download')};
  const detector=await openDetector({labels,threshold:.05});
  t.after(()=>detector.close());
  await assert.rejects(detector.detect(Buffer.from('invalid')),/PNG/);
  const bench=await openBench(workspaceContext(process.cwd()),{allowPlay:true});
  t.after(()=>bench.close());
  const {png}=await bench.capture();
  const detections=await detector.detect(png);
  t.diagnostic(JSON.stringify(detections.slice(0,8)));
  for(const d of detections){
    assert.ok(labels.includes(d.label)&&d.score>=.05&&d.score<=1);
    assert.ok(d.x>=d.w/2&&d.x<=960-d.w/2&&d.y>=d.h/2&&d.y<=540-d.h/2);
  }
  assert.ok(detections.some(d=>d.label==='sun'&&Math.abs(d.x-320)<45&&Math.abs(d.y-143)<45));
  const area=detections.filter(d=>Math.abs(d.x-608)<20&&Math.abs(d.y-342)<20);
  assert.deepEqual(area.map(d=>d.label),['yellow box']);
  assert.ok(!detections.some(d=>d.label==='elephant'));
  await detector.close();
  await assert.rejects(detector.detect(png),/closed/);
});

test('a missing profile installation gives an offline setup error without fetching files',()=>{
  const profile=join(process.cwd(),'.eye/detector58/no-such-profile');
  const env={...process.env,USERPROFILE:profile,HOME:profile};
  delete env.GAME_EYE_DETECTOR_HOME;
  const entry=new URL('../plugins/game-eye/skills/game-eye/studio/sight/detector/index.mjs',import.meta.url);
  const code=`import {openDetector} from ${JSON.stringify(entry.href)};
    globalThis.fetch=()=>{throw Error('Unexpected model download')};
    await openDetector({labels:['key']});`;
  const probe=spawnSync(process.execPath,['--input-type=module','-e',code],{env,encoding:'utf8',windowsHide:true});
  assert.notEqual(probe.status,0);
  assert.match(probe.stderr,/Missing offline detector/);
});

test('altered model files fail before loading the inference runtime',async t=>{
  const home=process.env.GAME_EYE_DETECTOR_HOME;
  t.after(()=>{if(home===undefined)delete process.env.GAME_EYE_DETECTOR_HOME;else process.env.GAME_EYE_DETECTOR_HOME=home});
  const folder=workspaceContext(process.cwd()).directory('.eye/detector58',true);
  const testHome=mkdtempSync(join(folder,'incomplete-'));
  process.env.GAME_EYE_DETECTOR_HOME=testHome;
  mkdirSync(join(testHome,'owlvit'));
  assert.equal(detectorAvailable(),false);
  // Preserve the correct byte length, so only verification of the contents can catch this.
  writeFileSync(join(testHome,'owlvit/config.json'),Buffer.alloc(583,32));
  await assert.rejects(openDetector({labels:['coin']}),/offline detector.*config\.json/i);
});
