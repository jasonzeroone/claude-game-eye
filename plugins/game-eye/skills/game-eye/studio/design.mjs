import {textFile,series,artifact,issue} from './evidence.mjs';
import {testState,validate,identifier} from './play/contract.mjs';
import {digest} from './context.mjs';

function parse(text){
  const result=[],ids=new Set();
  for(const [i,line] of text.split(/\r?\n/).entries()){
    const row=line.match(/^\s*[-*]\s+(?:\[[ xX]\]\s+)?(?:\[([\w.-]+)\]\s+)?(.+)$/);
    if(!row)continue;
    const [,key,title]=row;
    const id=key??'req-'+digest(title).slice(0,10);
    if(!identifier(id)||ids.has(id)||result.length>=100)throw Error('Use up to 100 unique requirement IDs');
    ids.add(id);
    const item={id,line:i+1,title,status:'untested'};
    const m=title.trim().match(/^(Reach|Always)\s+([\w.-]+)\s*(==|>=|<=)\s*([\w.-]+)(?:\s+within\s+(\d+)s)?$/i);
    if(m){
      const [,mode,path,op,raw,seconds]=m;
      const value=raw==='true'?true:raw==='false'?false:Number.isFinite(+raw)?+raw:raw;
      const predicate={path,op:({'==':'eq','>=':'gte','<=':'lte'})[op],value};
      const always=mode.toLowerCase()==='always';
      if(always&&seconds)throw Error('Only Reach supports a time limit');
      validate({entry:'test.html',goals:[predicate]});
      Object.assign(item,{always,predicate,...(seconds&&{deadlineMs:Number(seconds)*1000})});
    }
    result.push(item);
  }
  if(!result.length)throw Error('Supply a Markdown requirement list');
  return result;
}

export function analyze({document,trace,entry,complete=false},ctx) {
  const requirements=parse(textFile(ctx,document)),findings=[],artifacts=[],verified=[];
  const frames=trace?series(ctx,trace):[];
  const goals=[],rules=[];
  for(const item of requirements){
    const {predicate,always,id,deadlineMs}=item;
    const checkID=id+'-'+digest(item.title).slice(0,8);
    if(predicate){
      if(always)rules.push({id,...predicate});
      else goals.push(predicate);
      let measured=0,missing=false;
      for(const [i,frame] of frames.entries()){
        if(deadlineMs!=null){
          if(!Number.isFinite(frame.ms)||!Number.isFinite(frames[0].ms)){missing=true;continue}
          if(frame.ms-frames[0].ms>deadlineMs)continue;
        }
        const ok=testState(frame.state,predicate);
        if(ok===null){missing=true;continue}
        measured++;
        if(always?!ok:ok){item.status=always?'failed':'passed';item.frame=i;break;}
      }
      if(item.status==='untested'&&measured){
        if(always&&measured===frames.length)item.status='passed';
        if(!always&&!missing&&(complete===true||deadlineMs!=null&&frames.at(-1).ms-frames[0].ms>=deadlineMs))item.status='failed';
      }
    }
    if(item.status==='passed')verified.push(checkID,'unverified.'+checkID);
    else findings.push({...issue((item.status==='failed'?'':'unverified.')+checkID,
      item.status==='failed'?'Requirement failed':'Requirement needs evidence',item.title,item.status==='failed'?'error':'warning'),
      source:document,line:item.line});
  }
  if(entry&&(rules.length||goals.length)){
    const play={entry,rules,goals};
    validate(play);
    artifacts.push(artifact(ctx,'play-plan.json','Generated gameplay checks',{modules:{play}}));
  }
  const summary={requirements:requirements.length};
  for(const status of ['passed','failed','untested'])summary[status]=requirements.filter(r=>r.status===status).length;
  artifacts.push(artifact(ctx,'checklist.json','Feature checklist',requirements));
  return {summary,requirements,findings,verified,artifacts,limitations:[
    'Only structured Reach and Always clauses execute. Deadlines are evaluated on the supplied chronological trace. Recheck each independent session separately.',
    'A pass covers observed samples. Missing observations and unsupported prose stay untested.']};
}
