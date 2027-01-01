import {index,distance,id,number,requireValue} from './checks.mjs';

export function reviewEvents({seq,summary:s,note,budget:b}){
  const time=v=>number(v,0,seq.durationMs);
  const markers=index(seq.markers),actors=index(seq.objects),voices=index(seq.voices);
  const matched=new Set(),history=new Map(),changes=[];
  const scenes=[...index(seq.scenes).values()].map(x=>time(x.ms)).sort((a,b)=>a-b);
  const sorted=[...voices.values()].sort((a,b)=>a.startMs-b.startMs);
  let scene=0;
  for(const a of actors.values()){
    if(a.despawnMs!=null)time(a.despawnMs);
    if(a.spawnMs!=null)number(a.spawnMs,0,a.despawnMs??seq.durationMs);
  }
  for(const m of markers.values()){
    time(m.ms);
    if(m.clip!=null)id(m.clip);
    if(m.actor!=null)id(m.actor);
    if(m.animationMs!=null&&Math.abs(time(m.animationMs)-m.ms)>b.syncMs)
      note('animationSync',m.ms,'Animation out of sync',m.id+' animation offset '+(m.animationMs-m.ms)+' ms');
  }
  for(const v of sorted){
    const clip=id(v.clip),start=time(v.startMs),end=time(v.endMs);
    if(v.actor!=null)id(v.actor);
    requireValue(end>start,'Voice end must follow its start');
    for(const key of ['persistent','allowOverlap','detached','allowRepeat'])
      requireValue(v[key]==null||typeof v[key]==='boolean','Expected boolean voice flags');
    const who=v.id+' / '+clip;
    if(v.trigger!=null){
      const marker=markers.get(id(v.trigger));
      if(!marker||marker.clip!==clip||marker.actor&&marker.actor!==v.actor)
        note('cueWrong',start,'Unexpected sound trigger',who+' against '+v.trigger);
      else if(matched.has(marker.id))note('cueDuplicate',start,'Duplicate sound trigger',who+' for '+marker.id);
      else{
        matched.add(marker.id);
        const offset=start-(marker.animationMs??marker.ms);
        if(Math.abs(offset)>b.syncMs)note('audioSync',start,'Sound timing offset',who+' / '+offset+' ms');
      }
    }
    const actor=actors.get(v.actor);
    if(!v.detached&&actor&&(actor.despawnMs<end||actor.spawnMs>start))
      note('orphan',start,'Sound outside object lifetime',who+' / '+v.actor);
    if(v.source!=null||v.origin!=null){
      if(v.source==null||v.origin==null)note('unverified.position',start,'Spatial origin missing',who);
      else{
        const d=distance(v.source,v.origin);
        if(d>b.sourceM)note('spatial',start,'Displaced sound source',who+' / '+d.toFixed(2)+' m from target');
      }
    }
    while(scenes[scene]<=start)scene++;
    if(!v.persistent&&scenes[scene]<end)
      note('sceneLeak',scenes[scene],'Voice crosses scene boundary',who+' continues to '+end+' ms');
    const key=JSON.stringify([clip,v.actor??'']);
    const group=history.get(key)??{starts:[],first:0,until:0};
    if(!v.allowOverlap&&start<group.until)note('overlap',start,'Overlapping voices',who);
    group.until=Math.max(end,group.until);
    group.starts.push(start);
    while(group.starts[group.first]<=start-b.repeatMs)group.first++;
    if(!v.allowRepeat&&group.starts.length-group.first>b.maxRepeats)
      note('repeat',start,'Sound repetition budget exceeded',clip+' within '+b.repeatMs+' ms');
    history.set(key,group);
    changes.push([start,1],[end,-1]);
  }
  for(const m of markers.values())if(m.clip&&!matched.has(m.id))
    note('cueMissing',m.ms,'Expected sound missing from capture',m.id+' / '+m.clip);
  let active=0,peak=0;
  for(const [,delta] of changes.sort((a,b)=>a[0]-b[0]||a[1]-b[1]))peak=Math.max(peak,active+=delta);
  Object.assign(s,{markers:markers.size,matched:matched.size,voices:voices.size,peakVoices:peak});
  return voices;
}
