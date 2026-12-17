// Phase 1 measures (build_plan s.2 Phase 1 checks). Enabled per scenario with a "measure" block:
//   "measure": {
//     "settle": { "afterYears": 5 },                        // every price within a band of its settled level
//     "shock":  { "state": "t5_a1", "good": "grain", "start": 312, "end": 364 },   // weeks (absolute)
//     "ration": true                                       // check each rationing against its law's order
//   }
// Read-only: everything here looks at the world after each week (and at order books through runWeek's
// observe.ration hook); nothing changes the simulation. No engine-dependent maths.

import { HOLDER } from '../../core/money.js';
import { ECON } from '../../core/state.js';
import { CLS, PLAN_DEFAULT, isStapleOrFuel } from '../../core/market/rationing.js';
import { PRICE } from '../../core/market/clearing.js';
import { listServices } from '../../core/state.js';

const EPS = 1e-9;

/**
 * Settle: yearly average of every price (goods per state, services per state). The settled level of a cell is
 * its average over the LAST year of the run; price.settle.maxDev = the largest |year average / settled - 1|
 * over every cell and every year after `afterYears`. Cells with no trade at all in the run are left out
 * (a price that never cleared is not a market).
 */
function settleMeasure(sim, cfg) {
  const { world, tables } = sim;
  const nG = world.dims.nGoods, nS = world.dims.nStates;
  const svc = listServices(tables), nK = svc.length;
  const nCell = nS * nG + nS * nK;
  const label = (i) => (i < nS * nG
    ? `${tables.states.rows[Math.floor(i / nG)].id} ${tables.goods.rows[i % nG].id}`
    : `${tables.states.rows[Math.floor((i - nS * nG) / nK)].id} ${svc[(i - nS * nG) % nK].id}`);
  const years = []; let acc = new Float64Array(nCell), weeks = 0;
  const traded = new Uint8Array(nCell);
  return {
    week() {
      const p = world.markets.price, sp = world.services.price;
      for (let i = 0; i < nS * nG; i++) {
        acc[i] += p[i];
        if (world.markets.demand[i] > 0 && world.markets.supply[i] > 0) traded[i] = 1;
      }
      for (let i = 0; i < nS * nK; i++) {
        acc[nS * nG + i] += sp[i];
        if (world.services.demand[i] > 0 && world.services.supply[i] > 0) traded[nS * nG + i] = 1;
      }
      weeks++;
    },
    yearEnd(year) {
      years.push({ year, avg: acc.map((x) => x / weeks) });
      acc = new Float64Array(nCell); weeks = 0;
    },
    summary() {
      const after = cfg.afterYears ?? 5;
      if (years.length <= after) return { 'price.settle.maxDev': null, 'price.settle.worst': null };
      const last = years.at(-1).avg;
      let worst = 0, where = 'none', cells = 0;
      for (let i = 0; i < nCell; i++) {
        if (!traded[i] || !(last[i] > 0)) continue;
        cells++;
        for (let y = after; y < years.length; y++) {
          const d = Math.abs(years[y].avg[i] / last[i] - 1);
          if (d > worst) { worst = d; where = `${label(i)} ${years[y].year}`; }
        }
      }
      return { 'price.settle.maxDev': worst, 'price.settle.worst': `${where} (${cells} traded prices)` };
    },
  };
}

/**
 * Shock: output of (state, good) is cut from week `start` to week `end` (scenario acts set_output_mod).
 * p0 = the price posted for week `start` (set at the end of week start - 1).
 *   shock.rising4      every one of the first 4 shock weeks ends with a higher price than it began
 *   shock.towardCeil4  share of the gap from p0 to the ceiling closed after those 4 weeks
 *   shock.recover26    |price after 26 weeks of restored output / p0 - 1|
 */
