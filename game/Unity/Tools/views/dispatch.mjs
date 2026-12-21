import { precreditDelivery } from '../core/trade/traders.js';
import { heldArrays, foldHeld } from '../core/trade/legs.js';
import { railNet } from '../core/trade/rail.js';
import { listServices } from '../core/state.js';
import { noteTrade } from '../core/trade/book.js';
import * as tariffs from '../core/trade/tariffs.js';
import * as overseas from '../core/trade/overseas.js';
import { HOLDER } from '../core/money.js';
import { bookSpend } from '../core/fiscal/budget.js';
import { LINE } from '../core/fiscal/consts.js';

export function dispatchInputs({world:w,tables}) {
  const { routes } = w.trade, G = w.dims.nGoods, owner = w.states.nation;
  const ocean = w.continent?.overseas;
  const sv = listServices(tables), shipping = sv.findIndex(x => x.id === 'shipping');
  let size = 0, rail;
  for (const r of routes) {
    size += 144 + r.legs.length * 4;
    size += 10 * ((r.fill?.length ?? 0) + (r.fillRoad?.length ?? 0) + (r.fillRail2?.length ?? 0));
  }
  const data = Buffer.allocUnsafe(size);
  let pos = 0;
  const num = v => { pos = data.writeDoubleLE(v,pos); };
  const int = v => { pos = data.writeInt16LE(v,pos); };
  // Omit complete fills. Keep the three books separate and in their original
  // order because a tie goes to the first step that was short.
  function fills(values) {
    const offset = pos;
    pos += 2;
    let count = 0;
    if (values) for (let j=0;j<values.length;j++) if (values[j]<1) {
      int(j); num(values[j]); count++;
    }
    data.writeUInt16LE(count,offset);
  }
  for (const r of routes) {
    const imported = r.src<0, quantity = imported ? r.order : r.waiting;
    if (!(quantity>0)) { data[pos++]=0; continue; }
    const a = imported ? -1 : owner[r.src], b = r.dst<0 ? -1 : owner[r.dst];
    const guarantee = r.guaranteed>=0 && r.dst>=0;
    const carrier = r.sea && !r.sea.steam && r.sea.region!=null && r.seaUnits>0;
    data[pos++] = 1 | (imported?2:0) | (r.unpaid?4:0) | (r.sea?8:0) | (carrier?16:0) |
      (guarantee?32:0) | (r.expTariff>0?64:0) | (r.subsidy>0?128:0);
    int(a); int(b); int(r.nation); num(quantity);
    if (r.unpaid) num(r.unpaid);
    if (imported) {
      const i = (-1-r.src)*G+r.good;
      pos = data.writeInt32LE(i,pos);
      num(overseas.askPrice(w,-1-r.src,r.good));
      num(ocean?.normal[i]??0); num(ocean?.pool[i]??0);
    }
    if (a!==b) {
      num(r.border);
      if (r.expTariff>0 || r.subsidy>0) num(r.srcPrice);
      if (r.expTariff>0) num(r.expTariff);
    }
    if (r.sea) {
      int(r.sea.port); num(r.sea.sailWeeks); data[pos++]=r.sea.steam?1:0;
      if (carrier) {
        int(owner[r.sea.port]); num(r.seaUnits);
        num(shipping<0 ? 0 : w.services.price[r.sea.port*sv.length+shipping]);
      }
    }
    if (guarantee) { int(r.guaranteed); num(r.costUnit); num(w.markets.price[r.dst*G+r.good]); }
    int(r.legs.length);
    for (let i=0;i<r.legs.length;i++) {
      const m = r.legMode ? r.legMode[i]??7 : r.modes[i], l = r.legs[i];
      int(l);
      data[pos++] = r.modes[i] | (m<<3) | (r.dir[i]>0?64:0);
      if (m===3 || r.fillRail2?.[i]<1) {
        rail ??= railNet(w,tables);
        const a = rail.w[2*l], b = rail.w[2*l+1];
        data[pos++] = rail.legacy[l] || !(rail.cap[l]>0) ? 0 : !(b>0) ? 1 : !(a>0) ? 2 : b>a ? 3 : 4;
      } else data[pos++]=0;
    }
    fills(r.fill); fills(r.fillRoad); fills(r.fillRail2);
  }
  return { deliveryVersion:1, week:w.week, par:Array.from(w.nations.par), share:overseas.OVERSEAS.CARRIER_SHARE,
    data:data.toString('base64',0,pos) };
}

