import assert from 'node:assert/strict';
import {test} from 'node:test';
import {collect} from '../plugins/game-eye/skills/game-eye/studio/labs/network.mjs';

test('separate local clients converge after a connection loss, a mid-session interruption and two reward races',async()=>{
 const output=await collect({allowLocal:true,stages:[2,5],rounds:3});
 assert.equal(output.kind,'reference');
 assert.equal(output.stages.length,2);
 const row=output.stages[1];
 assert.equal(row.players,5);
 assert.ok(row.socketCount>=11);
 assert.equal(row.recoveredClients,5);
 assert.equal(row.syncedClients,5);
 assert.equal(row.grants,1);
 assert.equal(row.inventoryWrites,1);
 assert.equal(row.itemRevision,1);
 assert.equal(row.moves,15);
 assert.equal(row.retries,1);
 assert.ok(row.p95Ms>=0&&row.durationMs>0);
});

import {startServer,fixtureRoom} from '../plugins/game-eye/skills/game-eye/studio/labs/server.mjs';
import {analyze} from '../plugins/game-eye/skills/game-eye/studio/labs/index.mjs';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {workspaceContext} from '../plugins/game-eye/skills/game-eye/studio/context.mjs';

test('developer adapter exposes repeated credits, conflicting snapshots and missed capacity target without importing server code', async t=>{
 const server=await startServer(n=>{
   const game=fixtureRoom(n);
   return {interrupt:game.interrupt,async handle(row){
     const result=await game.handle(row);
     if(row.op==='claim'||row.op==='put')return {accepted:true};
     if(row.op==='state'&&result.grants)result.grants=3;
     return result;
   }};
 });
 t.after(()=>server.close());
 const capture=await collect({allowLocal:true,stages:[3],rounds:3,port:server.port,session:server.session});
 assert.equal(capture.kind,'development');
 assert.equal(capture.stages[0].interruptedReplies,1);
 const root=mkdtempSync(join(tmpdir(),'lab-'));
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 writeFileSync(join(root,'trace.json'),JSON.stringify(capture));
 const r=analyze({multiplayer:'trace.json',minPlayers:5},workspaceContext(root));
 for(const key of ['rewards','inventory','sync','capacity'])assert.ok(r.findings.some(x=>x.id.startsWith('multiplayer.'+key)),key);
 assert.equal(r.summary.verifiedPlayers,0);
 assert.doesNotMatch(JSON.stringify(r),new RegExp(server.session));
});

test('collector refuses arbitrary hosts, excessive demand, missing opt-in and a mismatched adapter session',async t=>{
 for(const option of [{host:'example.org'},{stages:[32]},{stages:[4,2]},{rounds:99},{port:4030},{allowLocal:false}])
   await assert.rejects(collect({allowLocal:true,...option}));
 const server=await startServer();
 t.after(()=>server.close());
 await assert.rejects(collect({allowLocal:true,port:server.port,session:'a'.repeat(36)}),/handshake/);
 assert.throws(()=>analyze({multiplayer:{port:server.port}}));
});

import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {readFileSync,existsSync} from 'node:fs';

test('multiplayer CLI always requires local opt-in, then exports evidence ready for a passive Studio run',t=>{
 const root=mkdtempSync(join(tmpdir(),'lab-'));
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 const script=fileURLToPath(new URL('../plugins/game-eye/skills/game-eye/studio/labs/run.mjs',import.meta.url));
 const invoke=(...args)=>spawnSync(process.execPath,[script,'multiplayer','--root',root,...args],{encoding:'utf8'});
 assert.equal(invoke().status,2);
 assert.equal(existsSync(join(root,'.eye')),false);
 const cmd=invoke('--allow-local','--stages','2,4,6','--latency-ms','1');
 assert.equal(cmd.status,0,cmd.stderr);
 const data=JSON.parse(cmd.stdout);
 const report=analyze({multiplayer:data.file,minPlayers:6},workspaceContext(root));
 assert.equal(report.summary.verifiedPlayers,6);
 assert.equal(report.findings.length,0);
 assert.equal(JSON.parse(readFileSync(join(root,data.file))).kind,'reference');
});