function shockMeasure(sim, cfg) {
  const { world, tables } = sim;
  const s = tables.states.index.get(cfg.state), g = tables.goods.index.get(cfg.good);
  if (s === undefined || g === undefined) throw new Error(`measure.shock: unknown state or good ${cfg.state} ${cfg.good}`);
  const i = s * world.dims.nGoods + g;
  const base = tables.goods.rows[g].basePrice ?? 1;
  const seen = new Map(); // week -> price after that week
  return {
    week(out) { seen.set(out.week, world.markets.price[i]); },
    summary() {
      const p0 = seen.get(cfg.start - 1), p4 = seen.get(cfg.start + 3), pr = seen.get(cfg.end + 25);
      if (p0 === undefined || p4 === undefined || pr === undefined) {
        return { 'shock.p0': null, 'shock.rising4': null, 'shock.towardCeil4': null, 'shock.recover26': null };
      }
      let rising = true, prev = p0, peak = p0;
      for (let w = cfg.start; w <= cfg.start + 3; w++) { const p = seen.get(w); if (!(p > prev)) rising = false; prev = p; }
      for (let w = cfg.start; w < cfg.end; w++) peak = Math.max(peak, seen.get(w));
      const ceil = base * PRICE.CEIL;
      return {
        'shock.p0': p0 / base, 'shock.p4': p4 / base, 'shock.peak': peak / base, 'shock.after26': pr / base,
        'shock.rising4': rising,
        'shock.towardCeil4': ceil > p0 ? (p4 - p0) / (ceil - p0) : 1,
        'shock.recover26': Math.abs(pr / p0 - 1),
      };
    },
  };
}

/** Buyer label for the served-order string: stores, elite, households, or the building type (barred: "(barred)"). */
function buyerLabel(tables, book, i) {
  switch (book.bType[i]) {
    case HOLDER.TREASURY: return 'stores';
    case HOLDER.OWNERS: return 'elite';
    case HOLDER.HOUSEHOLDS: return book.bCls[i] === CLS.ELITE ? 'elite' : 'households';
    case HOLDER.BUILDING: return tables.buildings?.rows[book.bBuild[i]]?.id ?? 'building';
    case HOLDER.TRADER: return 'traders';
    default: return `holder${book.bType[i]}`;
  }
}

/**
 * The law's order of service, written from markets.md s.2 independently of rationing.js: a key per buyer
 * (lower = served first) or null when the buyer is barred (Traditional order decree). Planned uses the nation's
 * list (planOrder or the default) over buyer types: households' staple food and fuel -> state stores -> industry
 * -> everything else; a type missing from a reordered list goes with "other".
 */
function lawKey(ctx, book, i, law, nation) {
  const { world, tables } = ctx;
  const type = book.bType[i], cls = book.bCls[i];
  if (law === ECON.TRADITIONAL) {
    const nid = tables.nations.rows[nation].id;
    const gid = book.isService ? null : tables.goods.rows[book.item].id;
    if (type === HOLDER.BUILDING && world.nations.decrees.some((d) => d.nation === nid && d.good === gid
      && tables.buildings?.index?.get(d.buildingType) === book.bBuild[i])) return null;
    return type === HOLDER.TREASURY ? 0 : (cls === CLS.ELITE || type === HOLDER.OWNERS) ? 1 : 2;
  }
  if (law === ECON.PLANNED) {
    const order = world.nations.planOrder[nation] ?? PLAN_DEFAULT;
    const staple = !book.isService && isStapleOrFuel(tables)[book.item] === 1;
    const token = (type === HOLDER.HOUSEHOLDS || type === HOLDER.OWNERS) && staple ? 'hh_staple'
      : type === HOLDER.TREASURY ? 'state' : type === HOLDER.BUILDING ? 'industry' : 'other';
    const k = order.indexOf(token);
    return k >= 0 ? k : (order.indexOf('other') >= 0 ? order.indexOf('other') : order.length);
  }
  return -book.bBid[i]; // Market and Mixed: whoever pays most
}

/**
 * Rationing: every call of rationing.allocate is checked against the law's order:
 *   - a barred buyer gets nothing;
 *   - a buyer gets something only if every buyer served before it (lower key) is filled in full;
 *   - buyers with equal keys get the same fill share;
 *   - units handed out = min(offered, orders not barred).
 * ration.events, ration.violations (+ ration.firstViolation), and per (state, good) the served order of the
 * last event, e.g. ration.order.t5_b4.grain = "stores > households" (groups by fill share, best first).
 */
