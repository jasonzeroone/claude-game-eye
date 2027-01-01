#!/usr/bin/env node
import {parseArgs} from 'node:util';
import {workspaceContext,redact,readJSON} from '../context.mjs';
import {build,create} from './build.mjs';

const help=`Game Eye engineering · Node 24+
node studio/engineering/run.mjs create --root PARENT [--three PACKAGE | --2d-only]
node studio/engineering/run.mjs build --root STARTER [--three PACKAGE | --2d-only]
node studio/engineering/run.mjs prepare --root PROJECT [--source src --folder BUILD]
node studio/engineering/run.mjs play --root PROJECT --allow-play [--folder BUILD]
node studio/engineering/run.mjs smoke --root PROJECT --allow-play [--folder BUILD --2d-only]
node studio/engineering/run.mjs verify --root PROJECT --review FILE --smoke FILE
Use only trusted, separate test projects. No private data, network or wallet sessions.`;
async function main(){
 const flag={type:'boolean'},str={type:'string'};
 const {values:v,positionals:args}=parseArgs({allowPositionals:true,options:{
   root:str,three:str,source:str,folder:str,review:str,smoke:str,help:flag,'2d-only':flag,'allow-play':flag
 }});
 if(v.help){console.log(help);return}
 if(!v.root||args.length!==1)throw Error(help);
 const ctx=workspaceContext(v.root),op=args[0],flat=!!v['2d-only'];
 if(op==='create'||op==='build')return (op==='create'?create:build)(ctx,{three:v.three,flat});
 if(!['prepare','play','smoke','verify'].includes(op))throw Error(help);
 if(['play','smoke'].includes(op)&&!v['allow-play'])throw Error('Use --allow-play only for a trusted offline test package');
 const folder=v.folder??readJSON(ctx.resolveFile('game-eye.json')).modules.engineering.folder;
 const {run}=await import('./workflow.mjs');
 const result=await run(ctx,{op,folder,flat,source:v.source??'src',review:v.review,smoke:v.smoke,allowPlay:!!v['allow-play']});
 if(result?.pass===false)process.exitCode=2;
 return result;
}
try{const result=await main();if(result)console.log(JSON.stringify(redact(result),null,2))}
catch(error){console.error(redact(String(error.message)));process.exitCode=1}
