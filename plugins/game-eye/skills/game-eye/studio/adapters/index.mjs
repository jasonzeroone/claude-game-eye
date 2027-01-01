import {readdirSync,readFileSync,statSync} from 'node:fs';
import {join} from 'node:path';

export function detect(root) {
  const names=readdirSync(root,{withFileTypes:true});
  const engines=new Set();
  for(const entry of names){
    if(entry.isSymbolicLink())continue;
    for(const [re,name] of [[/\.uproject$/i,'Unreal'],[/^ProjectSettings$/,'Unity'],[/^project\.godot$/,'Godot'],
      [/\.yyp$/i,'GameMaker'],[/(\.rbxlx?|\.project\.json)$/i,'Roblox'],[/\.html?$/i,'Browser']])
      if(re.test(entry.name))engines.add(name);
    if(entry.name==='package.json' && entry.isFile() && statSync(join(root,entry.name)).size<1000000){
      const pkg=JSON.parse(readFileSync(join(root,entry.name),'utf8'));
      const deps={...pkg.dependencies,...pkg.devDependencies};
      for(const [key,label] of [['three','Three.js'],['phaser','Phaser'],['babylonjs','Babylon.js'],['@babylonjs/core','Babylon.js']])
        if(deps[key])engines.add(label);
    }
  }
  return [...engines].sort();
}
export function normalize({engine,objects,unitsPerMeter=1,up='y',navigation,frames,ui,characters}) {
  if(!engine||!Array.isArray(objects)||!Number.isFinite(unitsPerMeter)||unitsPerMeter<=0||!['y','z'].includes(up))
    throw Error('Expected an engine, objects, positive scale and y or z up');
  const ids=new Set();
  const vec=xyz=>{
    if(!Array.isArray(xyz)||xyz.length!==3||!xyz.every(Number.isFinite))throw Error('Expected three measured coordinates');
    return (up==='y'?xyz:[xyz[0],xyz[2],xyz[1]]).map(x=>x/unitsPerMeter);
  };
  const rows=objects.map(o=>{
    if(typeof o.id!=='string'||!o.id||ids.has(o.id))throw Error('Object identifiers must be unique');
    ids.add(o.id);
    const result={...o,center:vec(o.center),size:vec(o.size)};
    if(result.size.some(n=>n<0))throw Error('Negative extent');
    if(o.expectedSize!=null)result.expectedSize=vec(o.expectedSize);
    if(o.groundY!=null)result.groundY=o.groundY/unitsPerMeter;
    if(o.visibleDistance!=null)result.visibleDistance=o.visibleDistance/unitsPerMeter;
    return result;
  });
  return {engine,world:{objects:rows,navigation},frames,ui,characters};
}
