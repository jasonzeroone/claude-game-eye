import {test} from 'node:test';
import assert from 'node:assert/strict';
import {analyze} from '../plugins/game-eye/skills/game-eye/studio/generation5/index.mjs';

import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {inspect} from '../plugins/game-eye/skills/game-eye/studio/inspect.mjs';
const sample=new URL('../plugins/game-eye/skills/game-eye/studio/generation5/example/game-eye.json',import.meta.url);
async function review(t){
  const root=mkdtempSync(join(tmpdir(),'game-eye-world-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const report=await inspect(root,JSON.parse(readFileSync(sample)));
  const result=report.results.generation5;
  assert.equal(!!result.error,false,result.findings[0]?.detail);
  assert.equal(report.gate.errors,0);
  assert.equal(result.summary.seeds,3000);
  const folder=join(root,'.eye/studio',report.id,'generation5');
  const checks=JSON.parse(readFileSync(join(folder,'routes.json')));
  assert.equal(checks.checks.length,result.summary.checks);
  const html=join(folder,'atlas.html');
  assert.match(readFileSync(html,'utf8'),/script-src 'sha256-/);
  return html;
}
test('studio publishes generated route tests and a self-contained world atlas',review);
test('offline world atlas switches observations and highlights route evidence',{skip:!process.env.GAME_EYE_LIBS},async t=>{
 const file=await review(t);
 const {chromium}=createRequire(join(process.env.GAME_EYE_LIBS,'game-eye.cjs'))('playwright');
 const browser=await chromium.launch();
 t.after(()=>browser.close());
 const page=await browser.newPage({offline:true});
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.goto(pathToFileURL(file).href);
 await page.locator('#layer').selectOption({label:'Deaths'},{timeout:3000});
 await page.locator('canvas').click();
 assert.match(await page.locator('#cell').innerText(),/Deaths/);
 await page.locator('#route').selectOption({index:1});
 assert.match(await page.locator('#distance').innerText(),/ m/);
 assert.deepEqual(errors,[]);
});
