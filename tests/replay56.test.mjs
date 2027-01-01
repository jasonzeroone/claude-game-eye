import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createRequire} from 'node:module';
import {workspaceContext} from '../plugins/game-eye/skills/game-eye/studio/context.mjs';
import {origin,sandbox} from '../plugins/game-eye/skills/game-eye/studio/play/browser.mjs';
import {create} from '../plugins/game-eye/skills/game-eye/studio/engineering/build.mjs';
import {PracticeMatch} from '../plugins/game-eye/skills/game-eye/studio/engineering/starter/src/server/PracticeMatch.ts';

const runtime=process.env.GAME_EYE_LIBS;
test('a browser guest resets, walks east and redeems the independently replayed checkpoint once',
 {skip:!runtime,timeout:70000},async t=>{
 const dir=mkdtempSync(join(tmpdir(),'eye-replay-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true,maxRetries:6}));
 const {root,entry}=create(workspaceContext(dir),{three:join(runtime,'three')});
 const {chromium}=createRequire(join(runtime,'../package.json'))('playwright');
 const browser=await chromium.launch({args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
 t.after(()=>browser.close());
 const session=await browser.newContext({serviceWorkers:'block',acceptDownloads:false});
 await sandbox(session,join(root,entry));
 const page=await session.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.clock.install({time:new Date('2025-02-01T00:00:00Z')});
 await page.clock.pauseAt(new Date('2025-02-01T00:01:00Z'));
 await page.goto(origin+'/index.html');
 await page.clock.runFor(80);
 assert.equal(await page.evaluate(()=>window.__gameEyeVision().mode),'2d');
 await page.keyboard.press('KeyR');
 assert.equal(await page.evaluate(()=>window.__gameEyeVision().tick),0);
 await page.keyboard.down('KeyD');
 // 87 browser animation frames at 16 ms advance 167 whole physics ticks.
 await page.clock.runFor(1392);
 await page.keyboard.up('KeyD');
 const {player,tick}=await page.evaluate(()=>window.__gameEyeVision());
 assert.equal(tick,167);
 assert.ok(player.x>=2.5&&player.hp>0);
 const matchId='practice-east',build='e'.repeat(64);
 const keys=await crypto.subtle.generateKey('Ed25519',false,['sign','verify']);
 const match=new PracticeMatch({matchId,build,seed:347,privateKey:keys.privateKey});
 // The fixture knows the scripted controls and clock separately from the client submission.
 await match.observe([{tick:0,action:'x',value:1},{tick:0,action:'y',value:0},{tick:0,action:'held',value:0}],167);
 const submission=await page.evaluate(({matchId,build})=>window.__gameEyeCheckpoint(matchId,build),{matchId,build});
 assert.equal(submission.summary.durationSec,167/120);
 const voucher=await match.issue(submission);
 assert.deepEqual(await match.redeem(voucher,keys.publicKey),
  {matchId,owner:'guest',reward:1,mode:'mock',status:'redeemed'});
 await assert.rejects(match.redeem(voucher,keys.publicKey),/spent/);
 assert.deepEqual(errors,[]);
});
