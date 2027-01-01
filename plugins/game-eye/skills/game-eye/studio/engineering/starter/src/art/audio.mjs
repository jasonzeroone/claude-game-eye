export const MAX_HEARING_DISTANCE=12;
const presets={
  warning:{type:'triangle',start:415,end:175,length:.21},
  jump:{type:'triangle',start:200,end:680,length:.15},
  pickup:{type:'sine',start:690,end:1730,length:.18},
  click:{type:'sine',start:780,end:345,length:.045},
  hit:{type:'noise',start:1800,end:135,length:.13},
  explosion:{type:'noise',start:920,end:58,length:.52}
};

// Pan is listener-relative on the horizontal world axis. Fade smoothly to silence.
function position(source,listener){
  if(!source||!listener)return {gain:1,pan:0};
  const x=source.x-listener.x,y=source.y-listener.y;
  const d=Math.hypot(x,y)/MAX_HEARING_DISTANCE;
  if(!Number.isFinite(d)||d>=1)return {gain:0,pan:0};
  return {gain:(1-d)*(1-d)*(1+2*d),pan:Math.min(1,Math.max(-1,2*x/MAX_HEARING_DISTANCE))};
}

export function createAudio({context,seed=1,voicesPerEffect=3}={}){
  if(!Number.isInteger(voicesPerEffect)||voicesPerEffect<1||voicesPerEffect>8)throw Error('Use 1–8 voices per effect');
  const owned=!context,active=new Set();
  let master,noise,muted=false,closed=false;
  // An audio-only PRNG keeps effect density independent of gameplay decisions.
  function random(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296}
  async function unlock(){
    if(closed)return false;
    if(!context&&!globalThis.AudioContext)return false;
    context??=new AudioContext();
    if(!master){
      master=context.createGain();
      master.gain.value=muted?0:1;
      master.connect(context.destination);
      noise=context.createBuffer(1,context.sampleRate,context.sampleRate);
      const samples=noise.getChannelData(0);
      for(let i=0;i<samples.length;i++)samples[i]=random()*2-1;
    }
    if(context.state==='suspended'&&typeof context.startRendering!=='function')await context.resume();
    return true;
  }
  function mute(value=true){
    muted=!!value;
    if(master&&!closed)master.gain.setValueAtTime(muted?0:1,context.currentTime);
  }
  function play(kind,source,listener){
    if(muted||!master||closed||!Object.hasOwn(presets,kind)||active.size>=12)return null;
    let count=0;
    for(const voice of active)if(voice.kind===kind)count++;
    if(count>=voicesPerEffect)return null;
    const {pan,gain}=position(source,listener);
    if(gain===0)return null;
    const pitch=1+(random()<.5?-1:1)*(.05+.05*random());
    const {type,start,end,length}=presets[kind];
    const now=context.currentTime,finish=now+length;
    const volume=context.createGain(),balance=context.createStereoPanner();
    volume.gain.setValueAtTime(0,now);
    volume.gain.linearRampToValueAtTime(gain*.075,now+.004);
    volume.gain.exponentialRampToValueAtTime(.00001,finish);
    balance.pan.value=pan;
    volume.connect(balance).connect(master);
    let node,filter;
    if(type==='noise'){
      node=context.createBufferSource();
      node.buffer=noise;
      filter=context.createBiquadFilter();
      filter.type='lowpass';
      node.connect(filter).connect(volume);
    }else{
      node=context.createOscillator();node.type=type;
      node.connect(volume);
    }
    const frequency=(filter??node).frequency;
    frequency.setValueAtTime(start*pitch,now);
    frequency.exponentialRampToValueAtTime(end*pitch,finish);
    const voice={kind,node,release(){
      node.onended=null;
      node.disconnect();filter?.disconnect();volume.disconnect();balance.disconnect();
      active.delete(voice);
    }};
    active.add(voice);
    node.onended=voice.release;
    node.start(now);node.stop(finish+.002);
    return {kind,pan,gain,pitch};
  }
  function dispose(){
    if(closed)return;
    closed=true;
    for(const voice of active){voice.node.stop();voice.release()}
    master?.disconnect();noise=null;
    if(owned&&context&&context.state!=='closed')return context.close();
  }
  return {unlock,mute,play,dispose};
}
