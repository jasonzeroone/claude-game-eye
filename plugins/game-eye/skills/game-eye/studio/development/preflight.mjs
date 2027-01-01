import {readdirSync,readFileSync,lstatSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {privateFile} from '../context.mjs';

const risks=[
 ['production mode',/\b(?:environment|network|chain|stage|mode|env)["']?\s*[:=]\s*["']?(?:prod(?:uction)?|mainnet|live)\b/i],
 ['account or wallet',/\b(?:wallet|ethereum|anchor|walletconnect)\s*\.\s*(?:connect|login|signTransaction|request)\s*\(|\b(?:walletAddress|productionAccount|liveAccount|playerAccount)["']?\s*[:=]\s*["'][^"']+/i],
 ['credential',/\b(?:api[_-]?key|private[_-]?key|seed[_-]?phrase|mnemonic|secret|password|authorization|access[_-]?token)["']?\s*[:=]\s*["'][^"']{5,}|\bBearer\s+[a-zA-Z0-9._+-]{12,}|-----BEGIN [\w ]*PRIVATE KEY-----/i],
 ['production endpoint',/\b(?:https?|wss):\/\/(?:[\w-]+\.)*(?:mainnet|production|prod|live)\./i]
];
export function preflight(entry,{release=false}={}){
 let files=0,bytes=0;
 const block=reason=>{throw Error('Unsafe test environment · '+reason+'. Use a separate offline build with synthetic data.')};
 function visit(dir,depth){
  if(depth>40)block('deep directory');
  for(const item of readdirSync(dir,{withFileTypes:true})){
   if(++files>30000)block('too many files');
   if(privateFile.test(item.name)&&item.name!=='.git')block('private files');
   if(item.name.startsWith('.')||item.name==='node_modules')continue;
   const path=join(dir,item.name);
   if(item.isSymbolicLink())block('linked file');
   if(item.isDirectory()){visit(path,depth+1);continue}
   if(!item.isFile())block('irregular file');
   if(!/\.(?:[cm]?js|html?|xml|ini|json|cfg|config|toml|ya?ml|ts|cs|txt|properties|env|cpp|h|gd)$/i.test(path))continue;
   const info=lstatSync(path);
   if(info.nlink!==1||(bytes+=info.size)>128*1024*1024||info.size>32*1024*1024)block('incomplete scan');
   const text=readFileSync(path,'utf8');
   for(const [name,pattern] of risks){
    if(release&&name!=='credential')continue;
    if(pattern.test(text))block(name);
   }
  }
 }
 visit(dirname(entry),0);
 return {files,bytes};
}
