// Start of the labour and household groups (specs/P4-labour.md s.9; Reconcile R1, R8). initPeople(world, tables) is
// called by createWorld after initTrade (INDEX s.2 init order). It replaces the Phase 1 per-state household pool by
// one group per state x profession: heads, wages, cash (re-split, money unchanged), spending reference, mix, plots,
// law mirrors, and one planning pass so week 0 already hires servants.

import { makeBuilding } from '../state.js';
import { labourParams, startWage, LAW_DEFAULTS, AVAIL_WEEKS, stapleGood, P10, wlOfLam, lamOfWl } from './params.js';
import { startStaff, scratchOf, workers, profOf } from './market.js';
import { initPlots } from './plots.js';
import { recipeOf } from '../production.js';
import { setBudgets, planServants, mixStep, marketSupply, capitalOf } from '../households.js';
import { listServices } from '../state.js';
import { privateFrac } from '../finance/shares.js';
import { split } from '../finance/dividends.js';

/** startHeads(world, tables, LP) -> F64 G of heads (thousands; test model: workers). */
function startHeads(world, tables, LP) {
  const nS = world.dims.nStates, nP = LP.nP, heads = new Float64Array(nS * nP);
  const pop = world.households.pop;
  if (!tables.professions?.rows?.length) { for (let s = 0; s < nS; s++) heads[s] = pop[s]; return heads; }
  const sh = tables.startHouseholds?.rows;
  if (sh?.length) {
    for (const r of sh) {
      const [sid, pid] = String(r.id).split(':');
      const s = tables.states.index.get(sid), p = LP.ids.indexOf(pid);
      if (s !== undefined && p >= 0) heads[s * nP + p] = r.heads ?? r.pop ?? 0;
    }
    return heads;
  }
  if (!LP.test) {
    tables.states.rows.forEach((row, s) => {
      tables.professions.rows.forEach((pr, p) => {
        const v = row.profShares?.[pr.id] ?? pr.share1836;
        heads[s * nP + p] = pop[s] * (typeof v === 'number' ? v : 0);
      });
    });
    return heads;
  }
  // test model: wage professions in proportion to the jobs of each (run 1, week 0); Proprietors 1% of the nation in its capital
  const D = new Float64Array(nS * nP);
  for (const bd of world.buildings) {
    const r = recipeOf(tables, bd);
    for (const x of r.staff) D[bd.state * nP + profOf(LP, x.prof)] += x.perCap * bd.capacity;
  }
  for (let s = 0; s < nS; s++) {
    let sum = 0;
    for (let p = 0; p < nP; p++) if (LP.WP[p] && p !== LP.sv) sum += D[s * nP + p];
    if (sum > 0) for (let p = 0; p < nP; p++) if (LP.WP[p] && p !== LP.sv) heads[s * nP + p] = pop[s] * D[s * nP + p] / sum;
  }
  if (LP.pr >= 0) {
    const cap = capitalOf(tables), natPop = new Float64Array(world.dims.nNations);
    for (let s = 0; s < nS; s++) natPop[world.states.nation[s]] += pop[s];
    for (let n = 0; n < natPop.length; n++) if (cap[n] >= 0) heads[cap[n] * nP + LP.pr] = 0.01 * natPop[n];
  }
  return heads;
}

/**
 * startAges(tables, LP, nS) -> { ages: F64 G x 3 (young, work, old shares of the group's heads, summing to 1; all 0 =
 * none given), lit: F64 G (literacy 15+; -1 = none given) } from startHouseholds `ages` / `lit`, or null when no row
 * has them (owner answer to WARMUP-REPORT Q-A (a), 16 Dec 2026: the frozen start keeps stage A's age split, which its
 * migration moved away from the family mix; the shares are normalised here, so the people add up to the heads).
 */
function startAges(tables, LP, nS) {
  const sh = tables.startHouseholds?.rows;
  if (!sh?.some((r) => r.ages != null || r.lit != null)) return null;
  const nP = LP.nP, ages = new Float64Array(nS * nP * 3), lit = new Float64Array(nS * nP).fill(-1);
  for (const r of sh) {
    const [sid, pid] = String(r.id).split(':');
    const s = tables.states.index.get(sid), p = LP.ids.indexOf(pid);
    if (s === undefined || p < 0) continue;
    const g = s * nP + p, a = r.ages;
    if (a) {
      const v = [a.young ?? 0, a.work ?? 0, a.old ?? 0], t = v[0] + v[1] + v[2];
      if (t > 0) for (let k = 0; k < 3; k++) ages[g * 3 + k] = v[k] / t;
    }
    if (typeof r.lit === 'number') lit[g] = r.lit;
  }
  return { ages, lit };
}

