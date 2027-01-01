import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {workspaceContext} from '../plugins/game-eye/skills/game-eye/studio/context.mjs';
import {origin,sandbox} from '../plugins/game-eye/skills/game-eye/studio/play/browser.mjs';
import {create} from '../plugins/game-eye/skills/game-eye/studio/engineering/build.mjs';
import {createSensor} from '../plugins/game-eye/skills/game-eye/studio/sight/pixels.mjs';

const libs=process.env.GAME_EYE_LIBS;
async function sample(browser,entry,mode){
  const context=await browser.newContext({viewport:{width:1280,height:900},serviceWorkers:'block',acceptDownloads:false});
  try{
    await sandbox(context,entry);
    const page=await context.newPage();
    const errors=[];
    page.on('pageerror',()=>errors.push('runtime'));
    page.on('requestfailed',()=>errors.push('asset'));
    page.on('response',r=>{if(r.status()>=400)errors.push('request')});
    await page.clock.install({time:new Date('2025-02-01T00:00:00Z')});
    await page.clock.pauseAt(new Date('2025-02-01T00:01:00Z'));
    await page.goto(origin+'/index.html#'+mode,{waitUntil:'networkidle'});
    // Count browser animation callbacks without consulting the game's frame or entity data.
    const elapsed=await page.evaluateHandle(()=>{
      let frames=0;
      function step(){frames++;requestAnimationFrame(step)}
      requestAnimationFrame(step);
      return ()=>frames;
    });
    await page.clock.runFor(1040);
    assert.ok(await elapsed.evaluate(read=>read())>=60);
    await elapsed.dispose();
    const clip=await page.locator('canvas#arena').boundingBox();
    assert.ok(clip?.width>0&&clip.height>0);
    const sensor=createSensor(),samples=[];
    await page.keyboard.down('KeyD');
    await page.clock.runFor(240);
    for(let i=0;i<8;i++){
      if(i)await page.clock.runFor(48);
      const png=await page.screenshot({clip,type:'png'});
      const {detections,flow}=sensor.read(png);
      assert.ok(detections.length>0&&detections.every(d=>d.label==='patch'));
      if(i===0)assert.equal(flow,null);
      else{
        assert.ok(flow?.samples>0,mode+' needs matched pixel patches at '+i);
        assert.ok(flow.x<0,mode+' scenery should move left during the eastward walk, saw '+JSON.stringify(flow));
        assert.ok(detections.some(d=>d.flow?.x<0));
      }
      samples.push({png,t:i*48/1000,image:mode+'-'+i+'.png',flow});
    }
    await page.keyboard.up('KeyD');
    assert.deepEqual(errors,[]);
    return samples;
  }finally{await context.close()}
}

test('marker-free sight measures eastward movement from consecutive Signal Keep canvas images in both views',
 {skip:!libs,timeout:90000},async t=>{
  const dir=mkdtempSync(join(tmpdir(),'eye-signal57-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true,maxRetries:6}));
  const {root,entry}=create(workspaceContext(dir),{three:join(libs,'three')});
  const {chromium}=createRequire(join(libs,'../package.json'))('playwright');
  const browser=await chromium.launch({args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND','--enable-unsafe-swiftshader']});
  t.after(()=>browser.close());
  const captures={};
  for(const mode of ['2d','3d']){
    const samples=await sample(browser,join(root,entry),mode);
    captures[mode]=samples;
    t.diagnostic(mode+' horizontal flow in px per 48 ms: '+samples.slice(1).map(s=>s.flow.x).join(', '));
  }
  if(process.env.GAME_EYE_SAVE_SIGNAL57==='1'){
    const out=workspaceContext(process.cwd()).directory('.eye/signal57',true);
    for(const [mode,samples] of Object.entries(captures)){
      for(const {image,png} of samples)writeFileSync(join(out,image),png,{flag:'wx'});
      const frames=samples.map(({image,t})=>({image,t}));
      writeFileSync(join(out,mode+'.json'),JSON.stringify({frames},null,2)+'\n',{flag:'wx'});
    }
  }
});
