import { applyTradeLaw, syncClosedLegs, LEVEL_GRACE_WEEKS, LEVEL_COOLDOWN_WEEKS,
  NEVER_CHANGED, OVERRIDE_WEEKS } from '../core/trade/tariffs.js';
import { embargoBarred } from '../core/politics/principles.js';

function packet({world:w,tables},cmd) {
  const {kind,nation}=cmd,args=cmd.args??{},n=tables.nations.index.get(nation);
  const p={kind,nation,args,week:w.week,trade:!!w.trade};
  if(n===undefined || kind==='debug_free_freight') return p;
  const nat=w.nations;
  if(kind==='setTariff' || kind==='setTariffLevel') {
    p.law=nat.tariffLevel?.[n]??0;
    p.playerLaw=!!w.politics && w.setup?.player===n;
    if(kind==='setTariffLevel') {
      const i=n*w.dims.nGoods+tables.goods.index.get(args.good);
      const key=args.dir==='import'?'tariffImp':'tariffExp';
      p.current=nat[key]?.[i];
      p.start=nat[key+'Wk']?.[i]??NEVER_CHANGED;
      p.never=NEVER_CHANGED;
      p.cooldown=LEVEL_COOLDOWN_WEEKS;
      p.grace=LEVEL_GRACE_WEEKS;
    }
  } else if(kind==='override') {
    p.overrides=w.trade.overrides;
    p.duration=OVERRIDE_WEEKS;
    // JSON converts nonfinite numbers to null, but null means default/all.
    for(const key of ['weeks','good','state']) {
      if(typeof args[key]==='number' && !Number.isFinite(args[key])) p.args={...p.args,[key]:false};
    }
    const owner=id=>w.states.nation[tables.states.index.get(id)];
    if(args.kind==='embargo') {
      const target=tables.nations.index.get(args.target);
      p.barred=target!==undefined && target!==n && embargoBarred(w,n,target);
    } else if(args.kind==='close_leg') {
      const leg=tables.legs?.rows[tables.legs.index.get(args.leg)];
      if(leg) { p.from=owner(leg.from); p.to=owner(leg.to); }
    } else p.owner=owner(args.state);
  } else if(kind==='tariffException' && typeof args.kind==='number' && !Number.isFinite(args.kind)) {
    p.args={...args,kind:false};
  }
  return p;
}

export function* tradeOrders(ctx,cmd) {
  const {world:w,tables}=ctx;
  const r=yield {phase:'tradeOrders',packet:packet(ctx,cmd)};
  if(r.alert) { ctx.alert(r.alert); return; }
  if(r.freeFreight!=null) w.trade.freeFreight=r.freeFreight;
  if(r.law!=null) applyTradeLaw(w,r.n,r.law);
  if(r.exception) {
    const {nation,good,kind}=r.exception;
    const rest=w.trade.exceptions.filter(e=>!(e.nation===nation && e.good===good));
    if(kind!==null) rest.push(r.exception);
    w.trade.exceptions=rest;
  }
  if(r.level!=null) {
    const key=r.import?'tariffImp':'tariffExp',i=r.n*w.dims.nGoods+r.good;
    if(r.start!=null) w.nations[key+'Wk'][i]=r.start;
    w.nations[key][i]=r.level;
  }
  if(r.cancel!=null) {
    w.trade.overrides.splice(r.cancel,1);
    syncClosedLegs(w,tables);
  } else if(r.order) {
    const drop=new Set(r.drop);
    w.trade.overrides=w.trade.overrides.filter((_,i)=>!drop.has(i));
    w.trade.overrides.push(r.order);
    if(r.order.kind==='close_leg') syncClosedLegs(w,tables);
  }
}
