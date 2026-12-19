// One AI year, all states. A market-week is one state and one stored good with posted orders.
// node tools/who-buys.mjs --audit   (seed 1, normal harvests, all ledger checks)
import { runScenarioSpec } from './scenario.js';
import { HOLDER } from '../core/money.js';
import { bandOf } from '../core/market/clearing.js';
import { labourParams } from '../core/labour/params.js';

import { watchBuilds, stopWatchingBuilds } from '../core/finance/buildAudit.js';
import { levelsOfBuilding } from '../core/finance/shares.js';

if (process.argv[2] === '--investment') await investment();
else if (process.argv[2] === '--audit') await audit();
else await summary();

async function summary() {
  const [, , gameUrl, weeksArg] = process.argv;
  const G = (p) => new URL(p, gameUrl).href;
  const { loadTables } = await import(G('data/load.js'));
  const { createSim, runWeek } = await import(G('core/tick.js'));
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

}

async function audit() {
  const byGood = new Map(), byNation = new Map(), byBuyer = new Map();
  const totals = { active: 0, short: 0, exportOnly: 0, noStock: 0, household: 0, industry: 0, public: 0, sites: 0, stores: 0, seedOnly: 0 };
  let groups = 0, falseHunger = 0, oldFed = 0, fed = 0, heads = 0, extraSpend = 0, paid = 0, staleFill = 0;
  function row(map, id) {
    if (!map.has(id)) map.set(id, { active: 0, short: 0, empty: 0, exportOnly: 0, hh: 0, hhGot: 0, other: 0, otherGot: 0 });
    return map.get(id);
  }
  function onBook({ world: w, tables }, b) {
    const good = tables.goods.rows[b.item];
    if (b.isService || good.spoil === 'Never stored' || !b.nBuy) return;
    const m = w.markets, i = b.state * w.dims.nGoods + b.item;
    const r = row(byGood, good.id), n = row(byNation, tables.nations.rows[w.states.nation[b.state]].id);
    const short = bandOf(b, b.cover, m.base[i]) === 1;
    const missing = { household: 0, industry: 0, public: 0, sites: 0, stores: 0 };
    let seed = 0, exports = 0, eligible = 0;
    for (let j = 0; j < b.nBuy; j++) {
      const type = b.bType[j], q = b.bQty[j], bid = b.bBid[j], got = b.bGot[j];
      const hh = type === HOLDER.HOUSEHOLDS;
      const want = bid >= b.pStar ? q : hh ? q * bid / b.pStar : 0;
      const left = Math.max(0, want - got);
      if (type === HOLDER.TRADER) {
        exports += left;
        seed += Math.min(left, w.trade.routes[b.bTag[j]]?.seedFlow ?? 0);
        continue;
      }
      eligible += want;
      const bd = type === HOLDER.BUILDING ? w.buildings[b.bId[j]] : null;
      const key = hh ? 'household' : bd ? (b.bTag[j] <= -3 ? 'public' : 'industry') : type === HOLDER.SITE ? 'sites' : 'stores';
      missing[key] += left;
      const label = bd?.type ?? key;
      if (!byBuyer.has(label)) byBuyer.set(label, { want: 0, got: 0 });
      const buyer = byBuyer.get(label);
      // Common 1836 base values, so a ton of grain is not added to a ship.
      buyer.want += want * good.basePrice; buyer.got += got * good.basePrice;
      if (hh) { r.hh += want; r.hhGot += got; }
      else { r.other += want; r.otherGot += got; }
    }
    const local = Object.values(missing).reduce((a, v) => a + v, 0);
    const tol = 1e-8 * Math.max(1, b.buyTotal);
    if (Math.abs(local - m.localWait[i]) > tol || Math.abs(eligible - m.localWanted[i]) > tol ||
        Math.abs(b.buyTotal - b.soldTotal - local - exports - m.budgetGap[i] - m.bidGap[i]) > tol)
      throw Error('Unreconciled order book ' + good.id + ' state ' + b.state);
    if (eligible > 0 && local <= 1e-10 && m.fill[i] < 0.99) staleFill++;
    for (const v of [r, n, totals]) {
      v.active++;
      if (!short) continue;
      v.short++;
      if (local <= 1e-12) v.exportOnly++;
    }
    if (!short) return;
    if (b.sellTotal === 0) { r.empty++; totals.noStock++; }
    if (local <= 1e-12 && seed > 0 && exports - seed <= 1e-10) totals.seedOnly++;
    for (const k of Object.keys(missing)) if (missing[k] > 1e-12) totals[k]++;
  }
  function onWeek({ sim }, out) {
    const { world: w, tables } = sim, H = w.households, sc = out.scratch.hh;
    const N = labourParams(tables).needs, nG = w.dims.nGoods;
    const uses = new Uint8Array(nG);
    for (const need of N.list) for (const it of need.items) if (it.kind === 'good') uses[it.idx]++;
    const food = N.list[N.staple].items.filter(it => it.kind === 'good');
    for (let G = 0; G < H.heads.length; G++) {
      const size = H.heads[G];
      if (!(size > 0)) continue;
      let plan = 0, got = 0;
      for (const it of food) { plan += sc.qG[G * nG + it.idx]; got += sc.got[G * nG + it.idx]; }
      const need = Math.max(plan, sc.stapleNeed[G]), old = need > 0 ? Math.min(1, got / need) : 1;
      const required = Math.max(sc.stapleQ[G], sc.stapleNeed[G]);
      const now = required > 0 ? Math.min(1, sc.stapleGot[G] / required) : 1;
      groups++;
      if (old < 1 - 1e-7 && now >= 1 - 1e-7) falseHunger++;
      heads += size; oldFed += size * old; fed += size * now;
    }
    let sum = 0, once = 0;
    for (let i = 0; i < H.buyG.length; i++) {
      const v = H.buyG[i], k = uses[i % nG];
      if (!k) continue;
      once += v;
      const s = Math.floor(i / nG / (H.heads.length / w.dims.nStates));
      const base = w.markets.base[s * nG + i % nG];
      const amount = v * tables.goods.rows[i % nG].basePrice / base;
      extraSpend += (k - 1) * amount; paid += amount;
    }
    for (const v of H.needSpend) sum += v;
    if (Math.abs(sum - once) > 1e-7 * Math.max(1, once)) throw Error('Spending assigned to needs differs from household payments');
  }
  await auditYear({ onBook, onWeek });
  const pct = (a,b) => b > 0 ? +(100 * a / b).toFixed(3) : null;
  console.log(JSON.stringify({ ...totals, groups, falseHunger, previousFedPct: pct(oldFed, heads), fedPct: pct(fed, heads),
    excessForecastSpendingPct: pct(extraSpend, paid), fullySuppliedLocalWithRawFillBelow99: staleFill }));
  console.log('Good  active  short  emptyShort  exportOnlyShort  householdsFilled%  otherLocalFilled%');
  for (const [id, a] of [...byGood].sort((a,b) => b[1].short - a[1].short))
    console.log(id, a.active, a.short, a.empty, a.exportOnly, pct(a.hhGot, a.hh), pct(a.otherGot, a.other));
  console.log('Nation: active / short / export-only shortages');
  for (const [id, a] of byNation) console.log(id, a.active, a.short, a.exportOnly);
  console.log('Eligible orders filled by buyer at base values (%)');
  for (const [id, a] of byBuyer) if (a.want > 0) console.log(id, pct(a.got, a.want));
}

