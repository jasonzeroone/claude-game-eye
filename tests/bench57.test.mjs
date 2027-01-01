import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {mkdtempSync,writeFileSync} from 'node:fs';
import {openBench} from '../plugins/game-eye/skills/game-eye/studio/sight/bench.mjs';
import {workspaceContext} from '../plugins/game-eye/skills/game-eye/studio/context.mjs';
import {decode} from '../plugins/game-eye/skills/game-eye/qa/images.mjs';

test('the sight bench refuses to stage or launch without explicit play permission',async()=>{
  for(const options of [undefined,{}, {allowPlay:'false'}])await assert.rejects(openBench(null,options),/allow-play/);
});


function bounds({width,height,channels,rows},color){
  const rgb=Buffer.from(color.slice(1),'hex');
  let min=width,max=-1,count=0;
  for(let y=0;y<height;y++){
    let i=(width*channels+1)*y+1;
    for(let x=0;x<width;x++,i+=channels){
      if(Math.abs(rows[i]-rgb[0])>8||Math.abs(rows[i+1]-rgb[1])>8||Math.abs(rows[i+2]-rgb[2])>8)continue;
      min=Math.min(min,x);max=Math.max(max,x);count++;
    }
  }
  return count?{count,x:(min+max+1)/2,width:max-min+1}:null;
}

test('an offline pinhole view reveals, hides and recovers the cache using only rendered pixels',
 {skip:!process.env.GAME_EYE_LIBS,timeout:65000},async t=>{
  const ctx=workspaceContext(process.cwd());
  const proof=mkdtempSync(join(ctx.directory('.eye/bench57',true),'check-'));
  const bench=await openBench(ctx,{allowPlay:true});
  t.after(()=>bench.close());
  const seen=[];
  for(let index=0;index<9;index++){
    if(index)await bench.act({dx:.5});
    const sample=await bench.capture();
    assert.deepEqual(Object.keys(sample).sort(),['camera','png','t']);
    assert.equal(sample.camera.x,index*.5);
    assert.ok(Math.abs(sample.camera.fx-640)<.01);
    assert.equal(sample.t,index*.25);
    writeFileSync(join(proof,index+'.png'),sample.png);
    const image=decode(sample.png);
    assert.equal(image.width,960);assert.equal(image.height,540);
    seen.push(Object.fromEntries(bench.targets.map(({label,color})=>[label,bounds(image,color)])));
  }
  assert.ok(seen[0].cache.count>1300);
  assert.ok(seen[2].cache.count>0&&seen[2].cache.count<seen[0].cache.count);
  for(const step of [3,4,5])assert.equal(seen[step].cache,null);
  assert.ok(seen[8].cache.count>1300);
  assert.ok(Math.abs(seen[0].pillar.x-seen[1].pillar.x-64)<=1);
  assert.ok(Math.abs(seen[0].beacon.x-seen[1].beacon.x-19)<=1);
  assert.ok(seen[5].drone.x-seen[4].drone.x<seen[1].drone.x-seen[0].drone.x);
  await bench.act({dx:0});
  const still=await bench.capture();
  assert.equal(still.camera.x,4);
  assert.equal(still.t,2.25);
  await bench.act({dx:-1});
  assert.equal((await bench.capture()).camera.x,3);
  for(const dx of [undefined,NaN,Infinity,2,-1.01,'1'])await assert.rejects(bench.act({dx}),/dx/);
  await bench.close();
  await assert.rejects(bench.capture(),/closed/);
});
