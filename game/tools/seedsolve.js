// The 1836 start, step 1: a direct solve for a balanced seed (specs/P8-map-start.md s.6, Phase 10 start-converge).
//
// PROVISIONAL (owner decision pending; design intent of P8 s.6: the warm-up is a calibration tool and may set seed
// quantities, map.md s.8-9 "the seed is the warm-up's to settle"). The stage-A run alone could not close the seed:
// plots run at 1 whatever the price (the seed's Cottagers alone grow more grain than the continent eats), the seed's
// professions do not match the building jobs (25-48% unemployment), the tools / coal / iron chain is a fraction of
// its users and money rescales cannot move a price set by buy ÷ sell. So before any dynamic run this module solves,
// at LOCAL BASE prices and the start wages, for:
//   - building levels per (state, type), so that supply = demand for every good and service (households, inputs,
//     upkeep goods, carting) with each state as self-sufficient as its slots allow (freight is dear on this map:
//     about 1.7 haulage units per leg per unit of bulk), the rest spread over the states with spare slots;
//   - the people's split over the wage professions and the Cottagers per state, so that building jobs + servants
//     employ EMP (95%) of each wage profession's workers and the plots grow what the grain market leaves to them;
//   - the money: households hold HOLD_WEEKS of their spending, owners the cash whose draw pays out their profits,
//     buildings BUFFER weeks of costs.
// A fixed point of a few passes: demand at base prices from the needs tables and incomes -> required capacity ->
// jobs -> people -> wages and incomes -> demand. The dynamic warm-up (tools/warmup.js) then only settles stocks,
// routes, loans and bank books from this seed.
//
//   solveSeed(stageTables, { log }) -> { tables (stage tables with the solved seed), report }
//
// Maths (weekly, local base prices p_g = basePrice ÷ par0, wages w_sp = anchor x ladder ÷ par0, max plot floor):
//   income X_g of a group (households.js setBudgets at full planning): wage professions
//     I = w x EMP x W, S = rate x max(0, I - baseline), X = I - S + (1 - EMP) x heads x spendRef
//   servants: I = w x min(EMP x W, DS demand); Cottagers: X = plotMade x p_grain x (1 - dues) (tier 0: no saving);
//   owners (Proprietors, Gentry): X = the nation's profits at base + plot dues, split by heads (steady state of the
//   owners' draw: OWNERS_SPEND_WEEK x ownersCash = profit inflow).
//   demand = plan(X) per need x mix shares at base (weight ÷ p^2 over the goods available in the state)
//   + building inputs and upkeep goods at run 1 + carting 0.1 x bulk x output + board of hired servants.
//   levels_t,s = need_s ÷ out_t (own state first, capped by its slots) ; the unmet rest over spare slots elsewhere.
//   jobs J_sp = Σ_t levels x (staff + upkeep staff) + servants hired ; heads_sp = J_sp ÷ (EMP x PART_p);
//   Cottagers_s = pop_s - owners_s - Σ_p heads_sp (kept within [0, COT_MAX x seed]) ; plots = Cottager workers.

import { createWorld, listServices } from '../core/state.js';
import { labourParams, OWNERS_SPEND_WEEK, CO_RATE, BOARD_STAPLE, BOARD_LODGING, DUES } from '../core/labour/params.js';
import * as HH from '../core/households.js';
import { recipeOf } from '../core/production.js';
import { profOf } from '../core/labour/market.js';
import { parseVolume } from '../core/trade/overseas.js';

