import {createChain} from './blockchain/ChainFactory.ts';
import {LoadoutHUD} from './blockchain/LoadoutHUD.ts';

const get=id=>document.getElementById(id);
const icon=(item,color)=>{
 const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');
 svg.setAttribute('viewBox','0 0 32 32');svg.setAttribute('aria-hidden','true');
 const shapes=item.id==='scout'?['M4 29 21 7 24 10 7 30Z','M29 2 26 14 18 8Z M9 15 18 21 16 23 7 17Z']:
  item.id==='guardian'?['M3 6 16 2 29 6 26 21 16 30 6 21Z','M16 6 20 14 16 25 12 14Z']:
  ['M16 1 27 15 16 31 5 15Z','M15 6 14 22 9 15Z'];
 for(const [i,d] of shapes.entries()){
   const path=document.createElementNS(ns,'path');
   path.setAttribute('d',d);path.setAttribute('fill',i?'#edf4ea':color);svg.append(path);
 }
 return svg;
};
function label(parent,tag,text,cls=''){
 const el=document.createElement(tag);
 el.textContent=text;el.className=cls;parent.append(el);
 return el;
}
export function workshop({signal,onChange,click,enter}){
 const hud=new LoadoutHUD(createChain());
 let inside=false;
 let selected='scout',equipped,working=false,allowed=false;
 const listen=(id,fn)=>get(id).addEventListener('click',fn,{signal});
 const note=(text,state='')=>{get('status').textContent=text;get('status').dataset.state=state};
 const blocked=()=>['preparing','preview','pending','unknown'].includes(hud.status);
 function refresh(){
  const container=get('items');
  container.replaceChildren();
  if(!hud.items.some(item=>item.id===selected))selected=hud.items.find(i=>!i.isLocked)?.id;
  if(equipped&&!hud.items.some(i=>i.id===equipped&&hud.preview(i).badge==='Equipped'))equipped=undefined;
  get('balance').textContent=hud.balance;
  get('gate').textContent=inside?'Return to keep':allowed?'Enter dunes':'Dunes locked';
  get('gate').disabled=working||blocked()||(!allowed&&!inside);
  for(const item of hud.items){
   const preview=hud.preview(item),button=document.createElement('button');
   button.dataset.item=item.id;button.setAttribute('aria-pressed',String(item.id===selected));
   button.disabled=working||blocked();
   button.append(icon(item,preview.visual.color));
   const name=label(button,'span',item.name);
   label(name,'small',preview.badge,item.isLocked?'locked':'');
   button.onclick=()=>{selected=item.id;click();refresh()};
   container.append(button);
  }
  const item=hud.items.find(i=>i.id===selected),p=item&&hud.preview(item);
  get('stats').replaceChildren();
  if(p)for(const [field,name,mult,unit] of [['speedMultiplier','Speed',100,'%'],['attackPower','Power',1,''],['critChance','Critical',100,'%'],['hitboxScale','Hurtbox',100,'%']]){
   const row=label(get('stats'),'div',name);
   const b=label(row,'b',Math.round(p.stats[field]*mult)+unit),change=Math.round(p.diff[field]*mult);
   if(change)label(b,'i',' '+(change>0?'+':'')+change+unit,change<0?'down':'');
  }
  const locked=working||blocked()||!p?.canEquip;
  get('equip').disabled=locked||item?.id===equipped;
  get('equip').textContent=!p?.canEquip?'Unavailable':item.id===equipped?'Equipped':'Equip '+item.name;
  get('prepare').disabled=get('sink').disabled=locked;
  get('preview').hidden=hud.status!=='preview';
  get('confirm').disabled=get('cancel').disabled=get('recover').disabled=working;
  get('recover').hidden=!['pending','unknown'].includes(hud.status);
 }
 async function run(task){
  if(working)return;
  working=true;
  try{refresh();await task()}
  catch{note(hud.status==='unknown'?'Check the receipt before retrying.':'Action unavailable. Check ownership, locks or balance.','error')}
  finally{working=false;refresh()}
 }
 listen('gate',()=>run(async()=>{
   if(inside){inside=false;enter('keep');note('Returned to the keep.');return}
   allowed=false;
   allowed=await hud.canEnter('dunes');
   if(!allowed){note('An unlocked dunes pass is required.','error');return}
   inside=true;enter('dunes');note('Dunes · Collect both shards on this new map.','success');
 }));
 listen('equip',()=>run(async()=>{
   await hud.equip(selected);equipped=selected;
   onChange(hud.loadout,equipped);
   note('Gear equipped. Movement and combat stats updated.','success');
 }));
 listen('prepare',()=>run(async()=>{
  const action=get('sink').value;
  const ids=[selected];
  if(action==='craft'){
   const ore=hud.items.find(i=>i.id!==selected&&i.id==='ore'&&hud.preview(i).canEquip);
   if(!ore){note('Select a gear item and keep one amber shard for crafting.');return}
   ids.push(ore.id);
  }
  const q=await hud.prepare(action,ids);
  get('cost').textContent=get('sink').selectedOptions[0].textContent+' · '+q.assetIds.join(' + ')+' · '+q.cost+' '+q.symbol+
    ' · '+hud.balance+' → '+(hud.balance-q.cost)+(action==='burn'?' · Removes item':action==='craft'?' · Consumes ore':'');
  get('cost').textContent+=' · Expires '+new Date(q.expiresAt).toLocaleTimeString();
  note('Mock quote. No wallet signature required.');click();
 }));
 listen('cancel',()=>{hud.cancel();note('Cancelled. Balance unchanged.');refresh()});
 function settle(recover){
  return run(async()=>{
   const opening=hud.quote?.action==='open';
   note(opening?'Opening supply pack…':'Waiting for receipt…');
   const pending=recover?hud.recover():hud.confirm();
   refresh();
   const result=await pending;
   if(opening&&result.status==='confirmed'&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
    const flash=get('items').animate([{filter:'brightness(1)'},{filter:'brightness(1.65)',transform:'scale(.97)'},{filter:'brightness(1)'}],550);
    await flash.finished.catch(()=>{});
   }
   if(result.status!=='confirmed'){note('Transaction '+result.status+'. Check the receipt before retrying.');return}
   allowed=await hud.canEnter('dunes');
   if(inside&&!allowed){inside=false;enter('keep')}
   const worn=hud.items.find(i=>hud.preview(i).badge==='Equipped');
   equipped=worn?.id;
   onChange(hud.loadout,equipped);
   note('Confirmed · '+result.id+' · '+hud.balance+' SHARD','success');
   get('items').classList.toggle('reveal',opening);
   if(opening){refresh();const list=get('items');list.scrollTop=list.scrollHeight}
   click();
  });
 }
 listen('confirm',()=>settle(false));
 listen('recover',()=>settle(true));
 let original;
 const ready=run(async()=>{
   allowed=await hud.canEnter('dunes');
   const scout=hud.items.find(i=>i.id==='scout');
   if(scout)original=hud.preview(scout).stats;
 });
 function practiceReady(){
   return !equipped||equipped==='scout'&&!!original&&Object.entries(original).every(([k,v])=>hud.loadout.stats[k]===v);
 }
 return {ready,practiceReady,observe:()=>({balance:hud.balance,status:hud.status,equipped:equipped??'none',allowed})};
}
