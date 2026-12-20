import { CLS, goodFreight, offerGraph, pathClass, pinPorts } from '../core/trade/legs.js';
import { TRADE } from '../core/trade/traders.js';
import { inventoryInputs } from './inventory.mjs';
import { relayGraph } from './relay.mjs';

// Before commands, freeze the same transport graph and prices as offerPacket.
// Skip inactive slices here to avoid sending a world snapshot for no work.
export function offerInputs({world:w,tables}) {
  if (!w.trade?.network) return null;
  const {nStates:n,nGoods,nNations}=w.dims, m=w.markets, nat=w.nations;
  const slices=Math.max(1,Math.min(TRADE.ROUTE_EVERY,Math.ceil(n/TRADE.STAGGER_STATES)));
  const stride=!w.week && !w.trade.routes.length ? 1 : slices;
  const first=w.week%TRADE.ROUTE_EVERY;
  if (first>=stride) return null;
  const graphs={}, {cls}=goodFreight(tables);
  pinPorts(w,tables,true);
  try {
    for (const kind of cls) {
      if (kind===CLS.LOCAL) continue;
      const graph=pathClass(kind);
      graphs[graph]??=relayGraph(n,offerGraph(w,tables,kind));
    }
  } finally { pinPorts(w,tables,false); }

  const buf=Buffer.allocUnsafe(nNations*(9+2*nGoods)+n*(2+9*nGoods));
  let pos=0;
  for (let j=0;j<nNations;j++) {
    pos=buf.writeDoubleLE(nat.par[j],pos);
    buf[pos++]=nat.tariffLevel?.[j]??0;
    for (let i=j*nGoods;i<(j+1)*nGoods;i++) {
      // Missing tariff columns imply default nonnegative levels, no subsidies.
      pos=buf.writeInt8(nat.tariffImp?.[i]??0,pos);
      pos=buf.writeInt8(nat.tariffExp?.[i]??0,pos);
    }
  }
  for (let s=0;s<n;s++) {
    pos=buf.writeInt16LE(w.states.nation[s],pos);
    for (let i=s*nGoods;i<(s+1)*nGoods;i++) {
      pos=buf.writeDoubleLE(m.pe[i],pos);
      buf[pos++]=(m.flowAvg[i]>0?1:0)|(m.localWanted?.[i]>0?2:0);
    }
  }
  return {stride,first,graphs,classes:Object.values(CLS).map(pathClass),
    inventory:inventoryInputs({world:w,tables}),data:buf.toString('base64',0,pos)};
}
