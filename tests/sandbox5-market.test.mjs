import {test} from 'node:test';
import assert from 'node:assert/strict';
import {analyze} from '../plugins/game-eye/skills/game-eye/studio/sandbox5/index.mjs';

const market={
  days:3,currencies:[{id:'coin',fee:.1,pressure:.1}],
  items:[{id:'food',currency:'coin',price:5}],
  cohorts:[
    {id:'farmer',players:2,paying:false,production:{food:2}},
    {id:'trader',players:1,paying:true,income:{coin:20},consumption:{food:4}}
  ],
  milestones:[{id:'shop',currency:'coin',cost:18}]
};
test('matched supply trades conserve goods and currency after fees with separate paying and free progression',()=>{
  const r=analyze({market});
  assert.equal(r.market.history.at(-1).goods.food.traded,12);
  assert.equal(r.market.history.at(-1).goods.food.stock,0);
  assert.equal(r.market.accounts.coin.earned,60);
  assert.equal(r.market.accounts.coin.fees,6);
  assert.equal(r.market.accounts.coin.ending,18);
  assert.equal(r.market.accounts.coin.spent,36);
  assert.equal(r.market.groups.free.milestones.shop.reached,2);
  assert.equal(r.market.groups.paying.milestones.shop.reached,0);
  assert.equal(r.market.groups.free.milestones.shop.medianDay,2);
  assert.equal(r.market.groups.free.players,2);
  assert.equal(r.market.groups.paying.players,1);
});

test('delayed items, new currency and rewards expose scarcity, price pressure, compounding and cost imbalances',()=>{
 const config={...market,days:10,
   currencies:[...market.currencies,{id:'gem',day:4,interest:.1}],
   items:[...market.items,{id:'tool',currency:'gem',day:5,price:1}],
   cohorts:[market.cohorts[0],{...market.cohorts[1],consumption:{food:4,tool:2}}],
   rewards:[{day:4,currency:'gem',amount:10,cohort:'trader'}],
   milestones:[...market.milestones,{id:'tower',currency:'gem',cost:100}]};
 const r=analyze({market:config});
 assert.equal(r.market.history[2].money.gem,0);
 assert.equal(r.market.history[3].money.gem,10);
 assert.ok(Math.abs(r.market.accounts.gem.ending-17.71561)<.0001);
 assert.equal(r.market.history.at(-1).goods.tool.shortfall,12);
 assert.ok(r.market.history.at(-1).goods.tool.price>1);
 for(const key of ['shortage.tool','inflation.tool','compound.gem','cost.tower'])
    assert.ok(r.findings.some(f=>f.id==='market.'+key),key);
 assert.throws(()=>analyze({market:{...config,items:[{id:'tool',currency:'gem',day:1,price:1}]}}),/currency/);
 assert.throws(()=>analyze({market:{...market,cohorts:[{...market.cohorts[0],income:{fake:5}}]}}));
});
