// Read-only timeline: runs the real start for N years and prints one continent row a year.
// usage: node collapse-run.mjs <gameDirFileUrl> <years>
const [, , gameUrl, yearsArg] = process.argv;
const G = (p) => new URL(p, gameUrl).href;
const { loadTables } = await import(G('data/load.js'));
const { createSim, runWeek } = await import(G('core/tick.js'));
const { openCap } = await import(G('core/state.js'));
const { solOf } = await import(G('core/people.js'));
const years = +yearsArg || 1;
let { tables, hash } = await loadTables([new URL(G('data/tables/')), new URL(G('data/aurelith/'))]);
if (process.argv.includes('--rich')) tables = (await import(G('tools/rich-map.mjs'))).richMap(tables);
{ const raw = process.argv.find((x) => x.startsWith('--raw=')); if (raw) tables = (await import(G('tools/rich-map.mjs'))).boostRaw(tables, +raw.slice(6)); }   // raw producers make k times their output   // 200 levels of every resource in every state
const sim = createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 });
const w = sim.world, S = w.dims.nStates, nG = w.dims.nGoods, P = w.pop.nP;
const gi = (id) => tables.goods.index.get(id);
const KEY = ['timber', 'tools', 'iron', 'coal', 'grain'].filter((g) => gi(g) !== undefined);
const flowColumns = [0, 1, 3, 4, 5, 6, 7]; // Slot 2 is reserved in each eight-column state row.
const acc = new Float64Array(8);
const f = (x, d = 0) => (Number.isFinite(x) ? x.toFixed(d) : 'NaN').padStart(7);
function row() {
  const n = w.pop.n, H = w.households;
  let heads = 0, co = 0, ha = 0, emp = 0, plot = 0, solHa = 0, haN = 0, lit = 0;
  for (let s = 0; s < S; s++) for (let p = 0; p < P; p++) {
    const g = s * P + p, N = n[g * 3] + n[g * 3 + 1] + n[g * 3 + 2];
    heads += N; if (p === 0) co += N; if (p === 3) { ha += N; solHa += N * solOf(w, g); haN += N; }
    emp += H.employed?.[g] ?? 0; plot += H.onPlot?.[g] ?? 0; lit += N * w.pop.lit[g];
  }
  let built = 0, cap = 0, open = 0, zero = 0, nb = 0;
  for (const b of w.buildings) { if (!(b.built > 0)) continue; nb++; built += b.built; cap += Math.max(0, b.capacity); open += openCap(b) * (b.run ?? 1); if (!(b.capacity > 0)) zero++; }
  const ceil = KEY.map((id) => { let c = 0; for (let s = 0; s < S; s++) { const i = s * nG + gi(id); if (w.markets.price[i] >= 1.749 * w.markets.base[i]) c++; } return c; });
  let stuck = 0; for (const st of w.sites ?? []) if (st && !st.done) stuck++;
  const y = 1836 + w.week / 52;
  console.log(f(y, 1), f(heads), f(co), f(ha), f(emp), f(plot), f(solHa / (haN || 1), 1), f(lit / heads, 2), '|', f(built), f(cap), f(open), f(zero), f(nb), f(stuck), '|', ceil.map((c) => String(c).padStart(2)).join(' '), '|', 'gdp', f((() => { let g = 0; const N = w.nations; for (let n = 0; n < w.dims.nNations; n++) g += (N.outputYear?.[n] ?? 0) * (N.par?.[n] ?? 1); return g; })()), '|',
    flowColumns.map((c) => f(acc[c])).join(''));
  acc.fill(0);
}
console.log('   year   heads cottagr   hands  employd  onPlot  solHand   lit |   built capacty openRun zeroCap   nBld   sites | ' + KEY.join(' ') + ' (states at ceiling) | born died in out emig immig ret (year sums)');
row();
const t0 = Date.now();
for (let wk = 0; wk < years * 52; wk++) {
  runWeek(sim);
  // flows.pop is zeroed at the next week's start: read the week's flows here
  const fl = w.flows.pop; for (let s = 0; s < S; s++) for (const c of flowColumns) acc[c] += fl[s * 8 + c];
  if ((wk + 1) % 52 === 0) row();
}
console.error('ms', Date.now() - t0);
