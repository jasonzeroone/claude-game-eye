import {num,count,strict,flag,unique,prob} from './common.mjs';

function normalize(input){
  strict(input,['days','currencies','items','cohorts','milestones','rewards']);
  const days=count(input.days,1,3650,'forecast days');
  const currencies=unique(input.currencies,8).map(c=>{
    strict(c,['id','fee','pressure','interest','day']);
    const day=count(c.day??1,1,days,'currency day');
    const interest=num(c.interest??0,0,1,'daily yield');
    if((1+interest)**(days-day)>1000)throw Error('Reduce yield or forecast horizon to limit compounding');
    return {id:c.id,fee:prob(c.fee??0),pressure:prob(c.pressure??.04),interest,day};
  });
  function currency(key,day=days) {
    if(!currencies.some(c=>c.id===key&&c.day<=day))throw Error('Unknown or inactive currency');
    return key;
  }
  const items=unique(input.items,25).map(g=>{
    strict(g,['id','currency','price','day']);
    const day=count(g.day??1,1,days,'item day');
    return {id:g.id,day,currency:currency(g.currency,day),price:num(g.price,.01,1e5)};
  });
  function table(definitions,entries={}){
    strict(entries,definitions.map(d=>d.id));
    return Object.fromEntries(definitions.map(({id:k})=>[k,Object.hasOwn(entries,k)?num(entries[k],0,10000):0]));
  }
  const cohorts=unique(input.cohorts,30).map(c=>{
    strict(c,['id','players','paying','income','balances','production','stock','consumption']);
    return {id:c.id,players:count(c.players,1,100000,'cohort size'),paying:flag(c.paying),income:table(currencies,c.income),
      balances:table(currencies,c.balances),production:table(items,c.production),stock:table(items,c.stock),consumption:table(items,c.consumption)};
  });
  const milestones=unique(input.milestones??[],20,0).map(m=>{
    strict(m,['id','currency','cost']);
    return {id:m.id,currency:currency(m.currency),cost:num(m.cost,.01)};
  });
  for(const c of cohorts){
    if(currencies.some(k=>k.day>1&&c.balances[k.id])||items.some(g=>g.day>1&&c.stock[g.id]))
      throw Error('Initial stock cannot predate launch');
  }
  const rewards=grants(input.rewards??[],days,currency,cohorts);
  if(days*cohorts.length*(items.length+currencies.length+milestones.length)>3000000)
    throw Error('Reduce market duration or model size');
  return {days,currencies,items,cohorts,milestones,rewards};
}

function grants(events,days,currency,cohorts){
  if(!Array.isArray(events)||events.length>500)throw Error('Expected at most 500 grants');
  return events.map(e=>{
    strict(e,['day','currency','amount','cohort']);
    const day=count(e.day,1,days,'grant day');
    if(e.cohort!==undefined&&!cohorts.some(c=>c.id===e.cohort))throw Error('Unknown reward cohort');
    return {day,currency:currency(e.currency,day),amount:num(e.amount),cohort:e.cohort};
  });
}

