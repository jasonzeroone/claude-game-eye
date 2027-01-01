const keys={
  ArrowUp:'up',ArrowLeft:'left',ArrowRight:'right',ArrowDown:'down',
  KeyW:'up',KeyA:'left',KeyS:'down',KeyD:'right',Space:'jump',KeyJ:'attack',
  Escape:'pause',KeyR:'reset',F1:'debug'
};
const control=e=>e.target?.closest?.('button,input,select,textarea,a,[role="button"],[contenteditable],dialog');
const axis=v=>Number.isFinite(v)?Math.max(-1,Math.min(1,v)):0;

export function createInput(targetWindow,{onPause,onReset,onDebug,onMute,attackSurface}={}){
  const held=new Map(),edges=new Set(),padDown=new Set(),remove=[];
  let touchX=0,touchY=0,blurred=false,padDenied=false;
  function listen(target,name,fn){
    target.addEventListener(name,fn);
    remove.push(()=>target.removeEventListener(name,fn));
  }
  const down=action=>{
    for(const item of held.values())if(item===action)return true;
    return false;
  };
  function clear(){
    touchX=touchY=0;
    held.clear();edges.clear();
  }
  function setAction(action,pressed,source='touch-'+action){
    if(!pressed){held.delete(source);return}
    if(blurred||held.has(source))return;
    const changed=!down(action);
    held.set(source,action);
    if(!changed)return;
    if(action==='debug')onDebug?.();
    else if(action==='reset'){
      clear();
      if(onReset)onReset();else edges.add('reset');
    }else edges.add(action);
  }
  function setMove(x,y){touchX=axis(x);touchY=axis(y)}
  listen(targetWindow,'keydown',e=>{
    const action=keys[e.code];
    if(!action||e.ctrlKey||e.altKey||e.metaKey)return;
    if(action!=='debug'&&e.target?.closest?.('input,textarea,select,[contenteditable],dialog'))return;
    if(e.code==='Space'&&control(e))return;
    e.preventDefault();
    if(!e.repeat)setAction(action,true,e.code);
  });
  listen(targetWindow,'keyup',e=>held.delete(e.code));
  listen(targetWindow,'pointerdown',e=>{
    if(attackSurface&&!e.target?.closest?.(attackSurface))return;
    if(!control(e)&&e.button===0&&e.pointerType!=='touch')setAction('attack',true,'mouse');
  });
  for(const name of ['pointerup','pointercancel'])listen(targetWindow,name,()=>held.delete('mouse'));
  function suspend(){
    if(blurred)return;
    blurred=true;
    clear();
    onPause?.(true);
    onMute?.(true);
  }
  const resumeFocus=()=>{if(!targetWindow.document.hidden)blurred=false};
  listen(targetWindow,'blur',suspend);
  listen(targetWindow,'focus',resumeFocus);
  listen(targetWindow.document,'visibilitychange',()=>targetWindow.document.hidden?suspend():resumeFocus());
  function gamepad(){
    if(blurred||padDenied)return;
    try{return Array.from(targetWindow.navigator?.getGamepads?.()??[]).find(Boolean)}
    catch(error){
      if(error.name!=='SecurityError')throw error;
      padDenied=true;
    }
  }
  function sample(){
    const pad=gamepad();
    // Clearing a frame's inputs does not physically release a polled button.
    if(!blurred)for(const [i,action] of [[0,'jump'],[2,'attack'],[9,'pause']]){
      const pressed=!!pad?.buttons?.[i]?.pressed;
      if(pressed===padDown.has(i))continue;
      if(pressed)padDown.add(i);else padDown.delete(i);
      setAction(action,pressed,'pad-'+action);
    }
    const stick=i=>Math.abs(pad?.axes?.[i])>.15?axis(pad.axes[i]):0;
    const x=Number(down('right'))-Number(down('left'))+touchX+stick(0);
    const y=Number(down('down'))-Number(down('up'))+touchY+stick(1);
    const scale=Math.max(1,Math.hypot(x,y));
    const actions={moveVector:{x:x/scale,y:y/scale},jumpPressed:edges.has('jump'),jumpHeld:down('jump'),
      attackJustPressed:edges.has('attack'),pauseTriggered:edges.has('pause'),resetTriggered:edges.has('reset')};
    edges.clear();
    return actions;
  }
  return {sample,setAction,setMove,clear,dispose(){for(const fn of remove.splice(0))fn();clear()}};
}
