// People façade (specs/INDEX.md s.3, R7, R31; owner P4-labour). Every package outside P4 reads people and pays
// households through these names. P4-labour's bodies: groups per state x profession (HOLDER.HOUSEHOLDS id = group
// g = s x nProf + p), heads in thousands (R1), wages and jobs from core/labour/market.js. P4-population's fields
// (pop.lit, pop.city, pop.famine, pop.E, households.adults) are read when present; their stand-ins otherwise.

import { HOLDER, pay } from './money.js';
import { nProfOf } from './households.js';
import * as market from './labour/market.js';
import { P10 } from './labour/params.js';
import { POP } from './pop/params.js';

/** nProf(tables) -> professions per state (1 without a professions table). */
export const nProf = (tables) => Math.max(1, tables.professions?.rows?.length ?? 0);

/** groupOf(world, s, p) -> household group index (the HOLDER.HOUSEHOLDS id). */
export const groupOf = (world, s, p) => s * nProfOf(world) + p;

/** heads(world, s, p) -> people of profession p in state s (thousands). */
export const heads = (world, s, p) => world.households.heads[groupOf(world, s, p)];

/** adults(world, s) -> adults in s (thousands): P4-population's households.adults, else all heads of s. */
export const adults = (world, s) => world.households.adults?.[s] ?? world.households.pop[s];

/** labourForce(world, s) -> workers (su) of the wage professions in s (households.labour, stage 2). */
export const labourForce = (world, s) => world.households.labour[s];

/** jobless(world, s) -> jobless workers (su) of the wage professions in s this week (households.jobless, stage 2). */
export const jobless = (world, s) => world.households.jobless[s];

/** unemployment(world, n) -> Σ jobless ÷ Σ labourForce over n's states (0 with no workers). */
export const unemployment = (world, n) => market.unemployment(world, n);

/** wageWeek(world, tables, s, prof) -> going wage per staff unit per week (prof < 0: Farmhands). */
export const wageWeek = (world, tables, s, prof) => market.wageWeek(world, tables, s, prof);

/** incomeWeek(world, s, p) -> income per head per week (this week's setBudgets income; Cottagers incl. the plot). */
export function incomeWeek(world, s, p) {
  const g = groupOf(world, s, p), h = world.households.heads[g];
  return h > 0 ? world.households.incomeLast[g] / h : 0;
}

/** literacy(world, s, p) -> share literate: P4-population's pop.lit[s,p] (R6), else states row ?? nations row ?? 0.30. */
export function literacy(world, s, p) {
  const lit = world.pop?.on ? world.pop.lit : null;
  if (lit && lit.length === world.households.heads.length) return lit[groupOf(world, s, p)];
  return world.households.lit0?.[s] ?? 0.30;
}

/** cityShare(world, s) -> share of s's people in cities: Σ pop.city[s,*] ÷ heads of s (0 without P4-population). */
export function cityShare(world, s) {
  const c = world.pop?.on ? world.pop.city : null, H = world.households;
  if (!c || c.length !== H.heads.length) return 0;
  const nP = nProfOf(world);
  let t = 0;
  for (let p = 0; p < nP; p++) t += c[s * nP + p];
  return H.pop[s] > 0 ? t / H.pop[s] : 0;
}

/** fed(world, s, p) -> staple fed share this week: (own plot food eaten + bought) ÷ (eaten + ordered) (households.foodFill; 1 when nothing was needed). */
export const fed = (world, s, p) => world.households.foodFill[groupOf(world, s, p)];

/** fedState(world, s, fallback) -> heads-weighted fed share of state s (households.foodFill), fallback when nobody lives there. */
export function fedState(world, s, fallback = 1) {
  const H = world.households, nP = H.heads.length / world.dims.nStates;
  let h = 0, f = 0;
  for (let p = 0; p < nP; p++) { const g = s * nP + p, x = H.heads[g]; if (x > 0) { h += x; f += x * H.foodFill[g]; } }
  return h > 0 ? f / h : fallback;
}

/** famine(world, s) -> 1 while POP.FAM_STATE_SHARE or more of s's people are in groups in famine (P4-population pop.famine), else 0. */
export function famine(world, s) {
  const f = world.pop?.on ? world.pop.famine : null;
  if (!f) return 0;
  if (f.length === world.dims.nStates) return f[s] > 0 ? 1 : 0;
  const nP = nProfOf(world), heads = world.households.heads;
  let all = 0, fam = 0;
  for (let p = 0; p < nP; p++) { const g = s * nP + p, h = heads[g]; if (h > 0) { all += h; if (f[g] > 0) fam += h; } }
  return all > 0 && fam / all >= POP.FAM_STATE_SHARE ? 1 : 0;
}

