import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { inspect } from '../inspect.mjs';
import { render } from '../dashboard.mjs';

// Synthetic training data. The normal Studio checks generate every finding.
export function harborScene({materialMissing=true}={}){
  const objects=[];
  function box(id,x,y,z,w,h,d,extra={}){
    objects.push({id,center:[x,y+h/2,z],size:[w,h,d],...extra});
  }
  box('Breakwater',0,-.65,0,24,.65,16,{solid:false});
  box('South pier',4,-.35,10,4.5,.35,4);
  box('Watchtower',-7,.7,-3,3.6,4.7,3.6,{groundY:0,triangles:6230});
  box('Tower platform',-7,5.4,-3,4.1,.5,4.1);
  box('Signal fire',-7,5.9,-3,1.6,1.2,1.6);
  box('Old wall',0,0,-5,9,2.5,.9);
  box('Left gate',-3,0,2,2,3.7,2);
  box('Right gate',2,0,2,2,3.7,2);
  box('Arch',-.5,3.7,2,7.5,.75,2.2);
  box('Customs hall',7,0,-3,5,3,5,{materialMissing});
  box('Mezzanine',7,3,-3,4,1,4);
  box('Signal house',7,4,-3,2,1.7,2);
  box('Supply crate',7.8,0,4,1.8,1.7,1.8,{expectedSize:[1,1,1]});
  for(let i=0;i<6;i++)box('Cargo '+(i+1),-10+1.5*(i%3),0,3+1.6*Math.floor(i/3),1.3,1.25,1.3);
  for(let i=0;i<8;i++)box('Post '+(i+1),-10+i*2.8,0,-6.6,.5,1.3,.5);
  for(let i=0;i<5;i++)box('Step '+(i+1),.5,0,5.8-i*.55,2,.16*(i+1),.55);
  const frames=Array.from({length:160},(_,i)=>({
    frameMs:13+Math.sin(i*.13)*1.6+Math.sin(i*1.24)*.75+(i===93?23:0),
    cpuMs:6+Math.sin(i*.27)*1.3+Math.sin(i*.92)*.7,
    gpuMs:9+Math.sin(i*.17)*1.8+Math.sin(i*1.83)*.7+(i===93?18:0),
  }));
  return {world:{objects},frames};
}
export async function demo(){
  const root=mkdtempSync(join(tmpdir(),'game-eye-harbor-'));
  const plan={name:'Harbor Watch · Demo',modules:{analysis:harborScene()}};
  writeFileSync(join(root,'game-eye.json'),JSON.stringify(plan,null,2),{flag:'wx'});
  await inspect(root,plan,{render});
  return root;
}
