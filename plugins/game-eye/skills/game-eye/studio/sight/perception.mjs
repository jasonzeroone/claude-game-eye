import {learnAppearance,recognize} from './appearance.mjs';
import {digest} from '../context.mjs';
import {validLabel} from './knowledge.mjs';

const vector3=v=>Array.isArray(v)&&v.length===3&&v.every(n=>Number.isFinite(n)&&Math.abs(n)<1e9);
function annotation({label,x,y,w,h,world,worldSize,worldId,importance,role},frame){
 if(!validLabel(label))throw Error('Invalid annotated object label');
 const box={label,x,y,w,h,source:'annotation'};
 if(world!==undefined||worldSize!==undefined){
   if(!vector3(world)||worldSize!==undefined&&(!vector3(worldSize)||worldSize.some(n=>n<=0)))
     throw Error('Use a finite world position and positive bounds');
   box.world=world;
   if(worldSize)box.worldSize=worldSize;
 }
 if(worldId!==undefined){
   if(!box.world||!validLabel(worldId))throw Error('Invalid worldId');
   box.worldId=worldId;
 }
 if(role!==undefined){
   if(!['terrain','enemy','treasure','npc','object'].includes(role))throw Error('Unknown retention role');
   box.role=role;
 }
 if(importance!==undefined){
   if(!Number.isFinite(importance)||importance<0||importance>1)throw Error('Use importance between 0 and 1');
   box.importance=importance;
 }
 return {box,vector:learnAppearance(frame,box)};
}
function overlaps(a,b){
 const dx=Math.min(a.x+a.w/2,b.x+b.w/2)-Math.max(a.x-a.w/2,b.x-b.w/2);
 const dy=Math.min(a.y+a.h/2,b.y+b.h/2)-Math.max(a.y-a.h/2,b.y-b.h/2);
 return dx>0&&dy>0&&dx*dy>.6*Math.min(a.w*a.h,b.w*b.h);
}

export function perception({knowledge,targets=[],objects=true}){
 const {examples=[],outcomes=[],candidates:tentative=[]}=knowledge?.recall()??{};
 const palette=targets.length>0,taught=new Set(),previous=new Map();
 return function inspect(frame,visible,sample,track){
   const {annotations=[],interactions=[]}=sample;
   if(!Array.isArray(annotations)||annotations.length>48)throw Error('Use up to 48 annotated objects');
   const learned=[],boxes=[];
   for(const mark of annotations){
     const {box,vector}=annotation(mark,frame);
     if(box.worldId&&boxes.some(b=>b.worldId===box.worldId))throw Error('Duplicate worldId');
     boxes.push(box);
     learned.push({label:box.label,vector});
   }
   if(palette){
     for(const d of visible.detections){
       if(boxes.some(b=>b.source==='annotation'&&overlaps(b,d)))continue;
       boxes.push({...d,source:'palette'});
     }
   }
   const proposals=sample.proposals??[];
   if(!Array.isArray(proposals)||proposals.length>48)throw Error('Expected up to 48 model candidates');
   function offer(d){
     if(!boxes.some(b=>overlaps(b,d)))boxes.push(d);
   }
   const candidates=!palette&&objects?recognize(frame,examples):[];
   for(const d of candidates)if(d.source==='example')offer(d);
   for(const {label,x,y,w,h,score} of proposals){
     if(!validLabel(label)||![x,y,w,h,score].every(Number.isFinite)||score<0||score>1||w<=0||h<=0||
        x-w/2<0||x+w/2>frame.width||y-h/2<0||y+h/2>frame.height)throw Error('Invalid model candidate');
     offer({label,x,y,w,h,score,source:'model',partial:x-w/2<=0||x+w/2>=frame.width||y-h/2<=0||y+h/2>=frame.height});
   }
   if(!palette&&objects&&tentative.length){
     for(const d of recognize(frame,tentative))if(d.source==='example')offer({...d,source:'tentative'});
   }
   for(const d of candidates)if(d.source==='unknown')offer(d);
   if(boxes.length)visible.detections=boxes.slice(0,64);
   const step=track(visible);
   const claims=[],hypotheses=[],current=new Map();
   let imageHash;
   for(const o of step.observed){
     if(o.source!=='model'||o.partial||o.score<.05||o.w<4||o.h<4||o.reacquired)continue;
     imageHash??=digest(sample.png);
     const vector=learnAppearance(frame,o,{optional:true});
     if(!vector)continue;
     const last=previous.get(o.id);
     if(last&&last.imageHash!==imageHash&&last.vector.slice(1,4).every((v,i)=>Math.abs(v-vector[i+1])<35))
       hypotheses.push({label:o.label,vector});
     current.set(o.id,{imageHash,vector});
   }
   previous.clear();
   for(const [key,value] of current)previous.set(key,value);
   for(const o of step.observed){
     if(o.source==='palette'&&!o.partial&&!taught.has(o.label)&&validLabel(o.label)&&o.w>=4&&o.h>=4){
       const vector=learnAppearance(frame,o,{optional:true});
       if(vector){learned.push({label:o.label,vector});taught.add(o.label)}
     }
     for(const row of outcomes)if(row.label===o.label&&!Object.hasOwn(o.tested,row.affordance)){
       (o.prior??=[]).push(row);
       claims.push(o.id+' prior '+row.affordance+' ('+row.yes+' yes, '+row.no+' no)');
     }
   }
   if(claims.length)step.lines[1]+=' · '+claims.slice(0,8).join(' · ');
   knowledge?.record({candidates:hypotheses,examples:learned,lessons:step.physics.lessons,interactions:interactions.filter(e=>validLabel(e.label))});
   for(const e of learned){examples.push(e);if(examples.length>128)examples.shift()}
   return step;
 };
}