async function auditYear(hooks) {
  const run = await runScenarioSpec({ map: '../data/aurelith', tables: 'data/tables', seed: 1, years: 1, ledger: 'all',
    start: { ai: { nations: 'all' } }, print: { every: 'monthly', fields: [], ledger: false }, expect: ['ledger.breaks == 0'] }, hooks);
  if (!run.pass || run.sim.world.week !== 52) throw Error(run.error || run.text.slice(-1000));
}

// node tools/who-buys.mjs --investment
async function investment() {
  const rounds = [], projects = [], mineRejections = {}, byType = {};
  const goods = ['tea', 'timber', 'iron', 'coal', 'copper', 'gold', 'silver'];
  const quarters = Array.from({ length: 4 }, () => Object.fromEntries(goods.map(g => [g, { wanted: 0, wait: 0, made: 0 }])));
  const count = (obj, key) => { obj[key] = (obj[key] ?? 0) + 1; };
  let rows, indices;
  function onStart({ sim }) {
    rows = watchBuilds(sim.world);
    indices = goods.map(g => sim.tables.goods.rows.findIndex(x => x.id === g));
    if (indices.includes(-1)) throw Error('Missing investment audit good');
  }
  function onWeek({ sim: { world: w, tables } }) {
    const quarter = quarters[Math.floor((w.week - 1) / 13)];
    goods.forEach((g, j) => {
      const q = quarter[g];
      for (let i = indices[j]; i < w.markets.localWanted.length; i += w.dims.nGoods) {
        q.wanted += w.markets.localWanted[i];
        q.wait += w.markets.localWait[i];
        q.made += w.flows.made[i];
      }
    });
    const owners = rows.splice(0).filter(r => r.source === 'owners');
    const starts = {};
    if (owners.length) rounds.push({ week: w.week, starts });
    for (const r of owners) {
      const rationed = new Set(r.caps.filter(c => c.rationed).map(c => c.state + '/' + c.good));
      for (const d of [...r.excluded, ...r.decisions]) {
        if (!d.selected) {
          if (d.type.endsWith('mine') && (d.goods ?? [d.good]).some(g => rationed.has(d.state + '/' + g)))
            count(mineRejections[d.type] ??= {}, d.why);
          continue;
        }
        count(starts, d.type);
        // Year-end compaction invalidates the new site's numeric index.
        const site = w.week < 52 ? w.sites[d.site] : null;
        projects.push({ d, site, weeks: 0, profit: 0, missing: !site ? 'untracked' :
          site.type !== d.type || tables.states.rows[site.state].id !== d.state ||
          !(d.cost > 0) || !Number.isFinite(d.raw) ? 'ambiguous' : null });
      }
    }
    for (const p of projects) {
      if (p.missing || p.weeks === 13) continue;
      const { site, building } = p;
      if (!building && (site.bOpen == null || site.bOpen < 0)) continue;
      const b = building ?? w.buildings[site.bOpen];
      if (!b || b.type !== site.type || b.state !== site.state || b.closed || b.into != null ||
          (building && (!w.buildings.includes(b) || !Number.isFinite(b.acct?.profit) || !(p.levels > 0)))) {
        p.missing = 'ambiguous';
        continue;
      }
      // First level opens after production. Joined levels share the live building's earnings.
      if (building) {
        p.profit += b.acct.profit / p.levels;
        p.weeks++;
      }
      p.building = b;
      p.levels = levelsOfBuilding(b);
    }
    if (w.week === 52) stopWatchingBuilds(w);
  }
  await auditYear({ onStart, onWeek });
  for (const { d, missing, weeks, profit, building } of projects) {
    const t = byType[d.type] ??= { starts: 0, paired: 0, raw: 0, observed: 0, missing: {} };
    t.starts++;
    if (weeks < 13) count(t.missing, missing ?? (building ? 'under13' : 'unopened'));
    else {
      t.paired++;
      t.raw += d.raw;
      t.observed += 4 * profit / d.cost;
    }
  }
  for (const t of Object.values(byType)) for (const k of ['raw', 'observed'])
    t[k] = t.paired ? +(t[k] / t.paired).toFixed(4) : null;
  for (const quarter of quarters) for (const q of Object.values(quarter)) {
    q.fillPct = q.wanted ? +(100 * (1 - q.wait / q.wanted)).toFixed(2) : null;
    for (const k of ['wanted', 'wait', 'made']) q[k] = +q[k].toFixed(2);
  }
  console.log(JSON.stringify({ ledger: 'passed', starts: projects.length, rounds, byType, mineRejections, quarters }));
  if (rounds.length !== 12) throw Error('Expected 12 private decision rounds');
}