/** Solve constants (all PROVISIONAL, Phase 10 start-converge). */
export const SOLVE = Object.freeze({
  ITER: 80,            // fixed-point passes
  RELAX: 0.5,          // share of the step to the new levels / heads per pass
  EMP: 0.95,           // target employment of every wage profession (jobs test: 2-8% jobless)
  HOLD_WEEKS: 8,       // households' cash = 8 weeks of their spending (stage A's HOARD_WEEKS)
  BUFFER: 4,           // buildings' cash = 4 weeks of costs (production.BUFFER_WEEKS)
  CARTING: 0.01,       // haulage units per unit of bulk sold in the state (production.CARTING_PER_BULK)
  FREIGHT: 1.7,        // haulage units bought in the source state per unit of bulk carried to another state
  PLOT_SHARE: 1.0,     // the plots grow at most this share of their state's grain need (Cottagers above it move)
  MIN_LEVEL: 0.02,     // levels under this are dropped
});

// Type plan (PROVISIONAL): how each building type is sized.
//   own:   sized to the state's own need (services and the fish catch: fish is only bought where it is landed)
//   land:  slot-bound goods (LAND groups share one slot kind): the state's own need within its slots first, the
//          continent's unmet rest over the spare slots elsewhere
//   free:  manufactures with no slot: made where they are used (each state its own), inputs carried
//   keep:  the seed's levels (ports, railways, gold diggings, public buildings)
const PLAN = {
  own: ['tenements', 'shops', 'wagonyard', 'fishery'],
  land: ['farm', 'timbercamp', 'coalmine', 'ironmine', 'cottonp', 'sugarp', 'tobaccop', 'sulfurpit'],
  free: ['textile', 'furniture', 'brewery', 'glasshouse', 'pottery', 'papermill', 'brickworks', 'toolworks', 'steelworks'],
};
// land types by the slot they use, in fill order (buildings.md: each plantation crop has its own slot)
const LAND = [
  { slot: 'arable', types: ['farm'] }, { slot: 'forest', types: ['timbercamp'] },
  { slot: 'cotton', types: ['cottonp'] }, { slot: 'sugar', types: ['sugarp'] }, { slot: 'tobacco', types: ['tobaccop'] },
  { dep: 'coal', types: ['coalmine'] }, { dep: 'iron', types: ['ironmine'] }, { dep: 'sulphur', types: ['sulfurpit'] },
];
// Share of Aurelith's use bought overseas (overseas.md s.2 selling regions, "x% of Aurelith's use"; a good no
// Aurelith building makes at the start is all imported). Imports land at the ports and are carried in.
const IMPORT_SHARE = { sugar: 0.8, coffee: 1, tea: 1, silk: 1, tobacco: 0.4, spices: 1, porcelain: 0.5, machinery: 1, tools: 0.15, cloth: 0.1 };
const LIMIT_SLOT = { farm: 'arable', timbercamp: 'forest', fishery: 'fish', cottonp: 'cotton', sugarp: 'sugar', tobaccop: 'tobacco' };
const LIMIT_DEP = { coalmine: 'coal', ironmine: 'iron', sulfurpit: 'sulphur' };

const mk = (name, rows) => Object.freeze({ table: name, schemaVersion: 1, rows, index: new Map(rows.map((r, i) => [r.id, i])) });

/** limit(tables, type, s) -> the most levels of a land / fishery type in state s (Infinity for others). */
function limit(tables, type, s) {
  const row = tables.states.rows[s];
  if (LIMIT_SLOT[type]) return row.slots?.[LIMIT_SLOT[type]] ?? 0;
  if (LIMIT_DEP[type]) return (row.deposits ?? []).find((d) => d.good === LIMIT_DEP[type])?.known ?? 0;
  return Infinity;
}

/** tablesWith(base, levels, heads, money) -> stage tables with the seed buildings, heads and cash replaced. */
function tablesWith(base, rows, heads, money) {
  const t = { ...base };
  t.startBuildings = mk('startBuildings', rows);
  const hh = [];
  base.states.rows.forEach((r, s) => heads.ids.forEach((p, k) => hh.push({ id: `${r.id}:${p}`, heads: heads.h[s * heads.ids.length + k] })));
  t.startHouseholds = mk('startHouseholds', hh);
  if (money) {
    t.states = mk('states', base.states.rows.map((r, s) => ({ ...r, hhCash: money.hh[s] })));
    t.nations = mk('nations', base.nations.rows.map((r, n) => ({ ...r, ownersCash: money.owners[n] })));
  }
  return t;
}