/** initPeople(world, tables): the labour and household world shape and start values (s.2, s.9). */
export function initPeople(world, tables) {
  const LP = labourParams(tables), nP = LP.nP, nS = world.dims.nStates, nN = world.dims.nNations, nG = world.dims.nGoods;
  const G = nS * nP, nK = listServices(tables).length;
  const f = (n) => new Float64Array(n);
  const H = world.households;
  if (H.cash.length !== G) throw new Error(`initPeople: households.cash has ${H.cash.length} cells, expected ${G}`);
  // law mirrors (R8): created with the defaults if P5-politics has not
  for (const [k, v] of Object.entries(LAW_DEFAULTS)) if (!world.nations[k]) world.nations[k] = new Int8Array(nN).fill(v);

  Object.assign(H, {
    heads: startHeads(world, tables, LP),
    incomeAcc: f(G), incomeLast: f(G), spendPlan: f(G), level: f(G), spendRef: f(G), employed: f(G),
    svcWant: f(G), svcHired: f(G), foodFill: f(G).fill(1), fE: f(G).fill(1), realSpend: f(G), lvlNote: new Int8Array(G),
    tier: new Int8Array(nS), mix: f(nS * LP.needs.nSlots), avail: new Uint8Array(nS * nG), availK: new Uint8Array(nS * nK),
    labour: f(nS), jobless: f(nS), cpi: f(nS).fill(1),
    lit0: f(nS), staple: stapleGood(tables, LP),
    wl: new Uint8Array(G).fill(P10.WL_MIN), incE: f(G), rho: f(G).fill(1),          // P10 s.3.2 (onPlot, onPlotS, rural: initPlots)
    // owner answer M1 / AUDIT-labour L5 (16 Dec 2026; set by setBudgets): expected level, a worker family's baskets and
    // saving rule per worker (the buildings' ρ), Basic basket per worker (Wage boards floor)
    wlE: f(G), payC: f(G * 4), payS: f(G), payB: f(G), basicCost: f(nS),
  });
  // owner answer to WARMUP-REPORT Q-A (a): the frozen age split and literacy per group (only when the start tables give
  // them, so other worlds keep their shape). The start pass below counts workers on it (market.workers) and initPop
  // loads it, so the start reloads as stage A ran.
  const SA = startAges(tables, LP, nS);
  if (SA) { H.startAges = SA.ages; H.startLit = SA.lit; }
  for (let s = 0; s < nS; s++) {
    let t = 0;
    for (let p = 0; p < nP; p++) t += H.heads[s * nP + p];
    H.pop[s] = t;
    const row = tables.states.rows[s], nrow = tables.nations.rows[world.states.nation[s]];
    H.lit0[s] = typeof row.literacy === 'number' ? row.literacy : typeof nrow?.literacy === 'number' ? nrow.literacy : 0.30;
  }

  const L = world.labour = {
    wage: f(G), wageMonth: f(G), noted: f(G), openProd: f(G), vacant: f(G), hired: f(G),
    fillProd: f(G).fill(1), from: f(nS * nP * nP), supply: f(G), wp: Uint8Array.from(LP.WP), profIds: [...LP.ids],
    vaMonth: f(nS), wbMonth: f(nS), va12: f(nS), wb12: f(nS), months: 0, plotYield: f(nS), svLast: f(nS), unemp: f(nN),
    // P10 s.3.3: start Farmhand wage (the absolute bw floor), plot statistics, crews' fill, this week's statistics,
    // scenario pins (tools only), shape marker
    w0Fa: f(nS), plotQuit: f(nS), crewFill: f(nS).fill(1), wk: { maxStep: 0, coolBreaks: 0 }, pins: [], p10: 3,   // p10 3: wealth levels in Victoria 3 points (19 Dec 2026; 2 = 99 levels a quarter basket each, 1 = the old 0..40)
  };
  initPlots(world, tables);                                          // P10 s.8.1 + DEPEASANTING s.1, s.2: rural, plot land P0, plot yield, plotWage (before the wages, which seed in PI)

  // plots: one per state, after the start buildings (s.6.1); capacity = Cottager workers
  if (LP.co >= 0) {
    tables.states.rows.forEach((row, s) => {
      const bd = makeBuilding(tables, { id: `${row.id}:plots`, type: 'plots', state: s, capacity: workers(world, LP, s, LP.co), method: null });
      bd.plot = true; delete bd.levels; bd.ownerGroup = -1; bd.staffFill = 1;
      bd.acct.eaten = 0; bd.acct.spoiled = 0;   // spoiled: owner rule 3 (subsistence surplus)
      world.buildings.push(bd);
    });
  }
  for (const bd of world.buildings) {
    bd.acct.eaten ??= 0;
    if (bd.plot) bd.acct.spoiled ??= 0;
    if (bd.ownerGroup === undefined) bd.ownerGroup = -1;
  }

  // wages (s.9): w0 = anchor x ladder, then max(w0, plotFloor) where Cottagers live (not servants). Owner decision (a)
  // of 16 Dec 2026: family plots owe no dues (land tax only), so the floor is the plot's whole yield at the local price
  const gS = stapleGood(tables, LP);
  for (let s = 0; s < nS; s++) {
    const o = s * nP;
    const pf = LP.co >= 0 && H.heads[o + LP.co] > 0 && gS >= 0
      ? L.plotYield[s] * (tables.states.rows[s].farmYield ?? tables.states.rows[s].fertility ?? 1) * world.mods.output[s * nG + gS]
        * world.markets.pe[s * nG + gS]
      : 0;
    for (let p = 0; p < nP; p++) {
      if (!LP.WP[p]) continue;
      const w0 = startWage(tables, LP, s, p);
      L.wage[o + p] = p === LP.sv || !LP.test ? w0 : Math.max(w0, pf);   // DEPEASANTING s.2: wages seed in PI; the country floor (1.1 x peasant income) is the plot's pull now
    }
    if (LP.co >= 0) {
      const W = workers(world, LP, s, LP.co);
      L.wage[o + LP.co] = W > 0 ? pf : 0;
    }
  }
  L.wageMonth.set(L.wage); L.noted.set(L.wage);
  for (let s = 0; s < nS; s++) L.w0Fa[s] = LP.ha >= 0 ? L.wage[s * nP + LP.ha] : 0;

  // cash: the state's household money over its non-owner groups by heads; Proprietors and Gentry 0 (s.9)
  for (let s = 0; s < nS; s++) {
    const o = s * nP;
    let tot = 0, hs = 0;
    for (let p = 0; p < nP; p++) { tot += H.cash[o + p]; if (!LP.OWNER[p]) hs += H.heads[o + p]; }
    if (!(hs > 0) || tot === 0) continue;
    let left = tot;
    let last = -1;
    for (let p = 0; p < nP; p++) {
      H.cash[o + p] = 0;
      if (!LP.OWNER[p] && H.heads[o + p] > 0) last = p;
    }
    for (let p = 0; p < nP; p++) {
      if (LP.OWNER[p] || !(H.heads[o + p] > 0)) continue;
      const v = p === last ? left : tot * H.heads[o + p] / hs;
      H.cash[o + p] = v; left -= v;
    }
  }
  // spendRef (s.9): wage x PART / HPS x (1 - rate); Cottagers: plot value per head; owners 0
  for (let s = 0; s < nS; s++) {
    for (let p = 0; p < nP; p++) {
      const g = s * nP + p;
      if (LP.WP[p]) H.spendRef[g] = L.wage[g] * LP.PART[p] / LP.HPS * (1 - LP.RATE[p]);
      else if (p === LP.co) H.spendRef[g] = L.wage[g] * LP.PART[p] / LP.HPS;
    }
  }
  // mix and avail: targets at start prices; avail where start stock > 0 (first goods are always available)
  for (let i = 0; i < nS * nG; i++) H.avail[i] = world.stocks.qty[i] > 0 ? AVAIL_WEEKS : 0;
  // mixStep changes only the household mix, never the national sell orders.
  const orders = LP.needs.packages ? marketSupply(world) : null;
  for (let s = 0; s < nS; s++) mixStep(world, tables, LP, s, true, orders);

  // one planning pass (s.9; P10 s.5.8): start staff = need at run 1 filled by own then donor workers (startBuildings
  // wage / emp / hireRate override), start income = wages of the employed (Cottagers: the plot, owners: their dividends
  // share), start cash, no orders -> svcWant for week 0, wl = the V3 wealth level of λ0, incE = I - S
  const ctx = { world, tables, scratch: {}, date: { weekOfMonth: 0, monthEnd: false }, reason() {}, alert() {}, week: 0 };
  const given = new Map();
  for (const r of tables.startBuildings?.rows ?? []) if (r.wage != null || r.emp != null || r.hireRate != null) given.set(r.id, r);
  startStaff(ctx, given);
  for (let s = 0; s < nS; s++) for (let p = 0; p < nP; p++) {
    const g = s * nP + p;
    if (LP.WP[p]) H.incomeAcc[g] = L.wage[g] * H.employed[g];
  }
  // owners' start income: the dividend income their private levels' start margin (revE - costE) would pay them, split as
  // in Victoria 3 (finance/dividends.js; a settled start's income memory replaces it, applyStartHouseholds)
  if (LP.pr >= 0 || LP.ge >= 0) {
    for (const bd of world.buildings) {
      if (bd.plot || bd.closed || !(bd.revE > bd.costE)) continue;
      const n = world.states.nation[bd.state], x = (bd.revE - bd.costE) * privateFrac(bd);
      for (const [g, w] of split(world, tables, bd.type, bd.state, n, bd).parts) H.incomeAcc[g] += x * w;
    }
  }
  setBudgets(ctx, { start: true });
  planServants(ctx);
  // the servants the start households want are in work at the start (week 1's match hires the same: payWages svcHired = fill x svcWant), so the
  // start does not open with every servant jobless
  if (LP.sv >= 0) for (let s = 0; s < nS; s++) {
    let want = 0;
    for (let q = 0; q < nP; q++) want += H.svcWant[s * nP + q];
    H.employed[s * nP + LP.sv] = Math.min(want, workers(world, LP, s, LP.sv));
  }
  H.incomeAcc.fill(0);
  H.budget.fill(0);
  // the planning pass changed spendRef (EMA step): back to the start rule
  for (let s = 0; s < nS; s++) for (let p = 0; p < nP; p++) {
    const g = s * nP + p;
    H.spendRef[g] = LP.WP[p] ? L.wage[g] * LP.PART[p] / LP.HPS * (1 - LP.RATE[p]) : p === LP.co ? L.wage[g] * LP.PART[p] / LP.HPS : 0;
  }
  // the start pass cut run rates by staff fill: the start buildings start at run 1 (production.plan sets the run every week)
  for (const bd of world.buildings) if (!bd.plot) { bd.run = bd.mothballed ? 0 : 1; delete bd.runPlan; }   // mothballed (start tables, owner Q8): 0
}

