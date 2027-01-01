import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {redact} from '../context.mjs';

const style=
'body{margin:auto;max-width:1060px;background:#101622;color:#e7eefb;font:16px/1.5 system-ui;padding:22px 5vw 60px}'+
'p,summary,label,th,small{color:#a9bdd7}b,output{color:#74e3c2}header{display:flex;justify-content:space-between;flex-wrap:wrap;font-size:14px;letter-spacing:2px}'+
'h1{margin:24px 0;font-size:clamp(30px,5vw,52px);letter-spacing:-.035em}h2{font-size:22px;margin:28px 0 8px}'+
'button,select{cursor:pointer;background:#202e46;color:#fff;border:1px solid #354867;padding:.55em 1em;border-radius:8px;font:inherit}'+
'button[aria-pressed=true],button:hover{background:#74e3c2;color:#102022}nav,label{display:flex;gap:8px;align-items:center;flex-wrap:wrap}'+
'input{accent-color:#74e3c2;max-width:42vw}label{margin:10px 0}label>span{min-width:110px}'+
'table{width:100%;border-collapse:collapse;background:#162132;font-variant-numeric:tabular-nums}div{overflow:auto;border-radius:12px}'+
'th,td{text-align:left;white-space:nowrap;border-bottom:1px solid #263855;padding:10px 14px}th{font-size:14px}tr:hover td{background:#203148}'+
'canvas{display:block;width:100%;background:#162132;border-radius:12px;margin:16px auto}details{margin-top:38px;border-top:1px solid #354867;padding-top:16px}summary{cursor:pointer}';

function launch(data,render,extra){
  function add(parent,tag,text,id){
    const child=document.createElement(tag);
    if(text!=null)child.textContent=text;
    if(id)child.id=id;
    parent.append(child);
    return child;
  }
  function table(parent,title,keys,rows,id){
    if(!rows.length)return;
    add(parent,'h2',title);
    const grid=add(add(parent,'div'),'table',null,id);
    const head=grid.createTHead().insertRow();
    for(const key of keys)add(head,'th',key);
    const body=grid.createTBody();
    for(const cells of rows){
      const row=body.insertRow();
      for(const cell of cells)row.insertCell().textContent=cell??'—';
    }
  }
  function select(parent,label,id,values){
    const group=add(parent,'label');
    add(group,'span',label);
    const input=add(group,'select',null,id);
    for(const value of values)add(input,'option',value);
    return input;
  }
  const main=document.querySelector('main');
  render(data,{main,add,table,select},extra);
  const notes=add(document.body,'details');
  add(notes,'summary','Scope and limitations');
  for(const line of data.limitations)add(notes,'p',line);
}

// Only fixed titles, filenames and functions enter here. Treat all data as JSON,
// even for local file previews. Normalize CRLF before computing CSP hashes.
export function offline(ctx,path,label,title,data,render,extra=null){
  const json=JSON.stringify(redact(data)).replaceAll('<','\\u003c');
  const script=('('+launch+')('+json+','+render+','+extra+')').replace(/\r\n?/g,'\n');
  const hash=s=>createHash('sha256').update(s).digest('base64');
  const policy="default-src 'none';base-uri 'none';form-action 'none';script-src 'sha256-"+hash(script)+"';style-src 'sha256-"+hash(style)+"'";
  const html='<!doctype html><html lang="en"><meta charset=utf-8><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<meta http-equiv="Content-Security-Policy" content="'+policy+'"><title>'+title+' · Game Eye</title><style>'+style+'</style>'+
    '<body><header><b>GAME EYE</b><small>LOCAL REVIEW</small></header><h1>'+title+'</h1><main></main><script>'+script+'</script></body></html>';
  writeFileSync(join(ctx.out,path),html,{flag:'wx'});
  return {path,label};
}
