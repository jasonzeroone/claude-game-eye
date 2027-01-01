export function requireValue(condition,message){
  if(!condition)throw Error(message);
}
export function id(value){
  requireValue(typeof value==='string'&&value.trim().length&&value.length<=160,'Expected a short media identifier');
  return value;
}
export function number(value,min=-1e8,max=1e8){
  requireValue(Number.isFinite(value)&&value>=min&&value<=max,'Invalid media measurement or timestamp');
  return value;
}
export function vector(value,n=3){
  requireValue(Array.isArray(value)&&value.length===n,'Expected '+n+' spatial coordinates');
  return value.map(v=>number(v));
}
export function distance(a,b){
  const [x,y,z]=vector(a),[u,v,w]=vector(b);
  return Math.hypot(x-u,y-v,z-w);
}
export function list(value=[],limit=50000){
  requireValue(Array.isArray(value)&&value.length<=limit,'Invalid or oversized media track');
  return value;
}
export function index(items){
  const map=new Map();
  for(const item of list(items)){
    requireValue(!map.has(id(item.id)),'Duplicate media identifier');
    map.set(item.id,item);
  }
  return map;
}
export function entries(object={}){
  requireValue(object&&typeof object==='object'&&!Array.isArray(object),'Expected a named measurement object');
  return Object.entries(object);
}
