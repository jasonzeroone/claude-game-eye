import {offline} from './offline.mjs';
import {forecast} from './market.mjs';

function dashboard(report,{main,add,table,select},forecast){
  const percent=n=>Math.round(n*1000)/10+'%';
  const fmt=n=>n.toLocaleString('en-US',{maximumFractionDigits:2});
  const tabs=add(main,'nav');
  const view=add(main,'section');
  function combat(d){
    add(view,'p',fmt(report.summary.encounters)+' encounters · '+d.model+' · '+fmt(d.trials)+' trials per opponent · seed '+d.seed);
    const filter=select(view,'Build','build',['All builds',...d.rankings.map(r=>r.build)]);
    const panel=add(view,'div');
    function show(){
      panel.replaceChildren();
      const keep=r=>!filter.selectedIndex||filter.value===r.build;
      table(panel,'Matchups',['Build','Weapon','Opponent','Win rate','DPS','Ability','Bonus damage','Seconds'],
        d.matchups.filter(keep).map(r=>[r.build,r.weapon,r.opponent+(r.boss?' ★':''),percent(r.winRate),r.dps,r.ability,r.abilityDamage,r.meanSeconds]),'duels');
      table(panel,'Ability impact',['Build','Ability','Win rate without','Win rate with','Tests'],
        d.abilityTests.filter(keep).map(r=>[r.build,r.ability,percent(r.without),percent(r.with),r.tests]));
      table(panel,'Matched retests',['Build','Base damage','Retests','Before','After','Closer to 50%'],
        d.proposals.filter(keep).map(p=>[p.build,percent(p.damageScale),p.rematches,percent(p.original),percent(p.proposed),p.closerToParity?'Yes':'No']));
      table(panel,'Observed AI',['Actor','Frames','Responses','p95 reaction (ms)'],d.ai.map(a=>[a.actor,a.frames,a.responses,a.p95ReactionMs]));
    }
    filter.onchange=show;
    show();
  }
  function campaign(d){
    add(view,'p',report.summary.reachable+' reachable nodes · '+d.unreachable.length+' unreachable · '+d.unknown.length+' unresolved');
    table(view,'Ending routes',['Profile','Ending','Minutes','Path'],d.profiles.flatMap(p=>p.endings.map(e=>[p.id,e.id,e.minutes,e.route.join(' → ')])));
    table(view,'Connections',['From','Rule','To'],d.edges.map(e=>[e.from,e.kind,e.to]));
    table(view,'Replay checks',['Profile','Ending','Matched steps','Steps'],d.observations.map(r=>[r.profile,r.ending,r.matched,r.steps]));
  }
  function population(d){
    add(view,'p',fmt(report.summary.virtualPlayers)+' simulated players per design. Friction counts stops and stages requiring five or more attempts.');
    table(view,'Comparison',['Design','Finished','Change vs first','Skipped tutorial'],d.designs.map(m=>[m.id,m.completed,m.deltaCompleted,m.skippedTutorial]));
    for(const m of d.designs){
      table(view,m.id+' · cohorts',['Profile','Style','Players','Finished','Median minutes','Detours','Friction'],
        m.profiles.map(p=>[p.id,p.style,p.players,p.completed,p.medianMinutes,p.unexpected,percent(p.risk)]));
      table(view,m.id+' · stages',['Stage','Attempts','Stopped','Repeated','Ratings','Median rating'],
        m.stages.map(s=>[s.id,s.attempts,s.stuck,s.repeating,s.ratings,s.medianRating]));
    }
  }
  function market(d){
    add(view,'p','Adjust the model locally. The saved inspection stays unchanged.');
    const item=select(view,'Item','item',d.model.items.map(g=>g.id));
    const sliders={};
    for(const key of ['income','demand','production','fee']){
      const row=add(view,'label');
      add(row,'span',key[0].toUpperCase()+key.slice(1));
      const slider=add(row,'input',null,key),output=add(row,'output');
      slider.type='range';slider.min=0;slider.max=200;slider.step=5;
      sliders[key]={slider,output};
      slider.oninput=refresh;
    }
    const reset=add(view,'button','Reset');
    const panel=add(view,'div');
    function refresh(){
      const options={};
      for(const [k,{slider,output}] of Object.entries(sliders)){
        output.textContent=slider.value+'%';options[k]=Number(slider.value)/100;
      }
      const run=forecast(d.model,options);
      panel.replaceChildren();
      const product=d.model.items[item.selectedIndex],key=product.id;
      const series=data=>data.history.filter(s=>s.day>=product.day).map(s=>[s.day,s.goods[key].price]);
      const original=series(d),adjusted=series(run);
      const high=Math.max(...[...original,...adjusted].map(pair=>pair[1]));
      add(panel,'h2',key+' · '+fmt(adjusted.at(-1)[1])+' '+product.currency+' on day '+d.model.days,'quote');
      add(panel,'p','Gray = original · mint = adjusted · days '+product.day+' to '+d.model.days+' · chart maximum '+fmt(high));
      const canvas=add(panel,'canvas');
      canvas.width=960;canvas.height=180;
      const c=canvas.getContext('2d');
      for(const [points,color] of [[original,'#a9bdd7'],[adjusted,'#74e3c2']]){
        c.beginPath();c.strokeStyle=color;c.lineWidth=3;
        for(const [x,y] of points)c.lineTo(15+(x-product.day)/Math.max(1,d.model.days-product.day)*930,165-y/high*150);
        c.stroke();
      }
      table(panel,'Totals',['Scenario','Produced','Traded','Consumed','Unmet demand','Final price'],[d,run].map((m,i)=>{
        const g=m.history.at(-1).goods[key];
        return [i?'Adjusted':'Original',...[g.produced,g.traded,g.consumed,g.shortfall,g.price].map(fmt)];
      }));
      table(panel,'Adjusted progression',['Group','Players','Purchase','Reached','Median day'],
        Object.entries(run.groups).flatMap(([id,g])=>Object.entries(g.milestones).map(([name,v])=>[id,g.players,name,v.reached,v.medianDay])));
    }
    item.onchange=refresh;
    reset.onclick=()=>{for(const {slider} of Object.values(sliders))slider.value=100;refresh()};
    reset.click();
  }
  function rts(d){
    table(view,'Army movements',['Army','Unit','Formation','Arrived','Deployed','Waits','Arrival tick'],
      d.armies.map(a=>[a.id,a.unit,a.formation,a.arrived,a.deployed,a.waits,a.arrival]));
    if(d.tournament)table(view,'Mirrored battles',['Strategy','Policy','Unit','Wins','Draws','Losses'],
      d.tournament.ranking.map(s=>[s.id,s.policy,s.unit,s.wins,s.draws,s.losses]));
    table(view,'Commands',['Tick','City','Action','Expected','Actual','Reason'],
      d.orders.map(o=>[o.tick,o.city,o.action,o.expected?'Accept':'Reject',o.accepted?'Accept':'Reject',o.reason]));
  }
  for(const [name,key,draw] of [['Combat','combat',combat],['Campaign','campaign',campaign],['Players','population',population],['Economy','market',market],['Strategy','rts',rts]]){
    if(!report[key])continue;
    const button=add(tabs,'button',name);
    button.onclick=()=>{
      for(const control of tabs.children)control.setAttribute('aria-pressed',String(control===button));
      view.replaceChildren();
      draw(report[key]);
    };
  }
  tabs.firstChild.click();
}

export function review(ctx,data){
  return offline(ctx,'strategies.html','Explore gameplay experiments','Gameplay experiments',data,dashboard,data.market?forecast:null);
}