/**
 * solveSeed(stage, { log }) -> { tables, report }. `stage` = tools/warmup.js stageTables (seed buildings, seed heads,
 * startMeta staffMult). Deterministic (no draws).
 */
export function solveSeed(stage, { log = () => {} } = {}) {
  const LP = labourParams(stage), nP = LP.nP, ids = LP.ids;
  const nS = stage.states.rows.length, nG = stage.goods.rows.length, svc = listServices(stage), nK = svc.length;
  const gIdx = (id) => stage.goods.index.get(id), kIdx = (id) => svc.findIndex((x) => x.id === id);
  const kLodge = kIdx('lodging'), kShop = kIdx('shoptrade'), kHaul = kIdx('haulage');
  const gGrain = gIdx('grain');
  const bulk = stage.goods.rows.map((r) => (typeof r.bulk === 'number' ? r.bulk : 0));
  const types = [...PLAN.own, ...PLAN.land, ...PLAN.free];
  const recipe = new Map(types.map((t) => [t, recipeOf(stage, { type: t, method: undefined })]));
  // makeBuilding's method rule (start method, else the lowest order) for each planned type
  const methodOf = new Map();
  for (const t of types) {
    const ms = stage.methods.rows.filter((m) => m.building === t);
    const st = ms.filter((m) => m.start).sort((a, b) => a.order - b.order)[0] ?? [...ms].sort((a, b) => a.order - b.order)[0];
    methodOf.set(t, st?.id ?? null);
    recipe.set(t, recipeOf(stage, { type: t, method: st?.id ?? null }));
  }
  const outOf = (t) => recipe.get(t).outputs[0];
  // the seed's other buildings are kept as they are (ports, railways, gold, public buildings, ...)
  const kept = stage.startBuildings.rows.filter((r) => !types.includes(r.type) && r.type !== 'rubberp');
  const seedLv = new Map(types.map((t) => [t, new Float64Array(nS)]));
  for (const r of stage.startBuildings.rows) if (seedLv.has(r.type)) seedLv.get(r.type)[stage.states.index.get(r.state)] += r.levels ?? 0;
  const lv = new Map(types.map((t) => [t, Float64Array.from(seedLv.get(t))]));

  // people: seed heads; owners fixed; the rest re-split each pass
  const seedH = new Float64Array(nS * nP);
  for (const r of stage.startHouseholds.rows) {
    const [sid, pid] = r.id.split(':');
    seedH[stage.states.index.get(sid) * nP + ids.indexOf(pid)] = r.heads;
  }
  const h = Float64Array.from(seedH);
  const wageP = [];
  for (let p = 0; p < nP; p++) if (LP.WP[p]) wageP.push(p);

  const rowsOf = () => {
    const rows = kept.map((r) => ({ ...r }));
    for (const t of types) {
      const a = lv.get(t);
      for (let s = 0; s < nS; s++) if (a[s] >= SOLVE.MIN_LEVEL) rows.push({ id: `${stage.states.rows[s].id}:${t}`, state: stage.states.rows[s].id, type: t, method: methodOf.get(t), levels: a[s] });
    }
    return rows;
  };

  // overseas buyers' shares of Aurelith's output (side 'buys'; silver is the Jade Coast's purse metal: no depth)
  const exportShare = new Float64Array(nG);
  for (const reg of stage.overseas_regions?.rows ?? []) for (const tr of reg.trade ?? []) {
    const g = gIdx(tr.good);
    if (g === undefined || tr.side !== 'buys' || tr.good === 'silver') continue;
    exportShare[g] += parseVolume(tr.volume);
  }
  const freeGoods = PLAN.free.map((ty) => outOf(ty).item.idx);
  const ctxS = { recipe, types, lv, gIdx, kLodge, kShop, kHaul, bulk, kept, exportShare, freeGoods };
  let res = null;
  for (let it = 0; it < SOLVE.ITER; it++) {
    const t = tablesWith(stage, rowsOf(), { ids, h }, null);
    const world = createWorld(t, { startYear: 1776 });
    res = demandPass(world, t, LP, ctxS);
    // ---- new levels
    const next = new Map(types.map((ty) => [ty, new Float64Array(nS)]));
    const need = res.need;                                   // F64 nS*nG goods (net of plots and imports), needK nS*nK
    // own-state services and fish
    for (const ty of PLAN.own) {
      const o = outOf(ty), a = next.get(ty);
      for (let s = 0; s < nS; s++) {
        const q = o.item.kind === 'service' ? res.needK[s * nK + o.item.idx] : need[s * nG + o.item.idx];
        a[s] = Math.min(limit(t, ty, s), Math.max(0, q / o.perCap));
      }
    }
    // free manufactures: each state its own
    for (const ty of PLAN.free) {
      const o = outOf(ty), a = next.get(ty);
      for (let s = 0; s < nS; s++) a[s] = Math.max(0, need[s * nG + o.item.idx] / o.perCap);
    }
    // land: per slot group, each state's own need within its slots (types in order), then each type's unmet rest
    // over the slots left elsewhere (in proportion)
    for (const grp of LAND) {
      const left = new Float64Array(nS);
      for (let s = 0; s < nS; s++) left[s] = limit(t, grp.types[0], s);
      const pool = new Float64Array(grp.types.length);
      grp.types.forEach((ty, j) => {
        const o = outOf(ty), a = next.get(ty), g = o.item.idx;
        for (let s = 0; s < nS; s++) {
          const q = need[s * nG + g];                        // already net of the state's plots (grain)
          const own = Math.min(left[s], Math.max(0, q / o.perCap));
          a[s] = own; left[s] -= own;
          pool[j] += q - own * o.perCap;                     // unmet (> 0) or surplus to export (< 0: plots)
        }
      });
      const sp = left.reduce((x, y) => x + y, 0);
      grp.types.forEach((ty, j) => {
        const o = outOf(ty), a = next.get(ty), g = o.item.idx;
        let want = Math.max(0, pool[j]) / o.perCap, used = 0;
        if (want > 0 && sp > 0) {
          const k = Math.min(1, want / sp);
          for (let s = 0; s < nS; s++) { const add = k * left[s]; a[s] += add; used += add; }
          for (let s = 0; s < nS; s++) left[s] -= k * left[s];
        }
        res.unmet[g] = pool[j] > 0 ? (want - used) * o.perCap : pool[j];
      });
    }
    // relax
    let move = 0, tot = 0;
    for (const ty of types) {
      const a = lv.get(ty), b = next.get(ty);
      for (let s = 0; s < nS; s++) { const v = a[s] + SOLVE.RELAX * (b[s] - a[s]); move += Math.abs(v - a[s]); tot += v; a[s] = v; }
    }
    // ---- people: wage heads from jobs, Cottagers the rest of the state's non-owners
    let hMove = 0;
    for (let s = 0; s < nS; s++) {
      const o = s * nP;
      let pop = 0, own = 0;
      for (let p = 0; p < nP; p++) { pop += seedH[o + p]; if (LP.OWNER[p]) own += seedH[o + p]; }
      const want = new Float64Array(nP);
      let wsum = 0;
      for (const p of wageP) { want[p] = res.jobs[o + p] / (SOLVE.EMP * LP.PART[p]); wsum += want[p]; }
      const free = pop - own;
      // (plots first; farms feed what the plots leave, buildings.md farm "arable slots shared with Cottager plots")
      const perHead = world.labour.plotYield[s] * LP.PART[LP.co] * world.states.fertility[s];
      // Cottagers are the state's people the jobs leave over, up to the plots that grow its own grain need
      const cot = Math.max(0, Math.min(seedH[o + LP.co], free, perHead > 0 ? SOLVE.PLOT_SHARE * res.grainGross[s] / perHead : 0));
      const k = wsum > 0 ? Math.min(1, (free - cot) / wsum) : 0;   // more jobs than people: every profession short alike
      const rest = free - cot - k * wsum;                          // people left over (no jobs, plots full): spread
      for (const p of wageP) {
        const v = k * want[p] + (wsum > 0 ? rest * want[p] / wsum : 0);
        const nv = h[o + p] + SOLVE.RELAX * (v - h[o + p]);
        hMove += Math.abs(nv - h[o + p]); h[o + p] = nv;
      }
      const nc = h[o + LP.co] + SOLVE.RELAX * (cot - h[o + LP.co]);
      hMove += Math.abs(nc - h[o + LP.co]); h[o + LP.co] = nc;
      // keep the state's people whole (rounding of the relaxed steps)
      let sum = 0;
      for (let p = 0; p < nP; p++) sum += h[o + p];
      const fix = (pop - sum);
      if (Math.abs(fix) > 1e-9) { let base = 0; for (const p of [...wageP, LP.co]) base += h[o + p]; if (base > 0) for (const p of [...wageP, LP.co]) h[o + p] += fix * h[o + p] / base; }
    }
    let jT = 0, wT = 0, cT = 0;
    for (let s = 0; s < nS; s++) { for (const p of wageP) { jT += res.jobs[s * nP + p]; wT += h[s * nP + p] * LP.PART[p]; } cT += h[s * nP + LP.co]; }
    log(`solve pass ${it + 1}: levels moved ${(100 * move / Math.max(1e-9, tot)).toFixed(2)}%, heads moved ${hMove.toFixed(0)}k, jobs ${jT.toFixed(0)} workers ${wT.toFixed(0)} cottagers ${cT.toFixed(0)} plots ${res.plots.reduce((a, b) => a + b, 0).toFixed(0)}`);
    if (it > 4 && move / Math.max(1e-9, tot) < 2e-4 && hMove < 1) break;
  }
  // ---- money (from the last pass's spending and profits)
  const t = tablesWith(stage, rowsOf(), { ids, h }, null);
  const world = createWorld(t, { startYear: 1776 });
  res = demandPass(world, t, LP, ctxS);
  const hh = new Float64Array(nS), owners = new Float64Array(stage.nations.rows.length);
  for (let s = 0; s < nS; s++) for (let p = 0; p < nP; p++) if (!LP.OWNER[p]) hh[s] += SOLVE.HOLD_WEEKS * res.X[s * nP + p];
  for (let n = 0; n < owners.length; n++) owners[n] = Math.max(0, res.profitN[n]) / OWNERS_SPEND_WEEK;
  const rows = rowsOf().map((r) => {
    const s = stage.states.index.get(r.state), b = t.startBuildings.index.get(r.id);
    const bd = world.buildings[b];
    return { ...r, cash: SOLVE.BUFFER * (bd ? weekCost(world, t, LP, bd) : 0) };
  });
  const out = tablesWith(stage, rows, { ids, h }, { hh, owners });
  return { tables: out, report: reportOf(stage, LP, res, h, seedH, lv, rows), world, res };
}

