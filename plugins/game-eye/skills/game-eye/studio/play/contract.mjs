import { digest, redact } from '../context.mjs';

export function snapshotKey(stage) {
  return digest(JSON.stringify([stage.area,redact(stage.state),stage.actions.map(a=>a.id).sort(),!!stage.terminal]));
}

const reserved = /^(?:constructor|prototype|__proto__)$/i;
export const identifier = key => typeof key === 'string' && /^[a-z0-9][a-z0-9._-]{0,63}$/i.test(key) && !reserved.test(key);
export const integer = (n,min,max) => Number.isInteger(n) && n>=min && n<=max;

function goal(raw) {
  const {path,op='eq',value=true} = typeof raw==='string' ? {path:raw} : raw ?? {};
  if (typeof path!=='string' || path.length>128 || !path.split('.').every(identifier) ||
      !['eq','gte','lte'].includes(op) || !(Number.isFinite(value) || (op==='eq' &&
        (typeof value==='boolean' || identifier(value))))) throw Error('Invalid playtest predicate');
  return {path,op,value};
}

export function testState(state,{path,op,value}) {
  const found = path.split('.').reduce((obj,key)=>obj && Object.hasOwn(obj,key) ? obj[key] : undefined,state);
  if (found===undefined || (op!=='eq' && !Number.isFinite(found))) return null;
  if (op==='eq') return found===value;
  return Number.isFinite(found) && (op==='gte' ? found>=value : found<=value);
}

export const matches = testState;

export function ruleOf(rule) {
  if (!identifier(rule?.id)) throw Error('Invalid playtest rule ID');
  return {...goal(rule),id:rule.id,...(rule.when && {when:goal(rule.when)})};
}

export function validate(input) {
  const {entry,goals=[],expectedAreas=[],seed=1,profile='explorer',budget=100,seconds=120} = input;
  if (typeof entry!=='string' || !/\.html?$/i.test(entry) || /^(?:[\\/]|.*:)|(?:^|[\\/])\.\.(?:[\\/]|$)/.test(entry) ||
      !integer(seed,0,0xffffffff) || !integer(budget,1,100000) || !integer(seconds,1,86400) ||
      !['explorer','fighter','collector','quest','cautious'].includes(profile) ||
      !Array.isArray(goals) || goals.length>100 ||
      !Array.isArray(expectedAreas) || expectedAreas.length>1000 || !expectedAreas.every(identifier))
    throw Error('Invalid playtest options');
  const {record=false,ui=false}=input;
  if (typeof record!=='boolean' || typeof ui!=='boolean') throw Error('Invalid playtest capture options');
  const {rules=[]}=input;
  if (!Array.isArray(rules) || rules.length>64 || new Set(rules.map(rule=>rule?.id)).size!==rules.length)
    throw Error('Invalid playtest rules');
  return {entry,goals:goals.map(goal),rules:rules.map(ruleOf),expectedAreas,seed,profile,budget,seconds,record,ui};
}
