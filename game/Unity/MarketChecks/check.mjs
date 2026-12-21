import { noteSold } from '../../core/production.js';
import { noteTraderSold } from '../../core/trade/traders.js';
const columns = ['exportAvg','seedWaitAvg','recurring','useWait','buildingUse','localWanted','localWait','budgetGap','bidGap','supply','sellOrd','bldWait','expWait','demand','buyLocal','fill','hhFill','lastPrice','price','pe','band','flowAvg'];
import { spawnSync } from 'node:child_process';
import { Book, clearUniform, clearBook, bandOf, recordMarket, updatePrice } from '../../core/market/clearing.js';
import { coverOf, etaOf, priceAfter, reserveRatio, shelfPrice, taperOf } from '../../core/market/curve.js';
import { createRng } from '../../core/rng.js';

const random = createRng('Unity').stream('market-fixtures');
import { stockCases } from './stocks.mjs';
const cases = [];
stockCases(cases);
const book = new Book(1);
function test(good, buy, sell, law, service, staple, basis, current, floor, cap, plan) {
  const [id, spoil, spoilWeek, coverOverride, etaOverride] = good;
  const tables = {
    goods: {rows:[{ id, spoil, spoilWeek, cover:coverOverride, eta:etaOverride }]},
    states:{rows:[{id:'s'}]}, services: {rows:[{id}]}, nations: {rows:[{id:'n'}]},
    needs: {rows:[{id:'staple_food', goods:staple ? [{good:id}] : []}]},
    buildings: { index:new Map([['decree',1]]) },
  };
  const cover = coverOf(tables, 0), eta = etaOf(tables, 0);
  const after = (base,F,D,dS = 0,dD = 0) => priceAfter({base, price:current,F,D,dS,dD,cover,eta});
  const expected = [cover, eta, shelfPrice(basis,eta,12,4,cover), reserveRatio(1.4,eta,taperOf(eta,cover)),
    after(basis,10,8,-2,1),after(0,1,1),after(basis,10,0,-10),after(basis,1,2,3,2)];
  const world = {
    dims:{nStates:1,nGoods:1}, states:{nation:[0]}, markets:{price:[current]}, services:{price:[current],band:[0]},
    nations:{ econ:[law], planOrder:[plan], decrees:[{nation:'n',good:id,buildingType:'decree'}] }
  };
  let offers;
  const ctx = { world,tables,
    reason(r) { expected.push(r.because[0].value, r.amount, r.because[1].value, r.because[2].value); },
    observe:{offers(_,b) { offers=b.sGot.slice(0,b.nSell); }}
  };
  book.reset(0,0,service);
  for (const [t,q,p,c,b] of buy) book.addBuyAt(t,0,q,p,c,-1,b,0,q*.4);
  for (const [i,[q,f,a,t,o]] of sell.entries()) book.addSellAt(i%3===0 ? 5 : 1,i,q,-1,f,a,t,o);
  clearUniform(ctx,book,{base:basis,cap,floor,cover,eta});
  const fills = () => expected.push(...book.bGot.slice(0,book.nBuy), ...book.sGot.slice(0,book.nSell));
  expected.push(book.buyTotal,book.sellTotal,book.normalTotal,book.pStar,book.offerAtP,book.soldTotal,
    book.shelfLeft,book.rationed,bandOf(book,cover,basis));
  fills();
  expected.push(...offers);
  const markets = world.markets;
  for (const key of columns) markets[key]=[1.25];
  markets.base=[basis]; markets.price=[current]; markets.band=[law%3-1];
  world.trade={routes:[{seedFlow:2.5}],soldAvg:Array(sell.length).fill(-1)};
  const buildings = sell.map((_,i)=> i%2 ? {soldAvg:{[id]:2}} : {});
  for (let i=0;i<book.nSell;i++) {
    const index = book.sId[i];
    if (book.sType[i]===5) {
      if (index%2) world.trade.soldAvg[index]=2;
      noteTraderSold(world,index,0,0,book.sGot[i]);
      expected.push(world.trade.soldAvg[index]);
    } else {
      noteSold(buildings[index],id,book.sGot[i]);
      expected.push(buildings[index].soldAvg[id]);
    }
  }
  ctx.reason = r => expected.push(['floor','normal','ceiling'].indexOf(r.act)-1, r.amount,
    r.because[0].factor==='buy'?1:0,r.because[0].value,r.because[1].value);
  for(let pass=0; pass<2; pass++){
    recordMarket(world,book,0,0);
    updatePrice(ctx,0,0,book);
    expected.push(...columns.map(k=>markets[k][0]));
  }
  clearBook(ctx,book);
  fills();
  cases.push(JSON.stringify({good,buy,sell,law,service,staple,basis,current,floor,cap,plan,expected}));
}
const ordinary = ['tools','',0,0,0];
// Pinned prices still ration traders. A trader just below the bid threshold must get zero.
for (const law of [0,1,2,3]) {
  const buyers = [[1,6,1,3,0],[1,3,1,3,0],[5,4,1,4,-1],[5,2,.9999999999999999,4,-1]];
  // Slot zero is a trader seller in this harness. Skip it to post only building supply.
  for (const quantity of [4,24])
    test(['haulage','Never stored',0,0,0],[[1,6,1,3,0],[5,4,1.75,4,-1]],
      [[0,0,1,0,-1],[quantity,quantity,1,0,-1]],law,true,false,1,1,1,1,null);
  const scarce = [[6,6,1,0,-1]];
  for (const sell of [scarce,[[40,40,1,0,-1]],[]])
    test(ordinary,buyers,sell,law,false,false,1,1,1,1,null);
  for (const [floor,cap] of [[.75,1],[1,1.25],[.75,1.25]])
    test(ordinary,buyers,scarce,law,false,false,1,1,floor,cap,null);
}
test(ordinary,[],[],1,false,false,1,1,1,1,null);
for (let law=0;law<4;law++) {
  const buyers = [[1,5,2,3,1],[2,3,2,2,-1],[4,2,2,0,-1],[3,8,2,1,-1],[5,3,2,4,-1],[6,2,2,5,-1]];
  for (const plan of [null,['state','industry'],['industry','other','hh_staple']])
    test(ordinary,buyers,[[4,1,0,0,-1]],law,false,true,1,1,0,2,plan);
  for (const bid of [0,1,1.0000000000000002,1.75])
    test(ordinary,[[1,9,bid,3,0]],[[7,1,0,0,1]],law,false,false,1,1.3,0,2,null);
}
for (let i=0;i<1600;i++) {
  const good = random.pick([ordinary,['grain','Fast',0,0,0],['fish','',.03,0,0],['power','Never stored',0,0,7],
    ['silk','',0,3.5,2.25],['milk','Fast',0,-1,-1]]);
  const buy = Array.from({length:random.int(10)},() => {
    const cls = random.int(6);
    return [[4,3,2,1,5,6][cls], random.int(60)/3, random.int(100)/7, cls, random.int(3)];
  });
  const sell = Array.from({length:random.int(9)},()=>[random.int(200)/3,random.int(12)-1,
    random.pick([0,0,3,6]),random.next(),random.int(6)-1]);
  test(good,buy,sell,random.int(4),random.chance(.25),random.chance(.5),1+random.next()*10,
    random.next()*10,random.pick([0,0,5]),random.pick([100,100,5]),null);
}
const options = {cwd:import.meta.dirname,encoding:'utf8'};
for (const [args,input] of [[['build','-c','Release'],undefined],[['bin/Release/net8.0/MarketChecks.dll'],cases.join('\n')]]) {
  const result = spawnSync('dotnet',args,{...options,input});
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error(result.stdout+result.stderr);
  if (input) console.log(result.stdout.trim());
}
