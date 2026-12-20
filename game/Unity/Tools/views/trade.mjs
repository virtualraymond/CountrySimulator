import { OVERRIDE_WEEKS } from '../core/trade/tariffs.js';
import { embargoBarred } from '../core/politics/principles.js';

// Keep per-good totals exact on Earth while bounding the route detail payload.
export function trade(sim, n) {
  const { world:w, tables:t } = sim;
  if (!w.trade) return null;
  const nation = t.nations.rows[n].id;
  const own = s => s >= 0 && w.states.nation[s] === n;
  const regions = t.overseas_regions?.rows ?? [];
  const end = s => s < 0 ? regions[-1-s]?.name ?? regions[-1-s]?.id ?? 'Overseas' :
    t.states.rows[s]?.name ?? t.states.rows[s]?.id;
  const goods = t.goods.rows.map(row => ({good:row.id, imports:0, exports:0, internal:0, count:0,
    blocked:0, routes:[]}));
  const blocked = new Map();
  let count = 0, interrupted = 0;
  for (const r of w.trade.routes ?? []) {
    const from = own(r.src), to = own(r.dst);
    if (!from && !to) continue;
    const row = goods[r.good];
    const shipped = r.avg ?? 0;
    if (from && to) row.internal += shipped;
    else if (from) row.exports += shipped;
    else row.imports += shipped;
    count++;
    row.count++;
    if (r.blocked) {
      interrupted++;
      row.blocked++;
      if (!blocked.has(r.good) || (r.flow ?? 0) > (blocked.get(r.good).flow ?? 0)) blocked.set(r.good,r);
    }
    const routes = row.routes;
    const ahead = routes.findIndex(q => shipped > (q.avg ?? 0) ||
      (shipped === (q.avg ?? 0) && (r.flow ?? 0) > (q.flow ?? 0)));
    if (ahead >= 0) routes.splice(ahead,0,r);
    else if (routes.length < 3) routes.push(r);
    if (routes.length > 3) routes.pop();
  }
  goods.forEach((row,g) => {
    const b = blocked.get(g);
    if (b && !row.routes.includes(b)) row.routes.push(b);
    row.routes = row.routes.map(r => ({from:end(r.src), to:end(r.dst), shipped:r.avg ?? 0, asked:r.flow ?? 0,
      blocked:r.blocked || null, sea:!!r.sea}));
  });

  const par = w.nations.par?.[n] || 1;
  const overseas = w.continent?.overseas;
  const markets = !overseas ? [] : regions.map((region,k) => {
    const rows = [];
    for (let g=0;g<goods.length;g++) {
      const i = k*goods.length+g, side = overseas.side[i];
      if (!side) continue;
      const ring = side > 0 ? overseas.shipped : overseas.bought;
      let moved = 0;
      for (let j=0;j<52;j++) moved += ring[i*52+j];
      rows.push({good:goods[g].good, side:side > 0 ? 'Buys' : 'Sells', price:overseas.price[i]/par,
        normal:overseas.ref[i]/par, share:overseas.normal[i] > 0 ? moved/overseas.normal[i] : null,
        status:['normal','glut','thin','barter'][overseas.status?.[i] ?? 0] ?? 'normal'});
    }
    return {name:region.name ?? region.id, purse:overseas.purse[k]/par, goods:rows};
  });
  const pending = (sim.inbox ?? []).filter(c => c.kind === 'override');
  const embargoes = new Set((w.trade.exceptions ?? []).filter(x=>x.nation===nation && x.kind==='embargo').map(x=>x.good));
  let pendingCount = pending.filter(c=>c.nation === nation).length;
  for (const cmd of sim.inbox ?? []) {
    if (cmd.nation !== nation || cmd.kind !== 'tariffException') continue;
    pendingCount++;
    if (cmd.args.kind === 'embargo') embargoes.add(cmd.args.good);
    else embargoes.delete(cmd.args.good);
  }
  return {goods, count, interrupted, markets, weeks:OVERRIDE_WEEKS,
    income:w.nations.tariffWeek?.[n] ?? 0, subsidy:w.nations.subsidyWeek?.[n] ?? 0,
    orders:(w.trade.overrides ?? []).flatMap((o,i)=>o.nation === nation ? [{...o,index:i,left:o.until-w.week}] : []),
    // Cancellation uses the global array index. Other mutations can shift it.
    canCancel:pending.length === 0, pending:pendingCount,
    targets:t.nations.rows.filter((_,m)=>m!==n && !embargoBarred(w,n,m)).map(r=>r.id),
    embargoes:[...embargoes]
  };
}
