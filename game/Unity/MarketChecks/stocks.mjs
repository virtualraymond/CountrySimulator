import * as stock from '../../core/market/stocks.js';
import { isStapleOrFuel } from '../../core/market/rationing.js';
import { goodShortage, isShortage, CEILING } from '../../core/market/shortage.js';

export function stockCases(cases) {
  for (const full of [false, true]) {
    const goods = [
      {id:'grain',spoil:'Slow'}, {id:'coal',spoil:'Slow (0.4%/wk)'}, {id:'fish',spoil:'Fast'},
      {id:'power',spoil:'Never stored'}, {id:'transport',kind:'freight',spoilWeek:.5},
      {id:'service',kind:'service',spoil:'Fast'}, {id:'metal'}, {id:'oil',spoilWeek:2},
      {id:'tools',spoilWeek:-.1}, {id:'wool',spoilWeek:'0.1',spoil:'Fast'}
    ];
    const table = (name,rows)=>({table:name,schemaVersion:1,rows});
    const tables = {goods:table('goods', goods)};
    if (full) {
      tables.services=table('services',[]);
      tables.needs=table('needs',[
        {id:'staple_food',goods:[{good:'fish'}]}, {id:'heat_and_light',goods:[{good:'coal'}]},
        {id:'other',goods:[{good:'tools'}]}
      ]);
    }
    const size = goods.length * 2, grid = () => new Float64Array(size);
    const buildings = [0,1,0].map((state,id)=>({id,state,held:{}}));
    const world = {dims:{nGoods:goods.length},buildings,stocks:{qty:grid(),store:grid(),inQty:grid()},
      flows:{used:grid().fill(.33),spoiled:grid().fill(.1)},markets:{band:Int8Array.from({length:size},(_,i)=>i%4-1)}};
    const expected = [CEILING,...stock.spoilRates(tables),...stock.neverStored(tables),...isStapleOrFuel(tables)];
    for (const [i,band] of world.markets.band.entries())
      expected.push(+isShortage(band),+goodShortage(world,tables,Math.floor(i/goods.length),i%goods.length));
    function snapshot(){
      const {qty,store,inQty}=world.stocks;
      expected.push(...qty,...store,...inQty,...world.flows.used,...world.flows.spoiled);
      for(const b of buildings) {
        expected.push(+(!!b.inStock));
        for(const [g,row] of goods.entries())
          expected.push(stock.heldOf(tables,b,g),stock.inOf(tables,b,g),+(row.id in b.held),+(row.id in (b.inStock??{})));
      }
    }
    const operations=[];
    function apply(op,b,g,q) {
      operations.push([op,b,g,q]);
      try {
        if (op==='spoil') stock.spoil({world,tables});
        else if (op.endsWith('Store')) stock[op](world,b,g,q);
        else stock[op](world,tables,buildings[b],g,q);
        expected.push(0);
      } catch(e) {
        if(!e.message.startsWith('stocks:')) throw e;
        expected.push(1);
      }
      snapshot();
    }
    for(let g=0;g<goods.length;g++){
      for(let b=0;b<3;b++) {
        apply('addHeld',b,g,(b+1)*31/(g+1));
        if(b!==1) apply('addIn',b,g,(g+2)*2/(b+1));
      }
      apply('addStore',g%2,g,g+1);
      apply('takeStore',g%2,g,.25);
    }
    for(const op of ['takeIn','takeHeld','addIn','addHeld','takeStore','addStore']){
      apply(op,0,0,-5); apply(op,0,0,0);
    }
    apply('takeHeld',0,0,31.000000002);
    apply('takeHeld',0,0,31.0000000001);
    apply('takeIn',0,0,4.00000001);
    apply('takeIn',0,0,4.000000002);
    apply('takeIn',0,1,6-1e-13);
    apply('takeHeld',0,1,15.5-1e-13);
    apply('takeIn',2,1,.123); apply('takeHeld',2,1,.124);
    apply('spoil',0,0,0); apply('spoil',0,0,0);
    cases.push(JSON.stringify({tables,operations,expected}));
  }
}
