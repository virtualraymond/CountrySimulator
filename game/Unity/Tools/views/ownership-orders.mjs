import { HOLDER } from '../core/money.js';
import { NATIONALIZE, basePrice, payOwners, pushRadicals } from '../core/fiscal/nationalize.js';
import { LINE } from '../core/fiscal/consts.js';
import { bookSpend, lineOf } from '../core/fiscal/budget.js';
import { lawAllows } from '../core/fiscal/statebuild.js';
import { buildingOpen } from '../core/research/gates.js';
import { isFixedType } from '../core/trade/centre.js';
import { fx, sameBloc } from '../core/politics/principles.js';
import { normShares, heldShares, newShare, syncOwner } from '../core/finance/shares.js';
import { loanById, heldPrice, sellHeldTo } from '../core/finance/firms.js';

export function* ownershipOrders(ctx,cmd) {
  const {world:w,tables}=ctx,a=cmd.args??{},n=tables.nations.index.get(cmd.nation);
  const b=w.fiscal && n!==undefined?w.buildings.findIndex(x=>x.id===a.building):-1;
  const bd=w.buildings[b];
  const packet={kind:cmd.kind,nation:cmd.nation,fiscal:!!w.fiscal,found:b>=0,rules:NATIONALIZE,
    econ:w.nations.econ?.[n]??1,paid:a.paid!==false,owner:a.owner,treasury:w.nations.treasury[n]};
  if (bd) Object.assign(packet,{type:bd.type,state:bd.state,host:w.states.nation[bd.state],plot:!!bd.plot,
    closed:!!bd.closed,merged:bd.into!=null,fixed:isFixedType(bd.type)});
  let r=yield {phase:'ownershipOrders',packet};
  if (r.alert) { ctx.alert(r.alert); return; }

  // Normalization repairs stale share lists. Some failed quotes keep those
  // repairs, so the first phase tests ownership and law before this mutation.
  const shares=normShares(w,bd);
  if (cmd.kind==='buy_held') {
    packet.held=!!(bd.bankHeld || heldShares(bd).length);
    if (packet.held && !bd.closed) {
      packet.open=buildingOpen(w,tables,n,bd.type);
      packet.allowed=lawAllows(w,tables,n,bd.type);
      if (packet.open && packet.allowed) packet.price=heldPrice(w,tables,b).price;
    }
  } else {
    const levels=Number(a.levels??Infinity);
    packet.levels=levels===Infinity?null:Number.isFinite(levels)?levels:0;
    packet.founding=bd.foundingLevels??0;
    packet.base=basePrice(w,tables,bd);
    packet.shares=shares.map(sh=>({lv:sh.lv,cash:sh.cash,book:sh.book,id:sh.id,private:sh.type===HOLDER.OWNERS,
      treasury:sh.type===HOLDER.TREASURY,held:sh.heldBy!=null,
      loans:sh.loanIds.map(id=>{ const l=loanById(w,id); return [l?.principal??0,l?.arrears??0]; }),
      cut:sh.id!==n && !sameBloc(w,n,sh.id)?fx(w,n,'natNonMember'):0,
      relation:w.diplo?.rel?.[n*w.dims.nNations+sh.id]}));
  }
  r=yield {phase:'ownershipOrders',packet};
  if (r.alert) { ctx.alert(r.alert); return; }
  if (cmd.kind==='buy_held') {
    sellHeldTo(ctx,b,{type:HOLDER.TREASURY,id:n},r.price);
    const line=lineOf(tables,bd);
    if (line>=0) bookSpend(w,n,line,r.price,bd.state);
    return;
  }
  const purchase=r.bought?{...bd,shares:[],levels:r.domestic,foundingLevels:r.bought}:bd;
  if (r.bought) bd.foundingLevels-=r.bought;
  let target=shares[r.target];
  if (!target) { target=newShare(HOLDER.TREASURY,n,0); shares.push(target); }
  const original=shares.slice();
  for (const edit of r.edits) {
    const sh=original[edit.index];
    Object.assign(sh,edit.balance);
    if (edit.remove) {
      for (const id of sh.loanIds) target.loanIds.push(id);
      sh.loanIds=[];
      shares.splice(shares.indexOf(sh),1);
    }
  }
  Object.assign(target,r.balance);
  syncOwner(bd,w.week);
  for (const {m,pay,pool,rad,relation,reason} of r.owners) {
    if (pay>0) { payOwners(ctx,n,m,purchase,pay,pool); bookSpend(w,n,LINE.BUYOUT,pay,bd.state); }
    pushRadicals(w,tables,m,purchase,rad);
    if (relation!==undefined) {
      const N=w.dims.nNations;
      w.diplo.rel[n*N+m]=w.diplo.rel[m*N+n]=relation;
    }
    ctx.reason?.(reason);
  }
}
