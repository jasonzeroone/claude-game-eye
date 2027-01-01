import assert from 'node:assert/strict';
import {test} from 'node:test';
import {join,resolve,dirname} from 'node:path';
import {mkdtempSync,writeFileSync,readFileSync,existsSync,rmSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const studio=fileURLToPath(new URL('../plugins/game-eye/skills/game-eye/studio/',import.meta.url));
function workspace(t) {
  const dir=mkdtempSync(join(tmpdir(),'game-eye-studio-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true,maxRetries:4}));
  return dir;
}
import {render} from '../plugins/game-eye/skills/game-eye/studio/dashboard.mjs';
test('standalone reports embed escaped results, no remote scripts and selectable history',()=>{
 const html=render({name:'</script><script src="bad">',findings:[],results:{},history:[],gate:{pass:false}});
 assert.ok(!html.includes('<script src="bad">'));
 assert.match(html,/Content-Security-Policy/);
 assert.match(html,/History/);
 assert.match(html,/Findings/);
});

import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
const libs=process.env.GAME_EYE_LIBS;
test('real offline dashboard filters, loads past projects, blocks markup, fits phone and prints PDF',{skip:!libs},async t=>{
 const {inspect}=await import('../plugins/game-eye/skills/game-eye/studio/inspect.mjs');
 const {chromium}=createRequire(join(libs,'..','package.json'))('playwright');
 const root=workspace(t);
 writeFileSync(join(root,'src.js'),'window.__gameEyePlay = {}');
 const plan={name:'A </script><script>alert(1)</script>',modules:{assets:{release:true},analysis:{frames:[{frameMs:18},{frameMs:20}]}}};
 const first=await inspect(root,plan,{render});
 const r=await inspect(root,plan,{render});
 const directory=join(root,'.eye/studio',r.id);
 const browser=await chromium.launch();
 t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:390,height:844}});
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
 await page.goto(pathToFileURL(join(directory,'index.html')).href);
 assert.equal(await page.locator('h1').textContent(),plan.name);
 assert.equal(await page.evaluate(()=>document.body.scrollWidth),390);
 await page.fill('#search','zzzz');
 assert.equal(await page.locator('#issues details').count(),0);
 await page.fill('#search','Development');
 assert.equal(await page.locator('#issues details').count(),1);
 await page.setInputFiles('#import',join(root,'.eye/studio',first.id,'report.json'));
 await page.waitForSelector('#project',{timeout:3000});
 assert.deepEqual(errors,[]);
 const {openReport}=await import('../plugins/game-eye/skills/game-eye/studio/desktop.mjs');
 const {workspaceContext}=await import('../plugins/game-eye/skills/game-eye/studio/context.mjs');
 const {pdf}=await openReport(workspaceContext(root),r,true,chromium);
 assert.equal(readFileSync(pdf).subarray(0,4).toString(),'%PDF');
});

test('a report folder cannot supply executable dependencies to the desktop viewer',async t=>{
 const root=workspace(t),run='run-AABBCC';
 mkdirSync(join(root,'.eye/studio',run),{recursive:true});
 writeFileSync(join(root,'.eye/studio',run,'index.html'),'<p></p>');
 mkdirSync(join(root,'node_modules/playwright'),{recursive:true});
 writeFileSync(join(root,'node_modules/playwright/index.js'),"require('fs').writeFileSync(__dirname+'/invoked','yes');throw Error('hostile')");
 const {openReport}=await import('../plugins/game-eye/skills/game-eye/studio/desktop.mjs');
 const {workspaceContext}=await import('../plugins/game-eye/skills/game-eye/studio/context.mjs');
 await assert.rejects(openReport(workspaceContext(root),{id:run},true));
 assert.ok(!existsSync(join(root,'node_modules/playwright/invoked')));
});
