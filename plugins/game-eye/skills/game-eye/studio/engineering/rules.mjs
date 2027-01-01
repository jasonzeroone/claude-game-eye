import {readFileSync} from 'node:fs';
import {digest} from '../context.mjs';

const text=readFileSync(new URL('./rules.md',import.meta.url),'utf8').replaceAll('\r\n','\n').trim();
export const edition=digest(text);
export const rules=text.split(/^### /m).slice(1).map((part,index)=>{
 const [heading,...lines]=part.split('\n');
 const [id,...title]=heading.split('. ');
 const criteria=lines.filter(line=>/^(?:-|\d+\.) /.test(line))
   .map(line=>line.replace(/^(?:-|\d+\.) /,'').replaceAll('**','').replaceAll('`',''));
 if(Number(id)!==index+1||!criteria.length)throw Error('Invalid engineering rule '+heading);
 return {id:Number(id),title:title.join('. '),criteria};
});
if(rules.length!==30)throw Error('Incomplete engineering standards');
export const checks=rules.flatMap(({id,criteria})=>criteria.map((criterion,i)=>({id:id+'.'+(i+1),rule:id,criterion})));
