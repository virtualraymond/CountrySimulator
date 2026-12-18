// What moves prices in markets that hold stock (18 Dec 2026, trader overshoot): drift against zigzag, and which buyers or
// suppliers change most from week to week, measured against the shelf.
//   node tools/swing-why.mjs [weeks]
// Price = a x (shelf / (normal flow x cover))^(-1/4), so a flow that changes by x% of the shelf moves the price about x/4 %.
import { pathToFileURL } from 'node:url';   // LON_START=<folder>: read the start tables from another folder
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
const here = new URL('../', import.meta.url);
const [W = 52] = process.argv.slice(2);
const { tables, hash } = await loadTables([new URL('data/tables/', here), process.env.LON_START ? pathToFileURL(process.env.LON_START.replace(/[\\/]?$/, '/')) : new URL('data/aurelith/', here)]);
const sim = createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 });
const w = sim.world; w.politics.eventsOff = 1;
const nG = tables.goods.rows.length, nS = tables.states.rows.length, N = nS * nG, gIdx = tables.goods.index;
const CL = ['', 'buildings (inputs)', 'households', 'owners', 'treasury', 'trade routes', 'building sites', ''], NC = CL.length;
const got = new Float64Array(N * NC), gotPrev = new Float64Array(N * NC), left = new Float64Array(N), leftPrev = new Float64Array(N);
const sold = new Float64Array(N), inPrev = new Float64Array(N), madePrev = new Float64Array(N), prevP = Float64Array.from(w.markets.price), prevBand = new Int8Array(N).fill(1);
const sum = new Float64Array(N), path = new Float64Array(N), kindOf = new Int8Array(N), cnt = new Float64Array(N);
const K = [0, 1].map(() => ({ n: 0, sw: 0, zig: 0, net: 0, lump: new Float64Array(NC), share: new Float64Array(NC), lumpMade: 0, lumpLand: 0, h1: 0, n1: 0, h2: 0, n2: 0, S: 0, sold: 0, norm: 0 }));
const lastD = new Float64Array(N), ratio = new Float64Array(N), ratioPrev = new Float64Array(N).fill(-1);
const EDGE = [0.05, 0.25, 0.5, 0.8, 1.25, 2, 4, 20], bins = [0, 1].map(() => EDGE.map(() => ({ n: 0, sw: 0 }))); let allSw = 0, allN = 0;
const observe = { book(ctx, book) {
  if (book.isService) return;
  const i = book.state * nG + book.item;
  for (let b = 0; b < book.nBuy; b++) got[i * NC + book.bType[b]] += book.bGot[b];
  left[i] = book.shelfLeft; sold[i] = book.soldTotal; ratio[i] = book.normalTotal > 0 ? book.shelfLeft / (book.normalTotal * book.cover) : -1;
} };
for (let t = 0; t < +W; t++) {
  got.fill(0); left.fill(0); sold.fill(0);
  runWeek(sim, { observe });
  const m = w.markets, loc = new Float64Array(N);
  for (const b of w.buildings) for (const id in b.outAvg) { const g = gIdx.get(id); if (g !== undefined && b.outAvg[id] > 0) loc[b.state * nG + g] += b.outAvg[id]; }
  for (let i = 0; i < N; i++) {
    const p = m.price[i], made = w.flows.made[i], inn = left[i] - leftPrev[i] + sold[i];
    const ok = t >= 5 && m.demand[i] > 0 && p > 0 && prevP[i] > 0 && m.band[i] !== 1 && prevBand[i] !== 1 && leftPrev[i] > 0;
    if (ok) {
      const k = loc[i] > 0.05 * m.flowAvg[i] ? 0 : 1, X = K[k], d = Math.log(p / prevP[i]), S = leftPrev[i];
      { const r = ratioPrev[i]; let b = 0; while (b < EDGE.length - 1 && r > EDGE[b]) b++; bins[k][b].n++; bins[k][b].sw += Math.abs(d); allSw += Math.abs(d); allN++; }
      kindOf[i] = k; X.n++; X.sw += Math.abs(d); sum[i] += d; path[i] += Math.abs(d); cnt[i]++;
      if (d * lastD[i] < 0) X.zig += Math.abs(d);
      lastD[i] = d;
      X.net += Math.abs(inn - sold[i]); X.S += S; X.sold += sold[i]; X.norm += m.flowAvg[i];
      let all = 0; for (let c = 1; c < NC; c++) all += got[i * NC + c];
      for (let c = 1; c < NC; c++) { X.lump[c] += Math.abs(got[i * NC + c] - gotPrev[i * NC + c]); if (all > 0) X.share[c] += got[i * NC + c] / all; }
      X.lumpMade += Math.abs(made - madePrev[i]); X.lumpLand += Math.abs((inn - made) - (inPrev[i] - madePrev[i]));
      if (t < 28) { X.h1 += Math.abs(d); X.n1++; } else { X.h2 += Math.abs(d); X.n2++; }
    }
    ratioPrev[i] = ratio[i]; prevP[i] = p; prevBand[i] = m.band[i]; leftPrev[i] = left[i]; inPrev[i] = inn; madePrev[i] = made;
    for (let c = 1; c < NC; c++) gotPrev[i * NC + c] = got[i * NC + c];
  }
}
const pc = (x) => (100 * x).toFixed(2) + '%';
['state makes the good', 'imports all of it'].forEach((name, k) => {
  const X = K[k];
  let drift = 0, pth = 0; for (let i = 0; i < N; i++) if (cnt[i] > 0 && kindOf[i] === k) { drift += Math.abs(sum[i]); pth += path[i]; }
  console.log(`${name}, shelf not empty: ${X.n} market-weeks, mean weekly swing ${pc(X.sw / X.n)} (weeks 6-28 ${pc(X.h1 / X.n1)}, weeks 29-${W} ${pc(X.h2 / X.n2)})`);
  console.log(`  drift (each market's net move over the year) ${(100 * drift / pth).toFixed(0)}% of the path; swing in weeks that reverse the week before ${(100 * X.zig / X.sw).toFixed(0)}%`);
  console.log(`  all shelves hold ${(X.S / X.sold).toFixed(1)} weeks of sales (${(X.S / X.norm).toFixed(1)} of normal sales); sum |in - out| / sum of shelves ${pc(X.net / X.S)} a week`);
  console.log('  week-to-week change of each flow / shelf (-> price = a quarter of it), and its share of purchases:');
  for (let c = 1; c < NC; c++) if (CL[c] && X.lump[c] > 0) console.log(`    ${CL[c].padEnd(20)} ${pc(X.lump[c] / X.S)}  share ${(100 * X.share[c] / X.n).toFixed(0)}%`);
  console.log(`    ${'output made'.padEnd(20)} ${pc(X.lumpMade / X.S)}`);
  console.log(`    ${'landed and other in'.padEnd(20)} ${pc(X.lumpLand / X.S)}`);
});
console.log('by how full the shelves were the week before (shelf / normal cover): share of stocked market-weeks, mean swing, share of their swing');
['makes', 'imports'].forEach((name, k) => bins[k].forEach((b, j) => { if (b.n) console.log(`  ${name.padEnd(8)} up to ${String(EDGE[j]).padEnd(5)} ${(100 * b.n / allN).toFixed(1).padStart(5)}%  ${pc(b.sw / b.n)}  ${(100 * b.sw / allSw).toFixed(1)}%`); }));
