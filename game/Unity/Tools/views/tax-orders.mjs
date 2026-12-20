import { HOOKS } from '../core/hooks.js';
import { ensureLevies, stampOpen, STAMP } from '../core/fiscal/levies.js';
import { quarterOf, taxOpen } from '../core/fiscal/taxes.js';
import { TAX_IDS, BAND_IDS, LINE_IDS, N_LINE, N_BAND, N_TAX, TAX, LINE, RATE, FISCAL, DUTY_GOODS } from '../core/fiscal/consts.js';

export function* taxOrders(ctx,cmd) {
  const {world:w,tables}=ctx,f=w.fiscal,a=cmd.args??{},n=tables.nations.index.get(cmd.nation);
  const packet={kind:cmd.kind,nation:cmd.nation,fiscal:!!f,rate:a.rate};
  if (f && n!==undefined) {
    if (cmd.kind!=='set_spending') packet.quarter=quarterOf(w);
    switch (cmd.kind) {
      case 'set_tax_on':
      case 'set_tax': {
        const start=n*N_TAX;
        packet.tax=a.tax;
        packet.ids=TAX_IDS;
        packet.active=Array.from(f.on.subarray(start,start+N_TAX));
        if (cmd.kind==='set_tax_on') {
          packet.on=!!a.on;
          packet.passed=Array.from(f.passed.subarray(start,start+N_TAX));
          if (packet.on) packet.open=TAX_IDS.map((_,t)=>taxOpen(w,tables,n,t));
        } else Object.assign(packet,{band:a.band,bands:BAND_IDS,min:RATE.MIN,max:RATE.MAX,
          bandMin:RATE.BAND_MIN,bandMax:RATE.BAND_MAX});
        break;
      }
      case 'set_duty':
        Object.assign(packet,{good:a.good,goods:DUTY_GOODS,open:taxOpen(w,tables,n,TAX.DUTY),
          min:RATE.DUTY_MIN,max:RATE.DUTY_MAX});
        break;
      case 'set_spending':
        Object.assign(packet,{line:a.line,level:a.level,ids:LINE_IDS,relief:LINE.RELIEF,stateWorks:LINE.STATE_WORKS,
          step:w.nations.publicSpending[n],caps:FISCAL.CAP,forced:!!f.forced[n],forcedCap:FISCAL.FORCED_CAP});
        break;
      case 'set_stamp':
        Object.assign(packet,{stamp:a.kind,ids:STAMP.IDS,max:STAMP.MAX,open:STAMP.IDS.map((_,k)=>stampOpen(w,tables,n,k))});
        break;
    }
  }
  const r=yield {phase:'taxOrders',packet};
  // checkStamp migrates old levy data even when the order is rejected.
  if (r.levies) ensureLevies(w);
  if (r.alert) { ctx.alert(r.alert); return; }
  if (r.stamp!==undefined) {
    const i=r.n*STAMP.N+r.stamp;
    f.stampQ[i]=r.quarter;
    f.stamp[i]=r.rate;
  }
  if (r.line!==undefined) f.level[r.n*N_LINE+r.line]=r.level;
  if (r.tax===undefined) return;
  const i=r.n*N_TAX+r.tax;
  f.lastQ[i]=r.quarter;
  if (r.on!==undefined) {
    // The shared campaign hook observes the quarter before it emits a reason
    // or rejection. A campaign leaves the tax off until taxActPassed.
    if (r.campaign && HOOKS.budgetAct(ctx,r.n,r.tax)==='campaign') {
      ctx.alert(r.campaign);
      return;
    }
    f.on[i]=r.on;
    if (r.on && !f.passed[i]) { f.passed[i]=1; f.onWeek[i]=w.week; }
  } else if (r.good!==undefined) f.duty[r.n*w.dims.nGoods+r.good]=r.rate;
  else if (r.band!==undefined) f.band[r.n*N_BAND+r.band]=r.rate;
  else f.rate[i]=r.rate;
}
