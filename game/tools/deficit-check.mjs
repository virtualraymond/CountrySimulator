// Deficit check (18 Dec 2026): does trade reach every state short of a good that another state in reach could supply?
// Runs a new Aurelith game for N weeks (default 52) and, every 4 weeks, lists deficit cells: a state with an empty shelf
// of a tradeable good, buyers turned away, and a price at least 1.5 x its local base. A deficit is UNSERVED when some
// state in reach (legs.cheapestPaths for the good's class) has goods to spare (stock above 8 weeks of its own sales, or
// output above its sales) at a landed lower bound (source price in the deficit's money + cheapest freight) below the
// deficit's price, and no route with flow ships the good into it. Unserved deficits are trade bugs; the rest are scarcity
// or reach. Usage: node tools/deficit-check.mjs [weeks] [--free]   (--free: free-freight debug switch on)
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { goodFreight, cheapestPaths, CLS } from '../core/trade/legs.js';
import { fxRate, COMMANDS } from '../core/trade/tariffs.js';

const G = (p) => new URL(`../${p}`, import.meta.url);
const weeks = Number(process.argv.find((a) => /^\d+$/.test(a)) ?? 52);
const { tables, hash } = await loadTables([G('data/tables/'), G('data/aurelith/')]);
const sim = createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 });
const w = sim.world;
if (process.argv.includes('--free')) COMMANDS.debug_free_freight({ world: w, tables, alert() {} }, { kind: 'debug_free_freight', args: { on: true } });
const { nStates: nS, nGoods: nG } = w.dims, M = w.markets, nat = w.states.nation;
const { cls, bulk } = goodFreight(tables);
const sid = (s) => tables.states.rows[s].id, gid = (g) => tables.goods.rows[g].id;

function scan() {
  const made = new Float64Array(nS * nG);
  for (const b of w.buildings) for (const id in b.outAvg ?? {}) { const g = tables.goods.index.get(id); if (g !== undefined) made[b.state * nG + g] += b.outAvg[id]; }
  const into = new Set();
  for (const r of w.trade.routes) if (r.dst >= 0 && r.flow > 0.5) into.add(r.dst * nG + r.good);
  const paths = [];
  // national balance per (nation, good): its states' normal output less their own buyers' orders (markets.buyLocal)
  const nN = w.dims.nNations, bal = new Float64Array(nN * nG);
  for (let s = 0; s < nS; s++) for (let g = 0; g < nG; g++) bal[nat[s] * nG + g] += made[s * nG + g] - (M.buyLocal?.[s * nG + g] ?? 0);
  let deficits = 0, inSurplus = 0, importing = 0; const unserved = [], dry = [];
  for (let g = 0; g < nG; g++) {
    if (cls[g] > CLS.FINE) continue;
    for (let d = 0; d < nS; d++) {
      const k = d * nG + g;
      if (!(w.stocks.qty[k] < 1 && M.price[k] >= 1.5 * M.base[k] && M.demand[k] > 0.5)) continue;
      deficits++;
      const surplusNation = bal[nat[d] * nG + g] > 0;
      if (surplusNation) { inSurplus++; if (into.has(k)) importing++; else dry.push(`${sid(d)}:${gid(g)} p${M.price[k].toFixed(2)} nation balance +${bal[nat[d] * nG + g].toFixed(0)}/wk`); }
      if (into.has(k)) continue;
      const P = (paths[cls[g]] ??= cheapestPaths(w, tables, cls[g], 8));
      let best = null;
      for (let s = 0; s < nS; s++) {
        if (s === d || !(P.cost[s * nS + d] < Infinity)) continue;
        const ks = s * nG + g, sales = M.flowAvg[ks];
        const spare = Math.max(0, w.stocks.qty[ks] - 8 * sales) / 8 + Math.max(0, made[ks] - sales);
        if (spare < 1) continue;
        const lb = M.price[ks] * fxRate(w, nat[s], nat[d]) * 1.03 + bulk[g] * P.floor[s * nS + d];
        if (lb < M.price[k] && (!best || lb < best.lb)) best = { s, lb, spare };
      }
      if (best) unserved.push(`${sid(d)}:${gid(g)} p${M.price[k].toFixed(2)} <- ${sid(best.s)} landed>=${best.lb.toFixed(2)} spare${best.spare.toFixed(0)}/wk`);
    }
  }
  return { deficits, unserved, inSurplus, importing, dry };
}

const t0 = Date.now();
for (let k = 1; k <= weeks; k++) {
  runWeek(sim);
  if (k % 4 === 0 || k === weeks) {
    const { deficits, unserved, inSurplus, importing, dry } = scan();
    console.log(`week ${w.week}: deficits ${deficits} | in a nation with a positive balance ${inSurplus}, importing ${importing}, not ${dry.length} | unserved (cheaper spare source in reach) ${unserved.length}`);
    if (dry.length) console.log('   not importing: ' + dry.slice(0, 5).join('; '));
    if (unserved.length) console.log('   unserved: ' + unserved.slice(0, 5).join('; '));
  }
}
console.log(`done in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
