import { isStapleOrFuel, PLAN_DEFAULT } from '../core/market/rationing.js';
import { listServices, ECON } from '../core/state.js';

const serviceIds=new WeakMap();
function itemId(tables,b) {
  if (!b.isService) return tables.goods.rows[b.item]?.id;
  let rows=serviceIds.get(tables);
  if (!rows) serviceIds.set(tables,rows=listServices(tables));
  return rows[b.item]?.id;
}

// Orders stay on the posted book, including all settlement ids and tags.
// Only quantities, curve inputs and the applicable ration policy cross over.
export function bookInputs({world:w,tables,observe},books) {
  const n=w.nations, sv=w.services;
  let size=4;
  for (const b of books) {
    size+=17;
    if (b.fixed) { size+=8*(b.nBuy+b.nSell); continue; }
    const nation=w.states.nation[b.state];
    size+=57+22*b.nBuy+32*b.nSell+(n.planOrder?.[nation]?.length??0)+4*(n.decrees?.length??0);
  }
  const bytes=Buffer.allocUnsafe(size);
  let p=0;
  const int=x=>{p=bytes.writeInt32LE(x,p);};
  const num=x=>{p=bytes.writeDoubleLE(x,p);};
  int(books.length);
  for (const b of books) {
    int(b.state); int(b.item); int(b.nBuy); int(b.nSell);
    const service=b.isService?1:0;
    if (b.fixed) {
      bytes[p++]=service|2;
      for (let i=0;i<b.nBuy;i++)num(b.bQty[i]);
      for (let j=0;j<b.nSell;j++)num(b.sQty[j]);
      continue;
    }
    const nation=w.states.nation[b.state], law=n.econ[nation];
    const staple=!service && law===ECON.PLANNED && isStapleOrFuel(tables)[b.item];
    bytes[p++]=service|(staple?4:0)|(observe?.offers||observe?.ration?8:0)|(observe?.ration?16:0);
    // An unowned state's undefined law follows market allocation, while
    // its reason retains the original undefined law.
    bytes[p++]=law??255;
    const current=service?sv?.price?.[b.state*(sv.band.length/w.dims.nStates)+b.item]
      :w.markets?.price?.[b.state*w.dims.nGoods+b.item];
    num(b.basis); num(b.cover); num(b.eta); num(current??0); num(b.cap??Infinity); num(b.floor??0);
    const plan=law===ECON.PLANNED?n.planOrder?.[nation]:null;
    int(plan?.length??-1);
    if (plan) for (const token of plan) bytes[p++]=PLAN_DEFAULT.indexOf(token);
    const pos=p;
    int(0);
    if (law===ECON.TRADITIONAL && n.decrees?.length) {
      const country=tables.nations.rows[nation]?.id, good=itemId(tables,b);
      for (const d of n.decrees) if (d.nation===country && d.good===good) {
        const build=tables.buildings?.index?.get(d.buildingType);
        if (build!==undefined)int(build);
      }
      bytes.writeInt32LE((p-pos-4)/4,pos);
    }
    for (let i=0;i<b.nBuy;i++) {
      bytes[p++]=b.bType[i]; bytes[p++]=b.bCls[i]; int(b.bBuild[i]);
      num(b.bQty[i]); num(b.bBid[i]);
    }
    for (let j=0;j<b.nSell;j++) {
      num(b.sQty[j]); num(b.sF[j]); num(b.sA[j]); num(b.sO[j]);
    }
  }
  return {data:bytes.toString('base64',0,p)};
}

// The offset table allows callers to settle one book at a time in browser
// order without decoding the whole batch repeatedly or retaining old batches.
const decoded=new WeakMap();
export function applyBook(ctx,b,result,index) {
  let bytes=decoded.get(result);
  if (!bytes) decoded.set(result,bytes=Buffer.from(result.data,'base64'));
  let p=bytes.readInt32LE(4*index);
  const int=()=>{const x=bytes.readInt32LE(p);p+=4;return x;};
  const num=()=>{const x=bytes.readDoubleLE(p);p+=8;return x;};
  if (int()!==b.state || int()!==b.item || int()!==b.nBuy || int()!==b.nSell)
    throw Error('Posted book changed before settlement');
  const flags=bytes[p++];
  if (!!(flags&2)!==!!b.fixed || !!(flags&1)!==!!b.isService)throw Error('Book type changed before settlement');
  if (!b.fixed) {
    b.pStar=num(); b.normalTotal=num();
    if (flags&8) {
      for (let j=0;j<b.nSell;j++)b.sGot[j]=num();
      ctx.observe?.offers?.(ctx,b);
    }
    b.offerAtP=num();
    if (flags&32) {
      const code=bytes[p++], law=code===255?ctx.world.nations.econ[ctx.world.states.nation[b.state]]:code;
      const amount=num(), min=num(), max=num();
      const {world,tables}=ctx;
      const priorBuy=b.buyTotal, priorSell=b.sellTotal;
      const qty=flags&16?b.bQty.slice(0,b.nBuy):null;
      if (qty) {
        b.sellTotal=b.offerAtP; b.buyTotal=0;
        for (let i=0;i<b.nBuy;i++)b.buyTotal+=(b.bQty[i]=num());
      }
      for (let i=0;i<b.nBuy;i++)b.bGot[i]=num();
      ctx.reason?.({kind:'ration',actor:{type:'state',id:tables.states?.rows?.[b.state]?.id??b.state},
        act:'ration',target:{type:b.isService?'service':'good',id:itemId(tables,b)??b.item},
        amount,because:[{factor:'law',value:law},{factor:'fill_min',value:min},{factor:'fill_max',value:max}]});
      if (qty) {
        ctx.observe?.ration?.(ctx,b,world.states.nation[b.state]);
        b.bQty.set(qty); b.buyTotal=priorBuy; b.sellTotal=priorSell;
      }
    } else for (let i=0;i<b.nBuy;i++)b.bGot[i]=num();
    b.rationed=num(); b.soldTotal=num(); b.shelfLeft=num();
  } else for (let i=0;i<b.nBuy;i++)b.bGot[i]=num();
  for (let j=0;j<b.nSell;j++)b.sGot[j]=num();
  return b.pStar;
}
