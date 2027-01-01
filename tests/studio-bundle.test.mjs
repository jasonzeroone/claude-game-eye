import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync,readFileSync,writeFileSync,mkdtempSync,mkdirSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {readCase} from '../plugins/game-eye/skills/game-eye/studio/play/replay.mjs';

const command=fileURLToPath(new URL('../plugins/game-eye/skills/game-eye/studio/bundle.mjs',import.meta.url));
function project(t) {
  const root=mkdtempSync(join(tmpdir(),'game-eye-bundle-'));
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:3}));
  const id='run-Xab123',run=join(root,'.eye/studio',id),play=join(run,'play/play-abcdef');
  mkdirSync(play,{recursive:true});
  const report={schema:1,id,created:'2026-10-01T20:00:00Z',name:'Hidden project',
    findings:[{key:'play:rule.health',id:'rule.health',module:'play',severity:'error',status:'open',
      title:'Failed health check',detail:'Gate test failed. token=never-export',recommendation:'Check damage.',state:'private state'},
      {key:'assets:dev',id:'dev',module:'assets',title:'Unrelated finding'}],
    results:{play:{kind:'playtest',limitations:['Local build only'],artifacts:[]}}};
  function invoke(...args){
    writeFileSync(join(run,'report.json'),JSON.stringify(report));
    return spawnSync(process.execPath,[command,'--root',root,'--run',id,...args],{encoding:'utf8'});
  }
  return {root,play,report,invoke};
}
test('issue bundle includes measured limits and next steps without raw context',t=>{
  const {invoke}=project(t);
  const result=invoke('--issue','play:rule.health');
  assert.equal(result.status,0,result.stderr);
  const {folder}=JSON.parse(result.stdout);
  assert.deepEqual(readdirSync(folder).sort(),['bug.json','summary.txt']);
  for(const file of ['bug.json','summary.txt']){
    const text=readFileSync(join(folder,file),'utf8');
    assert.match(text,/Failed health check/);
    assert.match(text,/Local build only/);
    assert.match(text,/Check damage/);
    assert.doesNotMatch(text,/Hidden project|Unrelated|private state|never-export/);
  }
  assert.notEqual(JSON.parse(invoke().stdout).folder,folder);
});

test('only matching replay cases retain the original seed, predicate and route',t=>{
  const {invoke,play,report}=project(t);
  const spec={version:1,kind:'rule',area:'Gate',seed:22,inputs:['advance','attack'],
    rule:{id:'health',path:'hp',op:'gte',value:1},confirmed:true,rawLog:'do not share'};
  for(const [i,data] of [spec,{...spec,rule:{...spec.rule,id:'other'}}].entries()){
    const path='case-'+(i+1)+'.json';
    writeFileSync(join(play,path),JSON.stringify(data));
    report.results.play.artifacts.push({path:'play-abcdef/'+path});
  }
  const {folder}=JSON.parse(invoke('--issue','play:rule.health').stdout);
  const copy=join(folder,'case-1.json');
  assert.equal(existsSync(copy),true);
  assert.deepEqual(readCase(copy),readCase(join(play,'case-1.json')));
  assert.doesNotMatch(readFileSync(copy,'utf8'),/do not share/);
  assert.equal(existsSync(join(folder,'case-2.json')),false);
  assert.match(readFileSync(join(folder,'summary.txt'),'utf8'),/advance.*attack/);
});

test('only an explicit request includes this run’s recording and refuses redirected evidence',t=>{
  const {invoke,play,report}=project(t);
  const video=Buffer.from([0x1a,0x45,0xdf,0xa3,0,0,0,1]);
  writeFileSync(join(play,'play.webm'),video);
  report.results.play.artifacts.push({path:'play-abcdef/play.webm'});
  const normal=JSON.parse(invoke().stdout);
  assert.equal(existsSync(join(normal.folder,'play.webm')),false);
  const approved=invoke('--include-video');
  assert.equal(approved.status,0,approved.stderr);
  assert.deepEqual(readFileSync(join(JSON.parse(approved.stdout).folder,'play.webm')),video);
  report.results.play.artifacts[0].path='../other/play.webm';
  assert.equal(invoke('--include-video').status,2);
  assert.equal(invoke('--issue','bogus').status,2);
});