/** weekCost(world, tables, LP, bd) -> wages + inputs + upkeep goods a week at run 1 and base prices. */
function weekCost(world, tables, LP, bd) {
  const r = recipeOf(tables, bd), s = bd.state, nG = world.dims.nGoods, nK = world.services.base.length / world.dims.nStates;
  const price = (it) => (it.kind === 'good' ? world.markets.base[s * nG + it.idx] : world.services.base[s * nK + it.idx]);
  let c = 0;
  for (const x of [...r.staff, ...r.upkeepStaff]) c += x.perCap * bd.capacity * world.labour.wage[s * LP.nP + profOf(LP, x.prof)];
  for (const x of [...r.inputs, ...r.upkeepGoods]) c += x.perCap * bd.capacity * price(x.item);
  return c;
}

/**
 * demandPass(world, tables, LP, ctx) -> { need (goods, net of plots), needK, jobs (G), X (G), profitN, unmet, plots }:
 * one evaluation of the maths above at base prices for the world's people and buildings.
 */
export function demandPass(world, tables, LP, c) {
  const nP = LP.nP, nS = world.dims.nStates, nG = world.dims.nGoods, svc = listServices(tables), nK = svc.length;
  const H = world.households, Lb = world.labour, N = LP.needs, nN = world.dims.nNations;
  const base = world.markets.base, sBase = world.services.base;
  // availability: goods made in the state (buildings, plots), the first good of every need, overseas imports
  H.avail.fill(0); H.availK.fill(4);
  for (const bd of world.buildings) {
    const r = recipeOf(tables, bd);
    if (!(bd.capacity > 0)) continue;
    for (const o of r.outputs) if (o.item.kind === 'good') H.avail[bd.state * nG + o.item.idx] = 4;
    if (bd.plot && H.staple >= 0) H.avail[bd.state * nG + H.staple] = 4;
  }
  // imported goods and the free manufactures (made in every state that uses them) are on sale everywhere
  const everywhere = [...Object.keys(IMPORT_SHARE).map(c.gIdx), ...c.freeGoods].filter((g) => g !== undefined && g >= 0);
  for (const g of everywhere) for (let s = 0; s < nS; s++) H.avail[s * nG + g] = 4;
  for (let s = 0; s < nS; s++) HH.mixStep(world, tables, LP, s, 1);
  // per-good shop-trade rate and staple mask (households.js lookups)
  const shopRate = new Float64Array(nG);
  for (const n of N.list) for (const it of n.items) if (it.kind === 'good') shopRate[it.idx] = Math.max(shopRate[it.idx], it.shop);
  const need = new Float64Array(nS * nG), needK = new Float64Array(nS * nK), jobs = new Float64Array(nS * nP), X = new Float64Array(nS * nP);
  const profitN = new Float64Array(nN), plots = new Float64Array(nS);
  const nat = world.states.nation;
  // buildings at run 1: outputs (supply), inputs and upkeep (need), staff (jobs), profit at base
  const price = (s, it) => (it.kind === 'good' ? base[s * nG + it.idx] : sBase[s * nK + it.idx]);
  const made = new Float64Array(nS * nG);
  for (const bd of world.buildings) {
    const s = bd.state;
    if (bd.plot) {
      const q = Lb.plotYield[s] * bd.capacity * world.states.fertility[s];
      plots[s] += q; made[s * nG + H.staple] += q;
      profitN[nat[s]] += q * base[s * nG + H.staple] * duesOf(world, s);
      continue;
    }
    const r = recipeOf(tables, bd), cap = bd.capacity;
    let v = 0;
    for (const o of r.outputs) {
      v += o.perCap * cap * price(s, o.item);
      if (o.item.kind === 'good') made[s * nG + o.item.idx] += o.perCap * cap;
    }
    for (const x of [...r.inputs, ...r.upkeepGoods]) {
      if (x.item.kind === 'good') need[s * nG + x.item.idx] += x.perCap * cap; else needK[s * nK + x.item.idx] += x.perCap * cap;
      v -= x.perCap * cap * price(s, x.item);
    }
    for (const x of [...r.staff, ...r.upkeepStaff]) {
      const p = profOf(LP, x.prof);
      jobs[s * nP + p] += x.perCap * cap;
      v -= x.perCap * cap * Lb.wage[s * nP + p];
    }
    const pub = tables.buildings.rows[tables.buildings.index.get(bd.type)]?.public === true;
    if (!pub && bd.type !== 'railway') profitN[nat[s]] += v;
  }
  // carting: every unit of a good made and sold in a state buys 0.1 x bulk haulage there
  if (c.kHaul >= 0) for (let s = 0; s < nS; s++) for (let g = 0; g < nG; g++) needK[s * nK + c.kHaul] += SOLVE.CARTING * c.bulk[g] * made[s * nG + g];
  // households (owners from the nation's profits; servants from the DS of the employers)
  const ownHeads = new Float64Array(nN);
  for (let s = 0; s < nS; s++) for (const p of [LP.pr, LP.ge]) if (p >= 0) ownHeads[nat[s]] += H.heads[s * nP + p];
  const dsSu = new Float64Array(nS);
  for (let pass = 0; pass < 2; pass++) {               // pass 0: employers' DS -> servants hired; pass 1: everyone
    for (let s = 0; s < nS; s++) {
      const pr = HH.statePrices(world, tables, LP, s);
      const fert = world.states.fertility[s];
      const Wsv = LP.sv >= 0 ? H.heads[s * nP + LP.sv] * LP.PART[LP.sv] : 0;
      const eSv = Wsv > 0 ? Math.min(1, dsSu[s] / Wsv) : 0;
      if (pass === 1 && LP.sv >= 0) jobs[s * nP + LP.sv] = Math.min(SOLVE.EMP * Wsv, dsSu[s]) + (Wsv > 0 ? 0 : 0);
      if (pass === 0) dsSu[s] = 0;
      for (let p = 0; p < nP; p++) {
        const g = s * nP + p, heads = H.heads[g];
        if (!(heads > 0)) continue;
        const W = heads * LP.PART[p], w = Lb.wage[g];
        const Q = HH.groupQ(world, LP, s, p, eSv);
        const C = HH.costs(LP, Q, pr.Pn, pr.Psv, heads);
        let x;
        if (p === LP.co) x = Lb.plotYield[s] * W * fert * base[s * nG + H.staple] * (1 - duesOf(world, s)) * (1 - CO_RATE[0]);
        else if (LP.OWNER[p]) x = ownHeads[nat[s]] > 0 ? Math.max(0, profitN[nat[s]]) * heads / ownHeads[nat[s]] : 0;
        else {
          const E = p === LP.sv ? Math.min(SOLVE.EMP * W, pass === 1 ? dsSu[s] : SOLVE.EMP * W) : SOLVE.EMP * W;
          const I = w * E, bl = LP.BLINE[p] === 1 ? C[0] : LP.BLINE[p] === 2 ? C[1] : 0;
          const spendRef = w * LP.PART[p] * (1 - LP.RATE[p]);
          x = I - LP.RATE[p] * Math.max(0, I - bl) + Math.max(0, W - E) / Math.max(1e-12, LP.PART[p]) * spendRef;
        }
        const pl = HH.plan(LP, Q, pr.Pn, C, heads, x, LP.OWNER[p] ? 1 : 0.5);
        if (pass === 0) { dsSu[s] += pl.ds * heads / LP.HPS; continue; }
        X[g] = x;
        N.list.forEach((nd, i) => {
          let qn = heads * pl.Qh[i];
          for (const it of nd.items) {
            const sh = pr.share[it.slot];
            if (!(sh > 0)) continue;
            if (it.kind === 'good') { need[s * nG + it.idx] += qn * sh; if (c.kShop >= 0) needK[s * nK + c.kShop] += qn * sh * shopRate[it.idx]; }
            else needK[s * nK + it.idx] += qn * sh;
          }
        });
      }
      if (pass === 1) {                                   // board of hired servants: staple and lodging
        const hired = jobs[s * nP + LP.sv] ?? 0, WFk = 12 / 52;
        if (hired > 0) {
          if (N.staple >= 0) for (const it of N.list[N.staple].items) { const sh = pr.share[it.slot]; if (sh > 0 && it.kind === 'good') need[s * nG + it.idx] += hired * LP.HPS * WFk * BOARD_STAPLE * LP.RU_GOOD * sh; }
          if (c.kLodge >= 0) needK[s * nK + c.kLodge] += hired * LP.HPS * WFk * BOARD_LODGING * LP.RU_LODGING;
        }
      }
    }
  }
  // imports (IMPORT_SHARE of the use) and exports: the overseas buyers' shares of Aurelith's output (overseas.md s.2
  // buying regions) scaled by one factor F so that exports pay for imports at base (balanced trade at the start,
  // PROVISIONAL); a state's exports of g are in proportion to its output of g
  let impV = 0;
  for (const [id, sh] of Object.entries(IMPORT_SHARE)) {
    const g = c.gIdx(id);
    if (g === undefined) continue;
    for (let s = 0; s < nS; s++) { const q = sh * Math.max(0, need[s * nG + g]); need[s * nG + g] -= q; impV += q * base[s * nG + g]; }
  }
  const outG = new Float64Array(nG);
  for (let i = 0; i < made.length; i++) outG[i % nG] += made[i];
  let expV = 0;
  for (let g = 0; g < nG; g++) if (c.exportShare[g] > 0) for (let s = 0; s < nS; s++) expV += c.exportShare[g] * made[s * nG + g] * base[s * nG + g];
  const F = expV > 0 ? impV / expV : 0, exports = new Float64Array(nG);
  for (let g = 0; g < nG; g++) {
    if (!(c.exportShare[g] > 0)) continue;
    for (let s = 0; s < nS; s++) { const q = F * c.exportShare[g] * made[s * nG + g]; need[s * nG + g] += q; exports[g] += q; }
  }
  // grain: the plots feed their own state first; the need left is what farms (or other states) must grow
  const grainGross = new Float64Array(nS);
  for (let s = 0; s < nS; s++) { grainGross[s] = need[s * nG + H.staple]; need[s * nG + H.staple] -= plots[s]; }
  // freight: goods a state needs beyond what it makes are carried in; their haulage is bought in the source states,
  // spread over the states with a surplus of the good (estimate: FREIGHT units per unit of bulk)
  if (c.kHaul >= 0) {
    for (let g = 0; g < nG; g++) {
      let short = 0, sur = 0;
      for (let s = 0; s < nS; s++) { const d = need[s * nG + g] - (g === H.staple ? 0 : made[s * nG + g]); if (d > 0) short += d; else sur -= d; }
      if (!(short > 0) || !(sur > 0)) continue;
      for (let s = 0; s < nS; s++) {
        const d = need[s * nG + g] - (g === H.staple ? 0 : made[s * nG + g]);
        if (d < 0) needK[s * nK + c.kHaul] += SOLVE.FREIGHT * c.bulk[g] * Math.min(short, sur) * (-d / sur);
      }
    }
  }
  return { need, needK, jobs, X, profitN, plots, made, grainGross, impV, expV, F, exports, unmet: new Float64Array(nG) };
}

const duesOf = (world, s) => DUES[world.nations.landReform?.[world.states.nation[s]] ?? 2] ?? 0;

function reportOf(stage, LP, res, h, seedH, lv, rows) {
  const nP = LP.nP, nS = stage.states.rows.length, ids = LP.ids;
  const tot = (a) => { const o = new Float64Array(nP); for (let s = 0; s < nS; s++) for (let p = 0; p < nP; p++) o[p] += a[s * nP + p]; return o; };
  const H0 = tot(seedH), H1 = tot(h), J = tot(res.jobs);
  const levels = {};
  for (const [t, a] of lv) levels[t] = a.reduce((x, y) => x + y, 0);
  return {
    heads: ids.map((id, p) => ({ id, seed: H0[p], solved: H1[p], jobs: J[p], workers: H1[p] * LP.PART[p] })),
    levels, plots: res.plots.reduce((x, y) => x + y, 0),
    unmet: Object.fromEntries([...res.unmet.entries()].filter(([, v]) => Math.abs(v) > 1e-6).map(([g, v]) => [stage.goods.rows[g].id, v])),
    rows: rows.length,
  };
}
