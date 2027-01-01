import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtempSync,writeFileSync,readFileSync,existsSync,rmSync,mkdirSync,readdirSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {inspect} from '../plugins/game-eye/skills/game-eye/studio/inspect.mjs';
import {workspaceContext} from '../plugins/game-eye/skills/game-eye/studio/context.mjs';
const studio=fileURLToPath(new URL('../plugins/game-eye/skills/game-eye/studio/',import.meta.url));
function fixture(t){
 const root=mkdtempSync(join(tmpdir(),'eye5-'));
 t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:6}));
 const put=(name,data)=>{const f=join(root,name);mkdirSync(dirname(f),{recursive:true});writeFileSync(f,typeof data==='string'?data:JSON.stringify(data))};
 return {root,ctx:workspaceContext(root),put,read:name=>JSON.parse(readFileSync(join(root,name),'utf8'))};
}
import {chunk} from '../plugins/game-eye/skills/game-eye/qa/images.mjs';
import {deflateSync} from 'node:zlib';
test('measure visual drift against concept art and report inconsistent interface, lighting, scale and material attributes',async t=>{
 const {root}=fixture(t);
 const swatch=(name,r,g,b)=>{
  const ih=Buffer.alloc(13);ih.writeUInt32BE(1);ih.writeUInt32BE(1,4);ih[8]=8;ih[9]=2;
  writeFileSync(join(root,name),Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',ih),chunk('IDAT',deflateSync(Buffer.from([0,r,g,b]))),chunk('IEND',Buffer.alloc(0))]));
 };
 swatch('sun.png',255,175,5);swatch('moon.png',0,0,100);
 const profile={font:'Inter',iconSet:'flat',spacing:8,height:2,texelsPerMeter:200,shadowAngle:350};
 const style={references:[{image:'sun.png',profile}],samples:[{id:'Match',image:'sun.png',profile:{...profile,shadowAngle:2}},
 {id:'Moon',image:'moon.png',profile:{...profile,font:'Mono',height:3,texelsPerMeter:400,shadowAngle:90}}]};
 const r=await inspect(root,{modules:{style}});
 assert.equal(r.results.style.summary.compared,2);
 const found=r.findings.map(f=>f.id);
 for(const k of ['palette','font','height','texelsPerMeter','shadowAngle'])assert.ok(found.includes('Moon.'+k),found.join());
 assert.ok(found.every(k=>k.startsWith('Moon.')));
 assert.match(readFileSync(join(root,'.eye/studio',r.id,'style/style.html'),'utf8'),/#ffaf05/);
});
