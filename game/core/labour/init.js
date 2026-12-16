// Start of the labour and household groups (specs/P4-labour.md s.9; Reconcile R1, R8). initPeople(world, tables) is
// called by createWorld after initTrade (INDEX s.2 init order). It replaces the Phase 1 per-state household pool by
// one group per state x profession: heads, wages, cash (re-split, money unchanged), spending reference, mix, plots,
// law mirrors, and one planning pass so week 0 already hires servants.

import { makeBuilding } from '../state.js';
import { labourParams, startWage, plotYieldOf, LAW_DEFAULTS, OWNERS_SPEND_WEEK, AVAIL_WEEKS, stapleGood } from './params.js';
import { openings, hire, scratchOf, workers, profOf } from './market.js';
import { recipeOf } from '../production.js';
import { setBudgets, planServants, mixStep, capitalOf, duesOf } from '../households.js';
import { listServices } from '../state.js';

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
    for (const x of r.upkeepStaff) D[bd.state * nP + profOf(LP, x.prof)] += x.perCap * bd.capacity;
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
    svcWant: f(G), svcHired: f(G), foodFill: f(G).fill(1), realSpend: f(G), lvlNote: new Int8Array(G),
    tier: new Int8Array(nS), mix: f(nS * LP.needs.nSlots), avail: new Uint8Array(nS * nG), availK: new Uint8Array(nS * nK),
    labour: f(nS), jobless: f(nS), cpi: f(nS).fill(1),
    lit0: f(nS), staple: stapleGood(tables, LP),
  });
  for (let s = 0; s < nS; s++) {
    let t = 0;
    for (let p = 0; p < nP; p++) t += H.heads[s * nP + p];
    H.pop[s] = t;
    const row = tables.states.rows[s], nrow = tables.nations.rows[world.states.nation[s]];
    H.lit0[s] = typeof row.literacy === 'number' ? row.literacy : typeof nrow?.literacy === 'number' ? nrow.literacy : 0.30;
  }

  const L = world.labour = {
    wage: f(G), wageMonth: f(G), noted: f(G), openUp: f(G), openProd: f(G), hired: f(G), fillUp: f(G).fill(1),
    fillProd: f(G).fill(1), from: f(nS * nP * nP), supply: f(G), wp: Uint8Array.from(LP.WP), profIds: [...LP.ids],
    vaMonth: f(nS), wbMonth: f(nS), va12: f(nS), wb12: f(nS), months: 0, plotYield: f(nS), svLast: f(nS), unemp: f(nN),
  };
  for (let s = 0; s < nS; s++) L.plotYield[s] = plotYieldOf(tables, LP, s);

  // plots: one per state, after the start buildings (s.6.1); capacity = Cottager workers
  if (LP.co >= 0) {
    tables.states.rows.forEach((row, s) => {
      const bd = makeBuilding(tables, { id: `${row.id}:plots`, type: 'plots', state: s, capacity: workers(world, LP, s, LP.co), method: null });
      bd.plot = true; bd.ownerGroup = -1; bd.staffFill = 1; bd.upkeepFill = 1;
      bd.acct.upkeepWages = 0; bd.acct.eaten = 0;
      world.buildings.push(bd);
    });
  }
  for (const bd of world.buildings) {
    bd.acct.upkeepWages ??= 0; bd.acct.eaten ??= 0;
    if (bd.ownerGroup === undefined) bd.ownerGroup = -1;
  }

  // wages (s.9): w0 = anchor x ladder, then max(w0, plotFloor) where Cottagers live (not servants)
  const gS = stapleGood(tables, LP);
  for (let s = 0; s < nS; s++) {
    const o = s * nP;
    const pf = LP.co >= 0 && H.heads[o + LP.co] > 0 && gS >= 0
      ? L.plotYield[s] * (tables.states.rows[s].farmYield ?? tables.states.rows[s].fertility ?? 1) * world.mods.output[s * nG + gS]
        * world.markets.price[s * nG + gS] * (1 - duesOf(world, s))
      : 0;
    for (let p = 0; p < nP; p++) {
      if (!LP.WP[p]) continue;
      const w0 = startWage(tables, LP, s, p);
      L.wage[o + p] = p === LP.sv ? w0 : Math.max(w0, pf);
    }
    if (LP.co >= 0) {
      const W = workers(world, LP, s, LP.co);
      L.wage[o + LP.co] = W > 0 ? pf : 0;
    }
  }
  L.wageMonth.set(L.wage); L.noted.set(L.wage);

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
  for (let s = 0; s < nS; s++) mixStep(world, tables, LP, s, 1);

  // one planning pass (s.9): this week's openings and hiring, start income = wages of the employed (Cottagers: the
  // plot, owners: their draw share), start cash, no orders -> svcWant for week 0
  const ctx = { world, tables, scratch: {}, date: { weekOfMonth: 0, monthEnd: false }, reason() {}, alert() {} };
  openings(ctx);
  hire(ctx);
  for (let s = 0; s < nS; s++) for (let p = 0; p < nP; p++) {
    const g = s * nP + p;
    if (LP.WP[p]) H.incomeAcc[g] = L.wage[g] * H.employed[g];
  }
  const lab = scratchOf(ctx);
  if (LP.pr >= 0 || LP.ge >= 0) {
    const own = [LP.pr, LP.ge].filter((p) => p >= 0), hsN = new Float64Array(nN), nat = world.states.nation;
    for (let s = 0; s < nS; s++) for (const p of own) hsN[nat[s]] += H.heads[s * nP + p];
    for (let s = 0; s < nS; s++) for (const p of own) {
      const g = s * nP + p, n = nat[s];
      if (hsN[n] > 0) { lab.ownI[g] = OWNERS_SPEND_WEEK * Math.max(0, world.nations.ownersCash[n]) * H.heads[g] / hsN[n]; H.incomeAcc[g] = lab.ownI[g]; }
    }
  }
  setBudgets(ctx, { start: true });
  planServants(ctx);
  H.incomeAcc.fill(0);
  H.budget.fill(0);
  // the planning pass changed spendRef (EMA step): back to the start rule
  for (let s = 0; s < nS; s++) for (let p = 0; p < nP; p++) {
    const g = s * nP + p;
    H.spendRef[g] = LP.WP[p] ? L.wage[g] * LP.PART[p] / LP.HPS * (1 - LP.RATE[p]) : p === LP.co ? L.wage[g] * LP.PART[p] / LP.HPS : 0;
  }
  // hire() cut run rates by staff fill: the start buildings start at run 1 (production.plan sets the run every week)
  for (const bd of world.buildings) if (!bd.plot) { bd.run = 1; delete bd.runPlan; }
}
