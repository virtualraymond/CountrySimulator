// One-year check of the stock market (18 Dec 2026): weekly price swing across all state markets, shortages, and a trace.
//   node tools/stock-check.mjs [weeks] [state] [good]
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
const here = new URL('../', import.meta.url);
const [W = 52, ST = 'elelard', GD = 'iron'] = process.argv.slice(2);
const { tables, hash } = await loadTables([new URL('data/tables/', here), new URL('data/aurelith/', here)]);
const sim = createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 });
const w = sim.world; w.politics.eventsOff = 1;
const nG = tables.goods.rows.length, nS = tables.states.rows.length;
const sI = tables.states.rows.findIndex((r) => r.id.toLowerCase().includes(ST)), gI = tables.goods.index.get(GD);
const prev = Float64Array.from(w.markets.price);
const sw = new Float64Array(nS * nG), cnt = new Float64Array(nS * nG), rat = new Float64Array(nS * nG);
let tot = 0, n = 0;
for (let t = 0; t < +W; t++) {
  runWeek(sim);
  const m = w.markets;
  for (let i = 0; i < nS * nG; i++) {
    if (!(m.demand[i] > 0) || !(prev[i] > 0) || !(m.price[i] > 0)) { prev[i] = m.price[i]; continue; }
    const d = Math.abs(Math.log(m.price[i] / prev[i]));
    if (t >= 4) { sw[i] += d; cnt[i]++; tot += d; n++; }
    if (m.band[i] === 1) rat[i]++;
    prev[i] = m.price[i];
  }
  const i = sI * nG + gI;
  let held = 0; for (const b of w.buildings) if (b.state === sI) held += b.held?.[GD] ?? 0;
  let th = 0; for (let k = 0; k < w.trade.held.length / (nS * nG); k++) th += w.trade.held[(k * nS + sI) * nG + gI];
  if (t < 30 || t % 4 === 3) console.log(`wk${t + 1} p ${m.price[i].toFixed(2)} pe ${m.pe[i].toFixed(2)} base ${m.base[i].toFixed(2)} band ${m.band[i]} held ${held.toFixed(1)} trHeld ${th.toFixed(1)} supply ${m.supply[i].toFixed(1)} demand ${m.demand[i].toFixed(1)} fill ${m.fill[i].toFixed(2)} flowAvg ${m.flowAvg[i].toFixed(1)}`);
}
console.log(`mean weekly |dln p| over traded state markets (weeks 5-${W}): ${(100 * tot / n).toFixed(2)}%`);
const byGood = tables.goods.rows.map((r, g) => { let a = 0, c = 0, r1 = 0; for (let s = 0; s < nS; s++) { a += sw[s * nG + g]; c += cnt[s * nG + g]; r1 += rat[s * nG + g]; } return [r.id, c ? 100 * a / c : 0, r1]; }).filter((x) => x[1] > 0).sort((a, b) => b[1] - a[1]);
console.log('worst goods (swing %, rationed state-weeks):', byGood.slice(0, 12).map((x) => `${x[0]} ${x[1].toFixed(1)}% r${x[2]}`).join(', '));
