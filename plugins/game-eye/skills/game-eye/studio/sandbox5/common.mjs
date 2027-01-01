import {bounded,count,random} from '../balance.mjs';
import {identifier} from '../play/contract.mjs';
import {rounded} from '../evidence.mjs';
export {count,random,rounded};
export const num=(v,min=0,max=1e6,label='number')=>bounded(v,min,max,label);
export const prob=v=>num(v,0,1,'probability');
export const flag=(v=false)=>{
  if(typeof v!=='boolean')throw Error('Expected a boolean');
  return v;
};
export function id(value){
  if(!identifier(value))throw Error('Expected an anonymous ID');
  return value;
}
export function list(value,max,min=1,label='entries'){
  if(!Array.isArray(value)||value.length<min||value.length>max)throw Error('Expected '+min+'–'+max+' '+label);
  return value;
}
export function unique(value,max,min=1){
  const ids=new Set();
  for(const row of list(value,max,min)){
    const key=id(row.id);
    if(ids.has(key))throw Error('Duplicate ID '+key);
    ids.add(key);
  }
  return value;
}
export function strict(obj,keys){
  if(!obj||typeof obj!=='object'||Array.isArray(obj)||Object.keys(obj).some(k=>!keys.includes(k)))
    throw Error('Unexpected plan fields. Expected '+keys.join(', '));
  return obj;
}
export function percentile(values,q=.5) {
  if(!values.length)return null;
  return values.slice().sort((a,b)=>a-b)[Math.ceil(q*values.length)-1];
}
