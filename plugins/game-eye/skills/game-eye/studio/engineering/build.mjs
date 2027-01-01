import {copyFileSync,constants,cpSync,existsSync,mkdirSync,mkdtempSync,readFileSync,statSync,writeFileSync} from 'node:fs';
import {basename,join,dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createRequire,stripTypeScriptTypes} from 'node:module';
import {workspaceContext} from '../context.mjs';
import {manifest} from '../readiness.mjs';
import {preflight} from '../development/preflight.mjs';

function library(dir,three){
 const path=three?resolve(three):resolve(dirname(createRequire(import.meta.url).resolve('three')),'..');
 const lib=workspaceContext(path);
 const pkg=JSON.parse(readFileSync(lib.resolveFile('package.json'),'utf8'));
 if(pkg.name!=='three')throw Error('Choose a trusted Three.js package root');
 mkdirSync(join(dir,'vendor'));
 for(const name of ['build/three.module.js','build/three.core.js','LICENSE']){
  copyFileSync(lib.resolveFile(name),join(dir,'vendor',basename(name)),constants.COPYFILE_EXCL);
 }
 return pkg.version;
}
function js(file,text){
 const source=(file.endsWith('.ts')?stripTypeScriptTypes(text,{mode:'strip'}):text)
   .replace(/((?:from\s*|import\s*(?:\(\s*)?)['"]\.{1,2}\/[^'"\r\n]+)\.ts(['"])/g,'$1.js$2');
 const result=spawnSync(process.execPath,['--input-type=module','--check'],{input:source,windowsHide:true,timeout:10000});
 if(result.status!==0)throw Error('JavaScript syntax check failed for '+file);
 return source;
}
export function build(ctx,{three,flat=false}={}){
 const source=manifest(ctx,'src');
 if(source.entries.length>250||source.bytes>64e6)throw Error('Use a small browser starter source directory');
 const src=workspaceContext(ctx.directory('src'));
 src.resolveFile('index.html');
 const dir=mkdtempSync(join(ctx.root,'web-'));
 const folder=basename(dir);
 const version=flat?null:library(dir,three);
 for(const [file] of source.entries){
   if(/(^|\/)(?:server|private)(?:\/|$)|(?:^|\/)CheckpointVerifier\.\w+$|\.d\.ts$/i.test(file))continue;
   if(!/\.(?:m?js|ts|html|css|json|svg|png|wav|webp|glb|woff2?)$/i.test(file))continue;
   const from=src.resolveFile(file);
   if(statSync(from).nlink!==1)throw Error('Linked source files are not supported');
   const target=join(dir,file.replace(/\.ts$/,'.js'));
   mkdirSync(dirname(target),{recursive:true});
   if(/\.(?:m?js|ts)$/.test(file))writeFileSync(target,js(file,readFileSync(from,'utf8')),{flag:'wx'});
   else if(flat&&file==='index.html')writeFileSync(target,readFileSync(from,'utf8').replace('data-views="both"','data-views="2d"'),{flag:'wx'});
   else copyFileSync(from,target,constants.COPYFILE_EXCL);
 }
 if(!existsSync(join(dir,'index.html'))||manifest(ctx,'src').build!==source.build)throw Error('Source changed during build');
 preflight(join(dir,'index.html'));
 const {build,bytes}=manifest(ctx,folder);
 const result={source:source.build,build,folder,bytes,three:version,entry:folder+'/index.html'};
 writeFileSync(join(ctx.directory('.eye/builds',true),folder+'.json'),JSON.stringify(result,null,2),{flag:'wx'});
 return result;
}
export function create(parent,options){
 const root=mkdtempSync(join(parent.root,'game-eye-'));
 const ctx=workspaceContext(root);
 cpSync(fileURLToPath(new URL('./starter/src/',import.meta.url)),join(root,'src'),{recursive:true,errorOnExist:true,force:false});
 const result=build(ctx,options);
 const plan={name:'Signal Keep · Engineering review',modules:{engineering:{source:'src',folder:result.folder}},
   development:{entry:result.entry},gate:{required:['engineering'],blockUnverified:true}};
 writeFileSync(join(root,'game-eye.json'),JSON.stringify(plan,null,2)+'\n',{flag:'wx'});
 return {root,...result};
}
