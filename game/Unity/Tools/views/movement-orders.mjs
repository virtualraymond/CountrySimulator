import { NLG,L } from '../core/politics/consts.js';
import { composeOut } from '../core/politics/unrest.js';
import { authorityOf, AUTHORITY_COST } from '../core/politics/authority.js';
import { movementById, PRESS_FACTOR } from '../core/politics/movements.js';
import { TERRITORY } from '../core/politics/diplomacy.js';

export function* movementOrders(ctx,cmd) {
  const {world:w,tables}=ctx,P=w.politics,D=w.diplo;
  const {kind,nation}=cmd,n=tables.nations.index.get(nation);
  const packet={kind,nation,week:w.week,politics:!!P};
  let m;
  if (kind==='debug_political_events') packet.off=cmd.args?.off;
  else if (n!==undefined && P) {
    if (kind==='press_claim') {
      const state=cmd.args?.state;
      const s=typeof state==='number'?state:tables.states.index.get(state);
      Object.assign(packet,{state,diplomacy:!!D,owners:Array.from(w.states.nation),
        fiscalSeat:w.fiscal?.capital?.[w.states.nation[s]],pending:!!D?.claims?.some(x=>x.claimant===n),
        last:D?.claimWeek?.[n]===undefined?undefined:Number(D.claimWeek[n]),cooldown:TERRITORY.CLAIM_COOL});
    } else {
      m=movementById(w,cmd.args?.movement);
      if (m) Object.assign(packet,{owner:m.nation,typeId:m.typeId,active:m.action?.kind,
        press:PRESS_FACTOR[P.law[n*NLG+L.PRESS]],free:authorityOf(w,tables,n).free,cost:AUTHORITY_COST});
    }
  }
  const r=yield {phase:'movementOrders',packet};
  if (r.initialize) { D.claims??=[]; D.claimWeek??={}; }
  if (r.alert) { ctx.alert(r.alert); return; }
  if (r.off!=null) {
    P.eventsOff=r.off;
    if (r.off) {
      P.strikes=[];
      P.mods=[];
      composeOut(w,tables);
    }
  } else if (r.claim) {
    D.claims.push(r.claim);
    D.claimWeek[n]=r.claim.week;
  } else if (r.reason) {
    // Starting an action records its reason after installing it. Cancelling
    // records the old action's reason while it is still visible.
    if (r.action) m.action=r.action;
    ctx.reason?.(r.reason);
    if (!r.action) m.action=null;
  }
}
