// Read-only full yearly log: runs the real start for N years and writes one JSON line a year with everything the
// balancing questions keep asking for, so they are answered from the file instead of a new run.
//   node tools/full-log.mjs <gameDirFileUrl> <years> <outFile.jsonl> [--raw=k] [--rich]
// A line: { year, totals, wages, types: { <building type>: {...} }, goods: { <good>: {...} }, services, sites, homespun: { made, sold, revenue } (the plots' cottage fabric, a year's sum) }.
//   types:  buildings, levels (capacity), built, jobs (at full staff), filled, pausedEmpty (empty jobs in a building in a
//           hiring pause), lowMarginEmpty (empty jobs, margin under 15%, no pause), margin (mean, clamped -2..1), losing
//           (share of staffed buildings), and year sums: made, sold, revenue, wages, inputs, layoffs, rises, falls.
//   services: made / wanted (the last week), price (mean of price / base), shortStates (wanted over 1.1 x made).
//   goods:  made / wanted (market, the last week), price (mean of price / base over states), dear (states >= 1.5x), cheap
//           (<= 0.8x), routes, carried (a week), freightShort (routes under 90% freight), losingRoutes, freightUnit (mean),
//           buyers: { <building type>: [wanted, got] } weekly means over the year from each building's recipe x capacity x
//           run x staffing (got = x last fill); what the market wanted beyond that is households, sites and exports.
const [, , gameUrl, yearsArg, outFile] = process.argv;
import fs from 'node:fs';
const G = (p) => new URL(p, gameUrl).href;
const { loadTables } = await import(G('data/load.js'));
const { createSim, runWeek } = await import(G('core/tick.js'));
const { solOf } = await import(G('core/people.js'));
const LM = await import(G('core/labour/market.js'));
const { labourParams, P10 } = await import(G('core/labour/params.js'));
const { recipeOf } = await import(G('core/production.js'));
let { tables, hash } = await loadTables([new URL(G('data/tables/')), new URL(G('data/aurelith/'))]);
if (process.argv.includes('--rich')) tables = (await import(G('tools/rich-map.mjs'))).richMap(tables);
{ const raw = process.argv.find((x) => x.startsWith('--raw=')); if (raw) tables = (await import(G('tools/rich-map.mjs'))).boostRaw(tables, +raw.slice(6)); }
const sim = createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 });
const w = sim.world, nS = w.dims.nStates, nG = w.dims.nGoods, nK = w.services.band.length / w.dims.nStates, nP = w.pop.nP, LP = labourParams(tables);
const goodId = (i) => tables.goods.rows[i].id, r2 = (x) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : null);
const profs = tables.professions.rows.map((p) => p.id);
let Y = {}, B = {}, weeks = 0;                       // year sums per type; buyers per good per type
let H0 = { made: 0, sold: 0, revenue: 0 };                // homespun: the plots' cottage fabric (plots are not in `types`)
const typ = (t) => (Y[t] ??= { made: 0, sold: 0, revenue: 0, wages: 0, inputs: 0, layoffs: 0, rises: 0, falls: 0, floors: 0 });
const byId = new Map();
function week() {
  const r = runWeek(sim); weeks++;
  byId.clear(); for (const bd of w.buildings) byId.set(bd.id, bd);
  for (const x of r.reasons ?? []) {
    if (x.kind !== 'fire' && x.kind !== 'wage') continue;
    const bd = byId.get(x.actor?.id); if (!bd) continue; const y = typ(bd.type);
    if (x.kind === 'fire') y.layoffs++; else if (x.act === 'rise') y.rises++; else if (x.act === 'fall') y.falls++; else if (x.act === 'floor') y.floors++;
  }
  for (const bd of w.buildings) {
    if (bd.plot) { H0.made += bd.acct.madeF ?? 0; H0.sold += bd.acct.soldFab ?? 0; H0.revenue += bd.acct.revFab ?? 0; continue; }
    if (bd.closed || !(bd.capacity > 0)) continue;
    const y = typ(bd.type), a = bd.acct;
    y.made += a.made; y.sold += a.sold; y.revenue += a.revenue; y.wages += a.wages; y.inputs += a.inputs;
    const lines = LM.linesOf(tables, LP, bd); let f = 0, e = 0;
    for (let l = 0; l < lines.length; l++) { f += lines[l].perCap * bd.capacity; e += bd.emp?.[l] ?? 0; }
    const staff = f > 0 ? Math.min(1, e / f) : 1, rec = recipeOf(tables, bd);
    for (let i = 0; i < rec.inputs.length; i++) {
      const it = rec.inputs[i]; if (it.item.kind !== 'good') continue;
      const want = it.perCap * bd.capacity * (bd.run ?? 1) * staff, g = goodId(it.item.idx);
      const z = ((B[g] ??= {})[bd.type] ??= [0, 0]); z[0] += want; z[1] += want * (bd.inFill?.[i] ?? 1);
    }
  }
}
function snapshot() {
  const H = w.households, n = w.pop.n; let heads = 0, peasants = 0, emp = 0, plot = 0, solHa = 0, haN = 0;
  for (let s = 0; s < nS; s++) for (let p = 0; p < nP; p++) { const g = s * nP + p, N = n[g * 3] + n[g * 3 + 1] + n[g * 3 + 2];
    heads += N; if (p === 0) peasants += N; if (p === 3) { solHa += N * solOf(w, g); haN += N; } emp += H.employed?.[g] ?? 0; plot += H.onPlot?.[g] ?? 0; }
  let gdp = 0; for (let k = 0; k < w.dims.nNations; k++) gdp += (w.nations.outputYear?.[k] ?? 0) * (w.nations.par?.[k] ?? 1);
  const wages = {}; for (let p = 0; p < nP; p++) { let a = 0, k = 0; for (let s = 0; s < nS; s++) { const v = w.labour.wage[s * nP + p]; if (v > 0) { a += v; k++; } } if (k) wages[profs[p]] = r2(a / k); }
  const types = {};
  for (let b = 0; b < w.buildings.length; b++) { const bd = w.buildings[b]; if (bd.plot || bd.closed) continue;
    const t = (types[bd.type] ??= { buildings: 0, levels: 0, built: 0, jobs: 0, filled: 0, pausedEmpty: 0, lowMarginEmpty: 0, margin: 0, losing: 0, staffed: 0 });
    t.buildings++; t.levels += Math.max(0, bd.capacity); t.built += bd.built ?? 0; if (!(bd.capacity > 0)) continue;
    const lines = LM.linesOf(tables, LP, bd); let f = 0, e = 0; for (let l = 0; l < lines.length; l++) { f += lines[l].perCap * bd.capacity; e += bd.emp?.[l] ?? 0; }
    t.jobs += f; t.filled += e; const sig = LM.signals(w, tables, b), empty = Math.max(0, f - e);
    if (bd.hireWait > 0) t.pausedEmpty += empty; else if (sig.m < P10.M_HIRE) t.lowMarginEmpty += empty;
    if (e > 0) { t.staffed++; t.margin += Math.max(-2, Math.min(1, sig.m)); if (sig.m < 0) t.losing++; } }
  for (const [id, t] of Object.entries(types)) { t.margin = r2(t.staffed ? t.margin / t.staffed : null); t.losing = r2(t.staffed ? t.losing / t.staffed : null); delete t.staffed;
    for (const k of ['levels', 'built', 'jobs', 'filled', 'pausedEmpty', 'lowMarginEmpty']) t[k] = r2(t[k]); const y = Y[id]; if (y) for (const k of Object.keys(y)) t[k] = r2(y[k]); }
  const goods = {}, R = w.trade?.routes ?? [];
  const fillMin = (r) => { const f = Array.from(r.fill ?? []).filter(Number.isFinite); return f.length ? Math.min(...f) : 1; };
  for (let g = 0; g < nG; g++) { let made = 0, wanted = 0, rel = 0, k = 0, dear = 0, cheap = 0;
    for (let s = 0; s < nS; s++) { const i = s * nG + g; made += w.markets.supply[i]; wanted += w.markets.demand[i]; const b = w.markets.base[i]; if (!(b > 0)) continue; const x = w.markets.price[i] / b; rel += x; k++; if (x >= 1.5) dear++; else if (x <= 0.8) cheap++; }
    const rs = R.filter((r) => r.good === g); let carried = 0, fu = 0; for (const r of rs) { carried += r.flow ?? 0; fu += r.freightUnit ?? 0; }
    const buyers = {}; for (const [t, z] of Object.entries(B[goodId(g)] ?? {})) buyers[t] = [r2(z[0] / weeks), r2(z[1] / weeks)];
    goods[goodId(g)] = { made: r2(made), wanted: r2(wanted), price: r2(k ? rel / k : null), dear, cheap, routes: rs.length, carried: r2(carried),
      freightShort: rs.filter((r) => fillMin(r) < 0.9).length, losingRoutes: rs.filter((r) => (r.margin ?? 0) < 0).length, freightUnit: r2(rs.length ? fu / rs.length : null), buyers }; }
  const services = {}; for (let k = 0; k < nK; k++) { let sup = 0, dem = 0, rel = 0, n = 0, shortStates = 0; for (let s = 0; s < nS; s++) { const i = s * nK + k; sup += w.services.supply[i]; dem += w.services.demand[i]; if (w.services.demand[i] > w.services.supply[i] * 1.1 + 1e-6) shortStates++; const b = w.services.base?.[i]; if (b > 0) { rel += w.services.price[i] / b; n++; } } services[tables.services?.rows?.[k]?.id ?? k] = { made: r2(sup), wanted: r2(dem), price: r2(n ? rel / n : null), shortStates }; }
  const sites = {}; for (const st of w.sites ?? []) { if (!st || st.done) continue; const t = st.type ?? st.building ?? st.spec?.type ?? 'site'; const x = (sites[t] ??= { open: 0, foreclosed: 0 }); x.open++; if (st.foreclosed) x.foreclosed++; }
  const line = { year: 1836 + w.week / 52, totals: { people: r2(heads), peasants: r2(peasants), employed: r2(emp), onPlots: r2(plot), gdp: r2(gdp), laborerSoL: r2(solHa / (haN || 1)) }, wages, types, goods, services, sites, homespun: { made: r2(H0.made), sold: r2(H0.sold), revenue: r2(H0.revenue) } };
  fs.appendFileSync(outFile, JSON.stringify(line) + '\n');
  const c = types.construction ?? {}, ib = goods.iron?.buyers ?? {};
  console.log(`${line.year} people ${line.totals.people} peasants ${line.totals.peasants} employed ${line.totals.employed} gdp ${line.totals.gdp} | construction levels ${c.levels} jobs ${c.filled}/${c.jobs} | iron made ${goods.iron?.made} wanted ${goods.iron?.wanted}, by: ${Object.entries(ib).map(([t, z]) => t + ' ' + z[0]).join(', ')}`);
  H0 = { made: 0, sold: 0, revenue: 0 }; Y = {}; B = {}; weeks = 0;
}
fs.writeFileSync(outFile, '');
snapshot();
for (let i = 0; i < (+yearsArg || 1) * 52; i++) { week(); if ((i + 1) % 52 === 0) snapshot(); }
