import {gear,pose} from './surfaces.mjs';

// Rigid parts share a single bone hierarchy. Slot transforms remain independent of mesh style.
export function rig(T,parts){
  const root=new T.Bone();
  function socket(parent,name,x,y,z){
    const joint=new T.Bone();
    joint.name=name;
    parent.add(joint);
    joint.position.set(x,y,z);
    return joint;
  }
  const hips=socket(root,'hips',0,.45,0);
  const chest=socket(hips,'chest',0,.22,0);
  const head=socket(chest,'socket_head',0,.5,0);
  const hand=socket(chest,'socket_hand_R',.36,-.05,.1);
  const back=socket(chest,'socket_back',0,.05,-.2);
  const legs=[-1,1].map(d=>socket(hips,'leg'+d,d*.14,0,0));
  const skeleton=new T.Skeleton([root,hips,chest,...legs,head,hand,back]);
  let kitKey,deadAt,style;
  const pieces=[];
  function assemble(kit){
    pieces.length=0;
    const {color,steel,dark,rim,gold,cloth}=style;
    function add(bone,kind,material,sx,sy,sz,x=0,y=0,z=0,rz=0,rx=0){
      const local=new T.Object3D();
      local.position.set(x,y,z);
      local.rotation.set(rx,0,rz);
      local.scale.set(sx,sy,sz);
      local.updateMatrix();
      pieces.push({bone,kind,material,matrix:local.matrix});
    }
    for(const leg of legs){
      add(leg,'box',dark,.19,.3,.2,0,-.17);
      add(leg,'box',rim,.22,.18,.32,0,-.355,.055);
      add(leg,'box',gold,.225,.033,.29,0,-.295,.04);
    }
    add(chest,'round',dark,.52,.55,.41);
    add(chest,'box',steel,.49,.32,.39,0,.04);
    add(chest,'box',gold,.48,.085,.42,0,-.16);
    add(chest,'gem',color,.095,.12,.055,0,.03,.21);
    add(chest,'cylinder',cloth,.36,.115,.3,0,.245);
    for(const d of [-1,1]){
      add(chest,'round',dark,.24,.39,.29,d*.31,-.02,.035);
      add(chest,'round',steel,.27,.235,.32,d*.31,.126,.04);
      add(chest,'round',rim,.17,.11,.23,d*.32,.205,.04);
    }
    if(kit.back==='pack'){
      add(back,'box',rim,.45,.48,.27,0,-.04,-.12);
      add(back,'box',gold,.48,.055,.285,0,-.02,-.12);
    }else{
      add(back,'box',cloth,.53,.66,.09,0,-.21,-.12,0,.18);
      add(back,'box',gold,.54,.042,.1,0,-.5,-.172,0,.18);
    }
    const helm=kit.head==='helm';
    add(head,'round',helm?steel:cloth,.75,.69,.7);
    add(head,'round',dark,.626,.43,.38,0,-.01,.206);
    add(head,'box',gold,.49,.04,.09,0,.132,.338);
    for(const d of [-1,1])add(head,'gem',color,.055,.112,.04,d*.12,-.006,.39);
    if(helm){
      add(head,'box',gold,.073,.31,.12,0,.15,.3);
      add(head,'gem',cloth,.09,.16,.244,0,.33,-.01);
    }else add(head,'gem',cloth,.16,.165,.19,0,.24,-.22);
    add(hand,'round',dark,.24,.22,.21);
    const pole=kit.weapon==='spear';
    add(hand,'cylinder',gold,.036,pole?1.28:.88,.036,0,.15);
    if(kit.weapon==='staff')add(hand,'gem',color,.14,.18,.14,0,.655);
    else if(pole)add(hand,'gem',rim,.115,.25,.08,0,.88);
    else{
      add(hand,'box',gold,.38,.06,.12,0,.15);
      add(hand,'box',rim,.135,.6,.075,0,.47);
      add(hand,'gem',rim,.08,.14,.05,0,.78);
    }
  }
  const transform=new T.Matrix4();
  function animate(a,time,visual,enemy){
    const kit=gear(visual,enemy);
    const key=[kit.tint,kit.weapon,kit.back,kit.head,enemy].join('/');
    if(key!==kitKey){
      style=parts.costume(kit.tint,enemy);
      kitKey=key;assemble(kit);
    }
    if(a.state==='defeated'){
      deadAt??=time;
      if(time-deadAt>.45)return;
    }else deadAt=undefined;
    const p=pose(a,time);
    root.position.set(a.x,p.rise,a.y);
    root.rotation.y=Math.atan2(a.fx,a.fy);
    root.scale.set(1/p.scale,p.scale,1/p.scale);
    hips.position.y=.45+p.bob;
    legs[0].rotation.x=p.stride*.6;
    legs[1].rotation.x=-p.stride*.6;
    chest.rotation.z=-p.lean*.62;
    chest.rotation.x=Math.abs(p.stride)*.09;
    head.rotation.y=p.stride*.085;
    hand.rotation.x=a.state==='active'?1.52:a.state==='windup'?-.83:.32-p.stride*.26;
    hand.rotation.z=-.23;
    back.rotation.x=Math.abs(p.stride)*.42;
    root.updateMatrixWorld(true);
    for(const piece of pieces){
      transform.multiplyMatrices(piece.bone.matrixWorld,piece.matrix);
      const material=deadAt!=null?parts.dissolve(time-deadAt):p.flash?parts.flash:piece.material;
      parts.push(piece.kind,material,transform);
    }
  }
  return {animate,dispose:()=>skeleton.dispose()};
}