// Replay holder transfers, fiscal and diplomacy hooks in dense route order.
// Region purchases also emit reasons and update the overseas volume ring.
export function applyDispatch(ctx,result) {
  const { world:w, tables } = ctx, G = w.dims.nGoods, owner = w.states.nation;
  const sp = ctx.scratch.tradeSpent ??= new Float64Array(w.dims.nNations);
  const held = w.legs ? heldArrays(w).heldWk : null;
  const data = Buffer.from(result.data,'base64');
  let pos = 0;
  const num = () => { const x=data.readDoubleLE(pos); pos+=8; return x; };
  const int = () => { const x=data.readInt32LE(pos); pos+=4; return x; };
  const version=result.deliveryVersion ?? 0;
  if (version!==0 && version!==1) throw Error('Unsupported delivery packet');
  for (const [ri,r] of w.trade.routes.entries()) {
    const flags = data.readUInt8(pos++);
    r.freightWait = 0;
    if (!flags) continue;
    r.carry = null;
    if (flags&2) {
      r.freightWait = num();
      const index = int();
      if (held && index>=0) held[index] += r.freightWait;
    }
    const n = r.nation, g = r.good;
    let q;
    if (flags&4) {
      q = overseas.buyFrom(ctx,-1-r.src,g,num(),n);
      if (q!==num()) throw Error('Dispatch overseas quantity mismatch');
      if (q>0) sp[n] += num();
    }
    if (!(flags&8)) continue;
    if (r.src>=0) {
      q = num();
      const i = r.src*G+g;
      w.stocks.qty[i] -= q;
      r.waiting = num();
      w.flows.shippedOut[i] += q;
    }
    if (r.dst<0) {
      const o=w.continent.overseas, i=(-1-r.dst)*G+g;
      if (version===1) overseas.sellTo(ctx,-1-r.dst,g,q,n,true);
      else { o.inbound[i]+=q; o.wkSent[i]+=q; }
    } else {
      const i=r.dst*G+g;
      w.flows.shippedIn[i]+=q;
      if (version===1) precreditDelivery(ctx,ri,q);
      else w.stocks.inTransit[i]+=q;
    }
    let duty=0;
    if (flags&16) {
      const border=num(), a=r.src<0?-1:owner[r.src], b=r.dst<0?-1:owner[r.dst];
      if (r.dst>=0 && r.tariff>0) duty=tariffs.chargeTariff(ctx,version===1?b:n,border,r.tariff,g,n);
      if (r.dst>=0 && r.impSub>0) tariffs.paySubsidy(ctx,b,n,border,r.impSub,g,'import');
      if (a!==-1 && b!==-1) noteTrade(w,b,a,g,num());
      if (a!==-1 && (r.subsidy>0 || r.expTariff>0)) {
        const value=num();
        if (r.subsidy>0) tariffs.paySubsidy(ctx,a,n,value,r.subsidy,g,'export');
        if (r.expTariff>0) {
          tariffs.chargeExportTariff(ctx,a,n,value,r.expTariff,g);
          duty+=num();
        }
      }
    }
    sp[n]+=duty;
    if (flags&32) {
      const amount=num();
      tariffs.payAcross(ctx,HOLDER.TRADER,n,overseas.OVERSEAS_HOLDER,r.sea.region,amount);
      sp[n]+=amount;
    }
    if (flags&64) {
      const loss=num(), paid=num();
      tariffs.payAcross(ctx,HOLDER.TREASURY,r.guaranteed,HOLDER.TRADER,n,paid);
      if (w.fiscal) bookSpend(w,r.guaranteed,LINE.FOOD_GUARANTEE,paid);
      ctx.reason({kind:'finance',actor:{type:'nation',id:tables.nations.rows[r.guaranteed].id},act:'guarantee',
        target:{type:'good',id:tables.goods.rows[g].id},amount:loss});
    }
    r.shipped=q;
    if (version===1) r.arrived=(r.arrived??0)+q;
    else w.trade.lots.push({route:r.key,nation:n,good:g,src:r.src,dst:r.dst,qty:q,arrive:int(),unitCost:r.costUnit});
  }
  if (pos!==data.length) throw Error('Dispatch packet size mismatch');
  if (held) foldHeld(w,tables);
}
