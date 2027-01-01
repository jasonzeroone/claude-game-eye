import {test} from 'node:test';
import assert from 'node:assert/strict';
import {analyze} from '../plugins/game-eye/skills/game-eye/studio/sandbox5/index.mjs';

import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {inspect} from '../plugins/game-eye/skills/game-eye/studio/inspect.mjs';
const example=new URL('../plugins/game-eye/skills/game-eye/studio/sandbox5/example/game-eye.json',import.meta.url);
async function review(t){
  const root=mkdtempSync(join(tmpdir(),'game-eye-gameplay-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const plan=JSON.parse(readFileSync(example));
  const report=await inspect(root,plan);
  const lab=report.results.sandbox5;
  assert.equal(!!lab.error,false,lab.findings[0]?.detail);
  assert.equal(report.gate.errors,0);
  assert.equal(lab.summary.encounters,6000);
  return join(root,'.eye/studio',report.id,'sandbox5',lab.artifacts[0].path);
}

test('inspect generates a portable gameplay review using strict document policy',async t=>{
  const file=await review(t);
  const html=readFileSync(file,'utf8');
  assert.match(html,/script-src 'sha256-/);
  assert.doesNotMatch(html,/unsafe-inline|<script src|https:\/\//);
});
test('browser isolates matchups and recomputes economic scenarios offline',{skip:!process.env.GAME_EYE_LIBS},async t=>{
  const file=await review(t);
  const {chromium}=createRequire(join(process.env.GAME_EYE_LIBS,'game-eye.cjs'))('playwright');
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({offline:true});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(pathToFileURL(file).href);
  await page.locator('#build').selectOption({index:1},{timeout:3000});
  assert.equal(await page.locator('#duels tbody tr').count(),2);
  await page.getByRole('button',{name:'Economy'}).click();
  const old=await page.locator('#quote').innerText();
  await page.locator('#production').fill('30');
  assert.notEqual(await page.locator('#quote').innerText(),old);
  await page.getByRole('button',{name:'Reset'}).click();
  assert.equal(await page.locator('#quote').innerText(),old);
  assert.deepEqual(errors,[]);
});
