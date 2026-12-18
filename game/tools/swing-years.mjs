// Does the game settle by itself? Per year: mean weekly |dln p|, share of market-weeks rationed, peasant share, levels.
//   node tools/swing-years.mjs [years = 5]
import { pathToFileURL } from 'node:url';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { labourParams } from '../core/labour/params.js';
const here = new URL('../', import.meta.url), Y = +(process.argv[2] ?? 5);
const { tables, hash } = await loadTables([new URL('data/tables/', here), process.env.LON_START ? pathToFileURL(process.env.LON_START.replace(/[\\/]?$/, '/')) : new URL('data/aurelith/', here)]);
const sim = createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 });
const w = sim.world; w.politics.eventsOff = 1;
const LP = labourParams(tables), N = w.markets.price.length, prev = Float64Array.from(w.markets.price);
for (let y = 0; y < Y; y++) {
  let sw = 0, n = 0, rat = 0, mk = 0, idx = 0, ni = 0;
  for (let t = 0; t < 52; t++) {
    runWeek(sim);
    const m = w.markets;
    for (let i = 0; i < N; i++) {
      const p = m.price[i];
      if (m.demand[i] > 0 && p > 0 && prev[i] > 0) { sw += Math.abs(Math.log(p / prev[i])); n++; mk++; if (m.fill[i] < 0.999) rat++; idx += Math.log(p / m.base[i]); ni++; }
      prev[i] = p;
    }
  }
  let co = 0, all = 0, lv = 0;
  const H = w.households.heads, nP = LP.nP;
  for (let i = 0; i < H.length; i++) { all += H[i]; if (i % nP === LP.co) co += H[i]; }
  for (const b of w.buildings) if (!b.plot) lv += b.capacity;
  console.log(`year ${y + 1}: weekly swing ${(100 * sw / n).toFixed(2)}%  rationed market-weeks ${(100 * rat / mk).toFixed(0)}%  price level ${(Math.exp(idx / ni)).toFixed(2)} x base  peasants ${(100 * co / all).toFixed(0)}%  levels ${lv.toFixed(0)}`);
}
