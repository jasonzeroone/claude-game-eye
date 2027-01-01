import {series,issue,textFile} from './evidence.mjs';
import {redact} from './context.mjs';

function walk(a,b,key,changes,epsilon,depth=0){
  if(Object.is(a,b)||changes.length>=30)return;
  if(typeof a==='number'&&typeof b==='number'&&Math.abs(a-b)<=epsilon)return;
  if(depth>20)throw Error('State nesting exceeds 20');
  if(a&&b&&typeof a==='object'&&typeof b==='object'&&Array.isArray(a)===Array.isArray(b)){
    for(const k of new Set([...Object.keys(a),...Object.keys(b)])){
      walk(Object.hasOwn(a,k)?a[k]:undefined,Object.hasOwn(b,k)?b[k]:undefined,key+'.'+k,changes,epsilon,depth+1);
    }
  }else changes.push(key);
}
export function analyze({before,after,links={},epsilon=0},ctx){
  if(!Number.isFinite(epsilon)||epsilon<0)throw Error('Invalid tolerance');
  const a=series(ctx,before),b=series(ctx,after),findings=[],verified=[];
  let firstFrame=null,checked=0,changes=[];
  for(const [i,l] of a.entries()){
    const r=b[i],frame=l.frame??i;
    if(!r||frame!==(r.frame??i)||!Number.isSafeInteger(frame)||i>0&&frame<=(a[i-1].frame??i-1)){
      findings.push(issue('unverified.alignment','Different frame coverage','Align frame sequences at index '+i));break;
    }
    const fields=['state','entities','area','action','terminal','player','afterPlayer','input'];
    if(!fields.some(k=>l[k]!=null&&r[k]!=null)){
      findings.push(issue('unverified.state','Missing game state','No comparable observation at frame '+frame));break;
    }
    checked++;
    for(const k of fields)walk(redact(l[k]),redact(r[k]),k,changes,epsilon);
    if(changes.length){
      firstFrame=frame;
      const link=changes.map(path=>links[path]).find(Boolean);
      if(link&&(!Number.isInteger(link.line)||link.line<1||!textFile(ctx,link.file).split(/\r?\n/)[link.line-1]))throw Error('Invalid source mapping');
      findings.push({...issue('first','First state divergence','Frame '+frame+' · '+changes.join(', '),'error'),
        ...(link&&{source:link.file,line:link.line}),recommendation:'Replay the previous matching checkpoint. Compare input, seed, timing and the first changed property.'});
      break;
    }
  }
  if(!findings.length&&a.length!==b.length)findings.push(issue('unverified.alignment','Extra observations','Compare the same number of frames.'));
  if(!findings.length)verified.push('first','unverified.alignment','unverified.state');
  return {summary:{checked,firstFrame,referenceFrames:a.length,candidateFrames:b.length},findings,changes,verified,
    limitations:['First recorded difference, not proof of cause. Source mapping is provided by the project. Timestamps, logs, screenshots and sensitive values are excluded.']};
}
