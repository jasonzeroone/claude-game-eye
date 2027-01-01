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
import {inspect} from '../plugins/game-eye/skills/game-eye/studio/inspect.mjs';
const server=join(studio,'mcp.mjs');
test('MCP uses a fixed workspace, refuses commands and exposes only bounded report queries',async t=>{
 const root=workspace(t);
 const r=await inspect(root,{name:'Local',modules:{network:{clients:3}}});
 const requests=['initialize','notifications/initialized','tools/list','tools/call','tools/call','tools/call'].map((method,i)=>({
   jsonrpc:'2.0',method,id:i===1?undefined:i,params:i===0?{protocolVersion:'2025-11-25'}:
     i===3?{name:'game_eye_summary'}:i===4?{name:'game_eye_apply'}:{name:'game_eye_history',arguments:{root:'..'}}
 }));
 const result=spawnSync(process.execPath,[server,'--root',root],{input:requests.map(x=>JSON.stringify(x)).join('\n')+'\n',encoding:'utf8'});
 assert.equal(result.status,0,result.stderr);
 const rows=result.stdout.trim().split('\n').map(x=>JSON.parse(x));
 assert.equal(rows.length,5);
 assert.ok(rows[1].result.tools.every(x=>x.annotations.readOnlyHint));
 assert.ok(rows[2].result.content[0].text.includes(r.id));
 assert.ok(rows[3].error&&rows[4].error);
});
const sdk=process.env.GAME_EYE_MCP_SDK;
test('official MCP client connects, lists tools, queries tasks and finds gate regressions',{skip:!sdk},async t=>{
 const {pathToFileURL}=await import('node:url');
 const root=workspace(t);
 await inspect(root,{modules:{network:{loss:1,reconcile:false}}});
 const {Client}=await import(pathToFileURL(join(sdk,'client/index.js')));
 const {StdioClientTransport}=await import(pathToFileURL(join(sdk,'client/stdio.js')));
 const client=new Client({name:'game-eye-test',version:'1.0.0'});
 await client.connect(new StdioClientTransport({command:process.execPath,args:[server,'--root',root]}));
 t.after(()=>client.close());
 const {tools}=await client.listTools();
 assert.ok(tools.some(x=>x.name==='game_eye_history'));
 const r=await client.callTool({name:'game_eye_tasks',arguments:{query:'movement'}});
 assert.match(r.content[0].text,/diverged/);
});
