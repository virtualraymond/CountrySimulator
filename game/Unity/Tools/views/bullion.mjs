import {bankOp,OP} from '../core/finance/banks.js';
import {HOLDER} from '../core/money.js';

const metals=['gold','silver'];

export function bullionInputs(ctx,year) {
  const {world:w,tables}=ctx;
  const {bullion:b,overseas:o}=w.continent;
  const packet={
    year:year??ctx.date?.year??((w.startYear??1836)+Math.floor(w.week/52)),
    rushStart:b.plan.rushStart,newFields:b.plan.newFields,era:b.era,rate:b.rate,
    goldStock:b.goldStock,goldStock0:b.goldStock0,silverStock:b.silverStock,silverPrice:b.silverPrice,
    miners:Array.from(w.nations.goldMiner),par:Array.from(w.nations.par),
    gold:Array.from(w.banks.gold),silver:Array.from(w.banks.silver),
    made:Array.from(w.flows.metalMade),lots:[],cells:[]
  };
  if(o?.purse.length) {
    packet.purse=Array.from(o.purse);
    if(o.normalPurse) packet.normal=Array.from(o.normalPurse);
  }
  if(!tables.goods?.index || packet.miners.some(x=>x>0)) return packet;
  const cells=new Set();
  for(let m=0;m<metals.length;m++){
    const id=metals[m],g=tables.goods.index.get(id);
    if(g===undefined) continue;
    for(let i=0;i<w.buildings.length;i++){
      const bd=w.buildings[i],qty=bd.held?.[id];
      if(!(qty>0)) continue;
      const cell=bd.state*w.dims.nGoods+g;
      if(!cells.has(cell)){
        cells.add(cell);
        packet.cells.push([cell,w.stocks.qty[cell],w.flows.used[cell]]);
      }
      packet.lots.push([i,w.states.nation[bd.state],cell,m,qty]);
    }
  }
  return packet;
}

export function applyBullion(ctx,result) {
  const w=ctx.world,b=w.continent.bullion;
  b.minedWeek=0; b.outputWeek=0;
  b.era=result.era;
  if(result.reason) ctx.reason(result.reason);
  b.timelineWeek=result.timelineWeek;
  b.minedWeek=result.minedWeek;
  b.outputWeek=result.outputWeek;
  b.goldStock=result.goldStock;
  b.silverStock=result.silverStock;
  w.banks.gold.set(result.gold);
  w.banks.silver.set(result.silver);
  w.flows.metalMade.set(result.made);
  for(const [i,qty,used] of result.cells) {
    w.stocks.qty[i]=qty;
    w.flows.used[i]=used;
  }
  for(const [i,m] of result.consumed) w.buildings[i].held[metals[m]]=0;
  for(const [n,building,value] of result.payments)
    bankOp(ctx,n,OP.MINT,building<0?HOLDER.OWNERS:HOLDER.BUILDING,building<0?n:building,value);
  if(result.purse) w.continent.overseas.purse.set(result.purse);
}