/** famineHeads(world, s) -> people (thousands) of s in groups in famine (pop.famine); 0 without P4-population. */
export function famineHeads(world, s) {
  const f = world.pop?.on ? world.pop.famine : null;
  if (!f) return 0;
  const nP = nProfOf(world), heads = world.households.heads;
  if (f.length === world.dims.nStates) { let all = 0; if (f[s] > 0) for (let p = 0; p < nP; p++) all += Math.max(0, heads[s * nP + p]); return all; }
  let fam = 0;
  for (let p = 0; p < nP; p++) { const g = s * nP + p; if (f[g] > 0 && heads[g] > 0) fam += heads[g]; }
  return fam;
}

/** cpi(world, s) -> Basic basket at this week's prices ÷ at base prices (households.cpi, R5). */
export const cpi = (world, s) => world.households.cpi[s];

/**
 * solOf(world, g) -> standard of living of group g (V3WAY s.4): clamp(wl - 50 x (1 - fE), 0, 99), at most 24 while the
 * group is in famine. wl stays the spending level (basket, rho); sol is how well people live.
 */
export function solOf(world, g) {
  const H = world.households, wl = H.wl?.[g] ?? 0;
  const fE = H.fE ? H.fE[g] : 1;
  let sol = Math.max(0, Math.min(P10.WL_MAX, wl - P10.SOL_HUNGER * (1 - fE)));
  if (world.pop?.on && world.pop.famine?.[g]) sol = Math.min(sol, P10.SOL_FAMINE_CAP);
  return sol;
}

/** famineFactor(world, g) -> phi = min(1, sol ÷ wl) (1 when fed or wl = 0): scales lsr and the migration ls term. */
export function famineFactor(world, g) {
  const wl = world.households.wl?.[g] ?? 0;
  return wl > 0 ? Math.min(1, solOf(world, g) / wl) : 1;
}

/** lsRatio(world, s, p) -> phi x realSpend ÷ P4-population's 5-year expectation pop.E (R5); 1 without it. */
export function lsRatio(world, s, p) {
  const E = world.pop?.on ? world.pop.E : null, g = groupOf(world, s, p);
  if (!E || E.length !== world.households.heads.length || !(E[g] > 0)) return 1;
  return famineFactor(world, g) * world.households.realSpend[g] / E[g];
}

/** staffFill(world, b) -> share of building b's production staff filled this week (1 before the first hiring). */
export const staffFill = (world, b) => world.buildings[b]?.staffFill ?? 1;

/** stateSums(world) -> { heads, cash, budget } F64 nS: per-state sums over professions (snapshots, R31). */
export function stateSums(world) {
  const nS = world.dims.nStates, nP = nProfOf(world), H = world.households;
  const out = { heads: new Float64Array(nS), cash: new Float64Array(nS), budget: new Float64Array(nS) };
  for (let s = 0; s < nS; s++) {
    for (let p = 0; p < nP; p++) {
      const g = s * nP + p;
      out.heads[s] += H.heads[g]; out.cash[s] += H.cash[g]; out.budget[s] += H.budget[g];
    }
  }
  return out;
}

/** joblessGroup(world, s, p) -> jobless su of wage profession p in s (supply - employed - on a family plot; 0 for a non-wage profession). */
export function joblessGroup(world, s, p) {
  const L = world.labour, H = world.households, g = s * nProfOf(world) + p;
  return L.wp[p] ? Math.max(0, L.supply[g] - H.employed[g] - (H.onPlot ? H.onPlot[g] : 0)) : 0;
}

/** joblessIn(world, s, covers) -> Σ jobless su over the professions p with covers(p) (every wage profession without covers). */
export function joblessIn(world, s, covers) {
  let j = 0;
  for (let p = 0, nP = nProfOf(world); p < nP; p++) if (!covers || covers(p)) j += joblessGroup(world, s, p);
  return j;
}