// The downloadable review page embeds this pure function. Its only inputs
// are the already normalized numeric assumptions and bounded slider values.
export function forecast(plan,{income=1,demand=1,production=1,fee=1}={}){
  const {currencies,cohorts,items,days,milestones,rewards}=plan;
  const entries=(defs,get)=>Object.fromEntries(defs.map(o=>[o.id,get(o)]));
  const total=(arr,fn)=>arr.reduce((n,x)=>n+fn(x),0);
  const price=n=>Math.min(1e7,Math.max(.01,Math.round(n*100)/100));
  const agents=cohorts.map(c=>({...c,funds:entries(currencies,d=>c.balances[d.id]*c.players),
    held:entries(items,g=>c.stock[g.id]*c.players),next:0,dates:{}}));
  const accounts=entries(currencies,c=>({opening:total(agents,a=>a.funds[c.id]),earned:0,yield:0,grants:0,fees:0,spent:0}));
  const goods=entries(items,g=>({price:g.price,produced:0,consumed:0,demand:0,shortfall:0,traded:0,volume:0}));
  const rates=entries(currencies,c=>c);
  const history=[];
  for(let day=1;day<=days;day++){
    for(const a of agents){
      for(const {id:k,day:start,interest} of currencies){
        if(day<start)continue;
        const earned=a.players*a.income[k]*income;
        const generated=a.funds[k]*interest;
        a.funds[k]+=earned+generated;
        accounts[k].earned+=earned;
        accounts[k].yield+=generated;
      }
    }
    for(const e of rewards)if(e.day===day){
      for(const a of agents)if(!e.cohort||a.id===e.cohort){
        const grant=e.amount*a.players;
        a.funds[e.currency]+=grant;
        accounts[e.currency].grants+=grant;
      }
    }
    for(const g of items){
      if(g.day>day)continue;
      const k=g.id,c=g.currency,s=goods[k];
      const offers=[],orders=[];
      let want=0,offered=0;
      // Rotate priority each day. Each cohort retains its own daily needs.
      for(let slot=0;slot<agents.length;slot++){
        const a=agents[(slot+day-1)%agents.length];
        const supply=a.players*a.production[k]*production;
        const need=a.players*a.consumption[k]*demand;
        s.produced+=supply;s.demand+=need;
        const available=a.held[k]+supply;
        s.consumed+=Math.min(available,need);
        a.held[k]=Math.max(0,available-need);
        if(need>available){orders.push({a,remaining:need-available});want+=need-available}
        if(a.held[k]>0){offers.push(a);offered+=a.held[k]}
      }
      let cursor=0;
      for(const order of orders){
        const buyer=order.a;
        while(order.remaining>1e-8&&cursor<offers.length){
          const seller=offers[cursor];
          const amount=Math.min(order.remaining,seller.held[k],buyer.funds[c]/s.price);
          if(amount<=1e-8)break;
          const gross=amount*s.price,tax=gross*Math.min(1,rates[c].fee*fee);
          seller.held[k]-=amount;
          if(seller.held[k]<=1e-8)cursor++;
          buyer.funds[c]=Math.max(0,buyer.funds[c]-gross);
          seller.funds[c]+=gross-tax;accounts[c].fees+=tax;
          order.remaining-=amount;s.traded+=amount;s.volume+=gross;s.consumed+=amount;
        }
        s.shortfall+=order.remaining;
      }
      const pressure=(want-offered)/Math.max(1,want+offered);
      s.price=price(s.price*(1+rates[c].pressure*pressure));
      s.offered=offered;s.wanted=want;s.stock=total(agents,a=>a.held[k]);
    }
    for(const a of agents){
      const m=milestones[a.next];
      if(!m)continue;
      const cost=m.cost*a.players;
      if(a.funds[m.currency]>=cost){
        a.funds[m.currency]-=cost;accounts[m.currency].spent+=cost;
        a.dates[m.id]=day;a.next++;
      }
    }
    if(day===1||day===days||day%Math.max(1,Math.ceil(days/120))===0){
      history.push({day,goods:entries(items,g=>({...goods[g.id]})),money:entries(currencies,c=>total(agents,a=>a.funds[c.id]))});
    }
  }
  for(const c of currencies)accounts[c.id].ending=total(agents,a=>a.funds[c.id]);
  const groups={};
  for(const paying of [false,true]){
    const group=agents.filter(a=>a.paying===paying);
    const players=total(group,a=>a.players);
    const dates=entries(milestones,m=>{
      const reachedBy=group.filter(a=>Object.hasOwn(a.dates,m.id)).sort((a,b)=>a.dates[m.id]-b.dates[m.id]);
      const reached=total(reachedBy,a=>a.players);
      let n=0,medianDay=null;
      for(const a of reachedBy)if((n+=a.players)>=reached/2){medianDay=a.dates[m.id];break}
      return {reached,medianDay};
    });
    groups[paying?'paying':'free']={players,milestones:dates};
  }
  return {history,accounts,groups};
}

export function market(input,report,warn){
  const model=normalize(input),data=forecast(model);
  for(const g of model.items){
    const stats=data.history.at(-1).goods[g.id];
    const shift=stats.price/g.price;
    if(stats.demand&&stats.shortfall/stats.demand>.1)
      warn('market.shortage.'+g.id,'Unmet item demand',g.id+' missed '+Math.round(stats.shortfall/stats.demand*100)+'% of needs. Check production and buyer funds.');
    if(shift>1.25)warn('market.inflation.'+g.id,'Rising quoted price',g.id+' rose from '+g.price+' to '+stats.price+' '+g.currency+'. Review scarcity and trade volume.');
    if(shift<.75)warn('market.glut.'+g.id,'Falling quoted price',g.id+' lost over a quarter of its starting price.');
  }
  for(const c of model.currencies){
    const ledger=data.accounts[c.id];
    if(ledger.yield>.2*(ledger.opening+ledger.earned+ledger.grants))
      warn('market.compound.'+c.id,'Compounding income loop',c.id+' generates over 20% of other inflows from prior holdings.');
    if(Math.abs(ledger.ending-(ledger.opening+ledger.earned+ledger.grants+ledger.yield-ledger.fees-ledger.spent))>Math.max(.001,ledger.ending*1e-8))
      throw Error('Market accounting mismatch');
  }
  for(const m of model.milestones){
    const free=data.groups.free,paid=data.groups.paying;
    if(!free.milestones[m.id].reached&&!paid.milestones[m.id].reached)
      warn('market.cost.'+m.id,'No cohort reached a purchase',m.id+' may need a lower price or higher income.');
    else if(free.players&&paid.players&&Math.abs(free.milestones[m.id].reached/free.players-paid.milestones[m.id].reached/paid.players)>.3)
      warn('market.gap.'+m.id,'Different access across groups',m.id+' differs by more than 30 percentage points between free and paying groups.');
  }
  report.summary.marketDays=model.days;
  report.summary.marketPlayers=model.cohorts.reduce((n,c)=>n+c.players,0);
  report.limitations.push('Orders clear between synthetic cohorts, with pooled holdings and rotating priority. No outside prices, payment accounts or orders are used.');
  return {...data,model};
}