/**
 * upgradeP10(world, tables): a save made before P10 (labour.p10 missing), after fillMissing gave it a new game's P10
 * fields (P10 s.12). Wealth level wl = the V3 wealth level of the saved tier λ (0..99), incE = last week's income, rho 1, nobody on a
 * plot yet; every building's staff = its need at the saved run filled by own then donor workers and its wage = the
 * state's mean at the saved wages (the start pass, s.5.8); counters and pins cleared. No money moves.
 */
export function upgradeP10(world, tables) {
  const H = world.households, L = world.labour;
  if (!H || !L) return;
  const G = H.wl.length;
  for (let g = 0; g < G; g++) {
    const lam = H.level?.[g] ?? 0;
    H.wl[g] = Math.max(P10.WL_MIN, Math.min(P10.WL_MAX, Math.floor(wlOfLam(lam) + 1e-9)));
    if (H.lvlNote) H.lvlNote[g] = Math.floor(lamOfWl(H.wl[g]));
    H.incE[g] = H.incomeLast?.[g] ?? 0;
    H.rho[g] = 1;
  }
  H.onPlot?.fill(0); H.onPlotS?.fill(0);
  L.plotQuit?.fill(0); L.crewFill?.fill(1);
  L.wk = { maxStep: 0, coolBreaks: 0 }; L.pins = [];
  const ctx = { world, tables, scratch: {}, date: { weekOfMonth: 0, monthEnd: false }, reason() {}, alert() {}, week: world.week };
  for (const bd of world.buildings) if (!bd.plot) { delete bd.emp; delete bd.revE; delete bd.costE; }
  startStaff(ctx, new Map());
  for (const bd of world.buildings) if (!bd.plot) bd.opened = Math.min(bd.opened ?? world.week, world.week - 52);
  L.p10 = 3;
}

/**
 * upgradeWl99(world): a P10 save from before wealth levels were Victoria 3 points: labour.p10 1 (wl 0..40, λ = wl / 10)
 * or 2 (wl 0..99, λ = wl / 24.75): the same λ as a V3 wealth level (wlOfLam; λ 4 = wealth 25, from where the group climbs
 * by income); the 'needs' note follows. No money moves.
 */
export function upgradeWl99(world) {
  const H = world.households, L = world.labour;
  if (!H?.wl || !(L?.p10 === 1 || L?.p10 === 2)) return;
  const per = L.p10 === 1 ? 10 : 99 / 4;
  for (let g = 0; g < H.wl.length; g++) {
    H.wl[g] = Math.max(P10.WL_MIN, Math.min(P10.WL_MAX, Math.floor(wlOfLam(H.wl[g] / per) + 1e-9)));
    if (H.lvlNote) H.lvlNote[g] = Math.floor(lamOfWl(H.wl[g]));
  }
  L.p10 = 3;
}
