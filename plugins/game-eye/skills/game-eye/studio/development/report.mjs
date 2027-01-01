import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {redact} from '../context.mjs';

const hash=s=>createHash('sha256').update(s).digest('base64');
export const escape=s=>String(s).replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
export function page(ctx,name,title,body,script=''){
 if(!/^[a-z0-9-]+\.html$/.test(name))throw Error('Invalid report path');
 const css=`*{box-sizing:border-box}body{margin:auto;padding:30px 5vw;max-width:1420px;background:#10151b;color:#e9f2f8;font:16px/1.55 system-ui}header{letter-spacing:.16em;font-weight:700;color:#bffb79}h1{font-size:clamp(28px,4vw,50px);line-height:1.1}b,a{color:#bffb79}p,small{color:#b4c6d4}section{background:#182129;padding:18px 22px;border:1px solid #34434e;border-radius:10px;margin:12px 0;overflow-wrap:anywhere}input,select,button{max-width:100%;padding:12px;background:#21313e;color:white;border:1px solid #6d899e;border-radius:7px;font-size:16px}button{cursor:pointer}input[type=search]{width:100%;margin:12px 0}svg,img,video{max-width:100%}label{display:inline-block;padding:10px 16px 10px 0}em{color:#ffc675}code{white-space:pre-wrap;overflow-wrap:anywhere}summary{cursor:pointer}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr));gap:14px}`;
 const doc='<!doctype html><html lang="en"><meta charset=utf-8><meta name="viewport" content="width=device-width,initial-scale=1">'+
  `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; img-src 'self' data:; media-src 'self'; style-src 'sha256-${hash(css)}'; script-src 'sha256-${hash(script)}'">`+
  '<title>'+escape(title)+'</title><style>'+css+'</style><header>GAME EYE　 /　 STUDIO 5.9</header><h1>'+escape(title)+'</h1>'+body+'<script>'+script+'</script></html>';
 writeFileSync(join(ctx.out,name),doc,{flag:'wx'});
 return {path:name,label:title};
}
export function directory(ctx,name,title,entries){
 const data=JSON.stringify(redact(entries)).replaceAll('<','\\u003c');
 const script=`const data=${data},q=document.querySelector('input'),main=document.querySelector('main');
 function search(){main.replaceChildren();const rows=data.filter(x=>x.join(' ').toLowerCase().includes(q.value.trim().toLowerCase()));
 document.querySelector('output').textContent=rows.length+' matches · first 200 shown';
 for(const [title,detail,info] of rows.slice(0,200)){
 const card=document.createElement('section');
 for(const [tag,text] of [['b',title],['p',detail],['small',info]]){const line=document.createElement(tag);line.textContent=text;card.append(line)}
 main.append(card)}}q.oninput=search;search();`;
 return page(ctx,name,title,'<input type="search" aria-label="Search entries" placeholder="Search systems, files or tests"><output></output><main></main>',script);
}
