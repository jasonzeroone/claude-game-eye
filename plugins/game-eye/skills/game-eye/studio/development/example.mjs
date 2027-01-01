#!/usr/bin/env node
import {parseArgs} from 'node:util';
import {mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {join,basename} from 'node:path';
import {workspaceContext} from '../context.mjs';
import {harborScene} from '../app/demo.mjs';
import {saveRoute} from './scenarios.mjs';

const {values:{root}}=parseArgs({options:{root:{type:'string'}}});
if(!root)throw Error('Choose a training workspace with --root FOLDER');
const ctx=workspaceContext(mkdtempSync(join(workspaceContext(root).root,'harbor-')));
const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const save=(name,body)=>writeFileSync(join(ctx.root,name),typeof body==='string'?body:JSON.stringify(body,null,2)+'\n',{flag:'wx'});
const action=(id,mechanic,path,value)=>({kind:'action',id,mechanic,expect:[{path,value}]});
const route={name:'defend',seed:7,steps:[
 action('learn','tutorial','tutorial.done',true),action('equip','gear','equipment.shield',true),
 {kind:'action',id:'block',mechanic:'defense',expect:[{path:'quest.defended',value:true},{path:'hp',value:10}]}
]};
const systems=[
 {id:'tutorial',files:['index.html'],provides:['signal'],tests:['defend']},
 {id:'gear',files:['index.html'],needs:['tutorial'],provides:['shield'],tests:['defend']},
 {id:'defense',files:['index.html'],needs:['gear'],rules:[{path:'hp',min:0,max:10}],tests:['defend']}
];
const web=read('../play/demo/index.html');
ctx.directory('web',true);
ctx.directory('exercise',true);
save('web/index.html',web);
save('exercise/index.html',web.replace('state.quest.defended=true;', 'state.quest.defended=true;state.hp = 3;'));
const knowledge={folder:'web',changed:['index.html'],systems};
const modules={analysis:harborScene({materialMissing:false}),knowledge,
 compatibility:{fixtures:[{synthetic:true,version:1,data:{unlocks:['dock'],gear:{shield:true},level:4}}],
 protected:['unlocks','gear','level'],releases:[{version:1},{version:2,rename:{gear:'inventory'}},{version:3,defaults:{completed:[]}}]},
 ...JSON.parse(read('../generation5/example/game-eye.json')).modules,
 ...JSON.parse(read('../sandbox5/example/game-eye.json')).modules};
save('game-eye.json',{name:'Harbor Watch · Studio 5.5',modules,development:{entry:'web/index.html'}});
save('defend.json',route);
const mechanics=systems.map(s=>s.id);
save('replay.json',{entry:'web/index.html',knowledge,routes:['defend.json'],mechanics,variation:{seeds:[7,9],delays:[0,70]}});
save('record.json',{entry:'web/index.html',name:'harbor',seed:7,watch:['tutorial.done','area','hp']});
save('repair.json',{folder:'exercise',entry:'index.html',routes:['defend.json'],mechanics,
 targets:[{id:'block',path:'hp',file:'index.html',symbol:'hp'}]});
console.log(JSON.stringify({name:basename(ctx.root),folder:ctx.root,scenario:saveRoute(ctx,route)}));
