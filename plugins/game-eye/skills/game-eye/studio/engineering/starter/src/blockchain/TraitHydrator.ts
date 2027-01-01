import type {GameNFT} from './IChainAdapter.ts';

const limits={
  speedMultiplier:[0.8,1.25,1],attackPower:[1,25,10],
  hitboxScale:[0.9,1.1,1],critChance:[0,0.35,0.05],trailParticles:[0,12,0]
};
type Stat=keyof typeof limits;
export type Stats=Record<Stat,number>&{element:string};
function number(key:Stat,value:unknown){
  const [min,max,fallback]=limits[key];
  const n=typeof value==='string'&&/^-?\d+(?:\.\d+)?$/.test(value)?Number(value):value;
  const x=typeof n==='number'&&Number.isFinite(n)?Math.min(max,Math.max(min,n)):fallback;
  return key==='trailParticles'?Math.floor(x):x;
}
function choice(value:unknown,options:string[]){
  return typeof value==='string'&&options.includes(value)?value:options[0];
}
export function hydrate(item?:GameNFT,facingNorth=false){
  const t=item?.traits??{};
  const stats:Stats={
    speedMultiplier:number('speedMultiplier',t.speedMultiplier),
    attackPower:number('attackPower',t.attackPower),
    hitboxScale:number('hitboxScale',t.hitboxScale),
    critChance:number('critChance',t.critChance),
    trailParticles:number('trailParticles',t.trailParticles),
    element:choice(t.element,['neutral','wind','fire','ice','earth','water'])
  };
  const color=typeof t.color==='string'&&/^#[0-9a-f]{6}$/i.test(t.color)&&
    !/^#(?:ff0000|00ff00|0000ff)$/i.test(t.color)?t.color:'#dcb267';
  const layers=['Shadow','Body','Armor','Head','Weapon'];
  layers.splice(facingNorth?3:1,0,'Back/Cape');
  const sockets={socket_hand_R:choice(t.weapon,['spear','sword','staff']),
    socket_head:choice(t.head,['helm','hood']),socket_back:choice(t.back,['cape','pack'])};
  return {stats,visual:{color,layers,sockets}};
}
export function difference(stats:Stats,base:Stats){
  const diff={} as Record<Stat,number>;
  for(const stat of Object.keys(limits) as Stat[])diff[stat]=Number((stats[stat]-base[stat]).toFixed(6));
  return diff;
}
export const TraitHydrator={hydrate,difference};
