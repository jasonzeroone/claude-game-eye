import {readFileSync,statSync} from 'node:fs';
import {audioReport} from '../analysis/audio.mjs';
import {rounded} from '../evidence.mjs';
import {id,list,index,number,requireValue} from './checks.mjs';

// Use linear volume controls and time-aligned stems. Never keep decoded samples in the review.
export function reviewMix({seq,ctx,note,summary:s,budget:b},voices,quota){
  const mix=index(seq.mix),dialogue=index(seq.dialogue),clips=list(seq.clips,256);
  if(!mix.size&&!dialogue.size&&!clips.length)return;
  const muted=new Set([...mix.values()].filter(x=>x.setting===0||x.master===0).map(x=>x.output));
  const audio={measurements:{},summary:{},limitations:[],
    read(file){
      const path=ctx.resolveFile(file);
      const size=statSync(path).size;
      quota.bytes-=size;
      requireValue(size<=64*1024*1024&&quota.bytes>=0,'Limit WAV stems to 64 MiB each and 256 MiB overall');
      return readFileSync(path);
    },
    issue(type,title,detail){
      if(type.startsWith('audio.silent.')&&muted.has(type.slice('audio.silent.'.length)))return;
      note(type,0,title,detail);
    }};
  for(const clip of clips)id(clip.id);
  audioReport({clips},audio);
  const levels=index(audio.measurements.audio.clips);
  const stem=key=>{
    const m=levels.get(id(key));
    requireValue(m,'Missing WAV stem '+key);
    return m;
  };
  s.clips=[...levels.values()].map(({id,rmsDB,peak,durationMs})=>({id,rmsDB,peak,durationMs}));
  s.mix=[];s.dialogue=[];
  for(const m of mix.values()){
    const reference=stem(m.reference),output=stem(m.output);
    const gain=number(m.setting,0,1)*number(m.master??1,0,1);
    const expectedDb=gain>0?rounded(20*Math.log10(gain)):null;
    const actualDb=output.rmsDB==null||reference.rmsDB==null?null:rounded(output.rmsDB-reference.rmsDB);
    if(reference.rmsDB==null||Math.abs(reference.durationMs-output.durationMs)>1||reference.channels!==output.channels){
      note('unverified.mix',0,'Incompatible mixer references',m.id+' / use audible input and matched lengths and channel counts');
      s.mix.push({id:m.id,expectedDb,actualDb,pass:null});
      continue;
    }
    const pass=gain===0?output.peak<=.0001:actualDb!=null&&Math.abs(actualDb-expectedDb)<=b.gainErrorDb;
    if(!pass)note('mix',0,'Mixer gain mismatch',m.id+' / expected '+(gain?expectedDb+' dB':'mute')+' and measured '+(actualDb==null?'silence':actualDb+' dB'));
    s.mix.push({id:m.id,expectedDb,actualDb,pass});
  }
  for(const line of dialogue.values()){
    const v=voices.get(id(line.voice));
    requireValue(v,'Dialogue needs a recorded voice');
    const start=v.startMs,end=v.endMs;
    const flag=(key,title,detail)=>note(key,start,title,line.id+' / '+detail);
    const voice=levels.get(v.clip),background=line.background?stem(line.background):null;
    let marginDb=null;
    if(voice?.rmsDB==null||!background||Math.abs(voice.durationMs-background.durationMs)>1||Math.abs(voice.durationMs-(end-start))>b.syncMs)
      flag('unverified.speech','Dialogue margin unavailable','Match voice and background stems to the cue');
    else if(background.rmsDB!=null){
      marginDb=rounded(voice.rmsDB-background.rmsDB);
      if(marginDb<b.speechMarginDb)flag('masking','Possible dialogue masking',marginDb+' dB speech margin');
    }
    const caption=line.caption;
    if(!caption)flag('caption','Missing subtitle','Expected a timed caption');
    else{
      const from=number(caption.startMs,0,seq.durationMs),to=number(caption.endMs,from,seq.durationMs);
      requireValue(to>from,'Expected nonempty subtitle interval');
      if(id(caption.id)!==line.id||Math.max(Math.abs(from-start),Math.abs(to-end))>b.syncMs)
        flag('caption','Subtitle mismatch','Check line identity, start and end');
      if(caption.characters!=null&&1000*number(caption.characters,1)/(to-from)>b.charactersPerSecond)
        flag('reading','Subtitle reading speed above budget','Shorten the text or increase the display interval');
    }
    const samples=list(line.visemes,5000);
    if(!samples.length)flag('unverified.lip','No lip timing evidence','Record speech and mouth cues');
    let maxOffsetMs=0;
    for(const sample of samples){
      const expected=number(sample.ms,start,end),actual=number(sample.mouthMs,0,seq.durationMs);
      const delta=Math.abs(actual-expected);
      maxOffsetMs=Math.max(maxOffsetMs,delta);
      if(delta>b.lipMs)note('lip',actual,'Lip synchronization offset',line.id+' / '+delta+' ms');
      if(id(sample.expected)!==id(sample.shape))note('viseme',actual,'Unexpected mouth shape',line.id+' / '+sample.expected+' vs '+sample.shape);
    }
    s.dialogue.push({id:line.id,marginDb,visemes:samples.length,maxOffsetMs:samples.length?maxOffsetMs:null});
  }
}
