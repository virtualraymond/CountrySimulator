const [, , gameUrl, weeksArg] = process.argv;
const G = (p) => new URL(p, gameUrl).href;
const { loadTables } = await import(G('data/load.js'));
const { createSim, runWeek } = await import(G('core/tick.js'));
const { loadTables: _ } = await import(G('data/load.js'));
const { tables, hash } = await loadTables([new URL(G('data/tables/')), new URL(G('data/aurelith/'))]);
const sim = createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 });
const w = sim.world, S = w.dims.nStates, nG = w.dims.nGoods;
const CLSN = ['store', 'elite', 'hh', 'building', 'trader', 'site'];
const weeks = +weeksArg || 52;
const agg = new Map();
const observe = { ration(ctx, book) {
  if (book.isService) return;
  const id = tables.goods.rows[book.item].id;
  let a = agg.get(id); if (!a) agg.set(id, a = { n: 0, sell: 0, buy: new Float64Array(6), got: new Float64Array(6) });
  a.n++; a.sell += book.sellTotal;
  for (let b = 0; b < book.nBuy; b++) { a.buy[book.bCls[b]] += book.bQty[b]; a.got[book.bCls[b]] += book.bGot[b]; }
} };
// continent supply/demand per good, mean over the run (all states, rationed or not)
const sup = new Float64Array(nG), dem = new Float64Array(nG), ceil = new Float64Array(nG);
for (let k = 0; k < weeks; k++) {
  runWeek(sim, { observe });
  for (let s = 0; s < S; s++) for (let g = 0; g < nG; g++) { const i = s * nG + g; sup[g] += w.markets.supply[i] / weeks; dem[g] += w.markets.demand[i] / weeks; if (w.markets.price[i] >= 1.749 * w.markets.base[i]) ceil[g] += 1 / weeks; }
}
const f = (x) => x.toFixed(1).padStart(8);
console.log('good        ceilStates   supply   demand | rationed books: sell/wk ' + CLSN.map((c) => c.padStart(8)).join('') + '  (buy/wk)   site got%  bld got%');
const rows = tables.goods.rows.map((r, g) => ({ id: r.id, g })).filter((r) => ceil[r.g] >= 3).sort((a, b) => ceil[b.g] - ceil[a.g]);
for (const r of rows) { const a = agg.get(r.id) ?? { sell: 0, buy: new Float64Array(6), got: new Float64Array(6) };
  console.log(r.id.padEnd(12), f(ceil[r.g]), f(sup[r.g]), f(dem[r.g]), '|', f(a.sell / weeks), [...a.buy].map((v) => f(v / weeks)).join(''), f(100 * a.got[5] / (a.buy[5] || 1)), f(100 * a.got[3] / (a.buy[3] || 1))); }