/**
 * weightsOf(world, s, basis) -> F64 nP (sum 1): split of the groups of s. 'heads' and 'adults' heads (adults per group
 * are P4-population's); 'cash' max(0, cash); 'jobless' jobless su of the wage professions; 'wages' wage x employed of
 * the wage professions; { prof: id | index } that group only; { jobless: covers } the jobless of the professions p with
 * covers(p) (poor relief's insured trades). All zero -> heads; still zero -> the first group.
 */
function weightsOf(world, s, basis) {
  const nP = nProfOf(world), H = world.households, L = world.labour, o = s * nP, w = new Float64Array(nP);
  if (basis && typeof basis === 'object' && basis.jobless) {
    for (let p = 0; p < nP; p++) w[p] = basis.jobless(p) ? joblessGroup(world, s, p) : 0;
  } else if (basis && typeof basis === 'object') {
    const p = typeof basis.prof === 'number' ? basis.prof : L.profIds.indexOf(basis.prof);
    if (p >= 0 && p < nP) w[p] = 1;
  } else {
    for (let p = 0; p < nP; p++) {
      const g = o + p;
      if (basis === 'cash') w[p] = Math.max(0, H.cash[g]);
      else if (basis === 'jobless') w[p] = joblessGroup(world, s, p);
      else if (basis === 'wages') w[p] = L.wp[p] ? L.wage[g] * H.employed[g] : 0;
      else w[p] = Math.max(0, H.heads[g]);
    }
  }
  let t = 0;
  for (let p = 0; p < nP; p++) t += w[p];
  if (!(t > 0)) { for (let p = 0; p < nP; p++) { w[p] = Math.max(0, H.heads[o + p]); t += w[p]; } }
  if (!(t > 0)) { w[0] = 1; t = 1; }
  for (let p = 0; p < nP; p++) w[p] /= t;
  return w;
}

/**
 * hhPayIn(world, fromType, fromId, s, amount, basis) -> amount paid. Money into the households of state s (counted as
 * their income, incomeAcc), split by basis ('heads' | 'adults' | 'cash' | 'jobless' | 'wages' | { prof }).
 */
export function hhPayIn(world, fromType, fromId, s, amount, basis) {
  if (!(amount > 0)) return 0;
  const w = weightsOf(world, s, basis), nP = w.length;
  for (let p = 0; p < nP; p++) if (w[p] > 0) market.payToGroup(world, fromType, fromId, s, p, amount * w[p]);
  return amount;
}

/**
 * hhPayOut(world, s, toType, toId, amount, basis) -> amount paid. Money out of the households of state s (taxes,
 * repayments), split by basis, each group's share capped by its cash (never below 0). tax (a TAX index) also books each
 * group's share in households.taxG[g x 5 + tax], this week's taxes per group (the Population screen's strata columns).
 */
export function hhPayOut(world, s, toType, toId, amount, basis, tax = -1) {
  if (!(amount > 0)) return 0;
  const w = weightsOf(world, s, basis), nP = w.length, H = world.households;
  let paid = 0;
  for (let p = 0; p < nP; p++) {
    if (!(w[p] > 0)) continue;
    const g = s * nP + p, x = Math.min(amount * w[p], Math.max(0, H.cash[g]));
    if (x > 0) {
      pay(world, HOLDER.HOUSEHOLDS, g, toType, toId, x); paid += x;
      if (tax >= 0) (H.taxG ??= new Float64Array(H.cash.length * 5))[g * 5 + tax] += x;
    }
  }
  return paid;
}

/**
 * wageShock(world, s, mult): strikes, lockouts (R23; P10 s.5.4): bw of every private building in s x mult, outside the
 * cooldown, and the derived wage of every wage profession in s with it (servants' month-start cap too).
 */
export function wageShock(world, s, mult) {
  const L = world.labour, nP = nProfOf(world);
  for (const bd of world.buildings) {
    if (bd.plot || bd.state !== s || bd.ownerType === HOLDER.TREASURY || !(bd.wage > 0)) continue;
    bd.wage *= mult;
  }
  for (let p = 0; p < nP; p++) {
    if (!L.wp[p]) continue;
    L.wage[s * nP + p] *= mult; L.wageMonth[s * nP + p] *= mult;
  }
}

/** onPlot(world, s) -> su of wage workers working the family plots of s (P10 s.8.4: at work, not jobless). */
export const onPlot = (world, s) => world.households.onPlotS?.[s] ?? 0;

/** isHuman(world, n) -> n is the player's nation (world.setup.player; R10). */
export const isHuman = (world, n) => n === world.setup?.player;