function rationMeasure(sim) {
  const { tables } = sim;
  let events = 0, violations = 0, first = null;
  const orders = new Map();
  const bad = (ctx, book, why) => {
    violations++;
    first ??= `week ${ctx.world.week} ${tables.states.rows[book.state].id} ${tables.goods.rows[book.item]?.id}: ${why}`;
  };
  return {
    observe: {
      ration(ctx, book, nation) {
        events++;
        const law = ctx.world.nations.econ[nation];
        const n = book.nBuy, key = [], fill = [];
        let eligible = 0, given = 0;
        for (let i = 0; i < n; i++) {
          key[i] = lawKey(ctx, book, i, law, nation);
          fill[i] = book.bQty[i] > 0 ? book.bGot[i] / book.bQty[i] : 1;
          given += book.bGot[i];
          if (key[i] === null) { if (book.bGot[i] > EPS) bad(ctx, book, `barred buyer ${i} got ${book.bGot[i]}`); }
          else eligible += book.bQty[i];
        }
        const want = Math.min(book.sellTotal, eligible);
        if (Math.abs(given - want) > 1e-6 * Math.max(1, want)) bad(ctx, book, `handed out ${given}, expected ${want}`);
        for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
          if (i === j || key[i] === null || key[j] === null) continue;
          if (key[i] < key[j] && book.bGot[j] > EPS && fill[i] < 1 - 1e-9) bad(ctx, book, `buyer ${j} served before ${i} was filled`);
          if (key[i] === key[j] && Math.abs(fill[i] - fill[j]) > 1e-9) bad(ctx, book, `equal buyers ${i}, ${j} filled ${fill[i]} vs ${fill[j]}`);
        }
        // Served order: label groups by fill share (best first), barred buyers last.
        const groups = new Map();
        for (let i = 0; i < n; i++) {
          const lab = buyerLabel(tables, book, i) + (key[i] === null ? ' (barred)' : '');
          const f = key[i] === null ? -1 : fill[i];
          groups.set(lab, Math.max(groups.get(lab) ?? -Infinity, f));
        }
        const byFill = [...groups.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
        // Ties (fills within 1e-9) are written in label order, so a last-digit difference cannot swap the text
        // (integration audit, 16 Dec 2026: "households = elite" vs "elite = households" flipped between runs).
        const sorted = [];
        for (let k = 0; k < byFill.length;) {
          let j = k + 1;
          while (j < byFill.length && Math.abs(byFill[j][1] - byFill[j - 1][1]) <= 1e-9) j++;
          sorted.push(...byFill.slice(k, j).sort((a, b) => a[0].localeCompare(b[0])));
          k = j;
        }
        let text = '';
        sorted.forEach(([lab, f], k) => { text += k === 0 ? lab : `${Math.abs(f - sorted[k - 1][1]) <= 1e-9 ? ' = ' : ' > '}${lab}`; });
        orders.set(`${tables.states.rows[book.state].id}.${tables.goods.rows[book.item]?.id ?? book.item}`, text);
      },
    },
    summary() {
      const out = { 'ration.events': events, 'ration.violations': violations, 'ration.firstViolation': first ?? 'none' };
      for (const [k, v] of orders) out[`ration.order.${k}`] = v;
      return out;
    },
  };
}

/**
 * createPhase1(sim, measure) -> { observe, week(out), yearEnd(year), summary() } or null when the scenario
 * measures nothing. out = runWeek's result.
 */
export function createPhase1(sim, measure) {
  if (!measure) return null;
  const parts = [];
  if (measure.settle) parts.push(settleMeasure(sim, measure.settle));
  if (measure.shock) parts.push(shockMeasure(sim, measure.shock));
  if (measure.ration) parts.push(rationMeasure(sim));
  const observe = {};
  for (const p of parts) Object.assign(observe, p.observe ?? {});
  return {
    observe: Object.keys(observe).length ? observe : null,
    week(out) { for (const p of parts) p.week?.(out); },
    yearEnd(year) { for (const p of parts) p.yearEnd?.(year); },
    summary() { return Object.assign({}, ...parts.map((p) => p.summary())); },
  };
}
