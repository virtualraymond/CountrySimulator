// Labour market (specs/P10-employment.md parts A and D, owner decisions of 16 Dec 2026; P4-labour s.4 where P10 keeps
// it). One wage per building (bd.wage = bw, money per Farmhand-equivalent su per week; a worker of profession p is paid
// bw x LADDER[p]) and staff as a stock per staff line (bd.emp[], su; recipe order).
// labour.wage[s, p] is derived each week as the employment-weighted mean of the private buildings' pay (servants keep
// their P4 market rule). Units: workers, staff, hired in staff units (su); heads in thousands (R1).
// Stage 2 order (P10 s.4): needs -> decide -> separate -> match -> plots -> settleGroups -> payWages ->
// derive. Stage 5: recordWeek, monthEnd.

import { HOLDER, pay } from '../money.js';
import { HOOKS, INCOME } from '../hooks.js';
import { recipeOf, MIN_THROUGHPUT, salesShare } from '../production.js';
import { stopped } from '../production.js';
import { openCap } from '../state.js';
import { eosMult } from '../scale.js';
import { privateFrac } from '../finance/shares.js';
import { CONSTRUCTION } from '../finance/construction.js';
import {
  labourParams, KEEP, RISE, STICKY, SHARE, HIRE_NOTE, WAGE_NOTE, SERVANT_CAP_MULT, COMBINATION_SHARE,
  WAGE_BOARDS_STEP, WAGE_BOARDS_SHARE, DISMISS_NOTE, DISMISS_ALERT, UNEMP_ALERT, stapleGood, P10, DEP, levelOfCost,
} from './params.js';
import { absorb, toPlot, plotWorkers, landOf, sumPlots, capPlots, settle, moveFamilies, freePeasants, refreshLand } from './plots.js';
import { updateQualifications } from '../pop/qualifications.js';
import { landReformOf, trackLandReform } from './landReform.js';

const isLiveSite = (st) => !st.done && !st.abandoned;
const yieldOf = (tables, s) => { const r = tables.states.rows[s]; return r.farmYield ?? r.fertility ?? 1; };
const EPS = 1e-12;

/** profOf(LP, prof) -> profession index of a recipe staff entry (-1 = the test model's generic worker: Farmhands). */
export const profOf = (LP, prof) => (prof < 0 ? LP.generic : prof);

/** noteFired(world, nP, s, p, x): x workers (thousands) of profession p in state s lost their job; a tenth turn radical at the next month end (core/politics/unrest.js). */
const noteFired = (world, nP, s, p, x) => { const F = world.politics?.fired; if (F && x > 0) F[s * nP + p] += x; };

/**
 * workers(world, LP, s, p) -> su of profession p in state s: with P4-population on (pop.on; R2) pop.n[g, work] x PW[p], else
 * heads x PART / HPS (P4 s.4.1); before the people exist, a group with a frozen age split (households.startAges, owner
 * answer to WARMUP-REPORT Q-A (a)) counts heads x its work share x PW[p], the count the people will give (initPop).
 */
export function workers(world, LP, s, p) {
  const g = s * LP.nP + p, n = world.pop?.on ? world.pop.n : null;
  if (n && n.length === world.households.heads.length * 3) return n[g * 3 + 1] * LP.PW[p];
  const A = world.households.startAges;
  if (A && A[g * 3] + A[g * 3 + 1] + A[g * 3 + 2] > 0) return world.households.heads[g] * A[g * 3 + 1] * LP.PW[p];
  return world.households.heads[g] * LP.PART[p] / LP.HPS;
}

/** crewWkOf(site) -> crew-weeks this week (as investment.progress). */
export const crewWkOf = (st) => (st.crewWeeks > 0 ? Math.max(0, Math.min(st.crewWeeks / Math.max(1, st.weeks), st.crewWeeks - st.workDone) - (st.cpLast ?? 0)) : 0);   // only the site's own (fallback) crews: construction points bought from the sector are the sector's staff

/** wageWeek(world, tables, s, prof) -> labour.wage[s x nP + prof] (prof < 0: laborers; the derived state mean, s.5.9). */
export function wageWeek(world, tables, s, prof) {
  const LP = labourParams(tables);
  return world.labour.wage[s * LP.nP + profOf(LP, prof)];
}

/**
 * plotFloor(world, tables, s) -> plotYield x yield x mods.output x price: plot income per su (P4 s.4.4). Owner decision
 * (a) of 16 Dec 2026: family plots owe no dues (land tax only), so nothing is taken off the yield.
 */
export function plotFloor(world, tables, s) {
  const LP = labourParams(tables), g = stapleGood(tables, LP);
  if (g < 0) return 0;
  const i = s * world.dims.nGoods + g;
  const f = world.states.fertility ? world.states.fertility[s] : yieldOf(tables, s);
  return world.labour.plotYield[s] * f * world.mods.output[i] * (world.markets.pe ?? world.markets.price)[i] * (1 - landReformOf(world, tables, s).dues);
}

/** payToGroup(world, fromType, fromId, s, p, amount, note) = pay + incomeAcc[g] += amount (note: noteIncome LOWER). */
export function payToGroup(world, fromType, fromId, s, p, amount, note = false) {
  if (!(amount > 0)) return;
  const nP = world.households.cash.length / world.dims.nStates, g = s * nP + p;
  pay(world, fromType, fromId, HOLDER.HOUSEHOLDS, g, amount);
  world.households.incomeAcc[g] += amount;
  if (note) HOOKS.noteIncome(world, INCOME.LOWER, s, amount);
}

/** donorsBase(world, s, p) -> [[q, share], ...] = from[s][p][q] / hired_p (empty when nobody is hired). */
function donorsBase(world, s, p) {
  const L = world.labour, nP = world.households.cash.length / world.dims.nStates, h = L.hired[s * nP + p];
  const out = [];
  if (!(h > 0)) return out;
  const o = (s * nP + p) * nP;
  for (let q = 0; q < nP; q++) if (L.from[o + q] > 0) out.push([q, L.from[o + q] / h]);
  return out;
}

/**
 * donors(world, s, p) -> [[q, share], ...]: who a payment for profession p's work goes to. For the Laborers (the
 * crews' profession, investment pays construction crews over it) the share of the peasants hired directly onto this
 * week's sites (labour.crewPeas, DEPEASANTING s.6) goes to the Peasants group.
 */
export function donors(world, s, p) {
  const out = donorsBase(world, s, p), L = world.labour, peas = L.crewPeas?.[s] ?? 0;
  if (!(peas > 0) || L.profIds[p] !== 'hands') return out;
  const co = L.profIds.indexOf('cottagers'), lab = L.crewLab?.[s] ?? 0, f = peas / (peas + lab);
  const res = out.map(([q, sh]) => [q, sh * (1 - f)]);
  res.push([co, f]);
  return res;
}

/** payDonors: amount for staff of p split over the donors q of p (to p itself when nobody is allocated). */
function payDonors(world, type, id, s, p, amount) {
  if (!(amount > 0)) return;
  const dn = donorsBase(world, s, p);
  if (!dn.length) { payToGroup(world, type, id, s, p, amount); return; }
  for (const [q, sh] of dn) payToGroup(world, type, id, s, q, amount * sh);
}

/** siteFill(world, tables, s) -> share of this week's construction crews hired in s (1 with no crews asked). */
export function siteFill(world, tables, s) {
  const c = world.labour.crewFill;
  if (c) return c[s];
  const LP = labourParams(tables);
  return LP.ha >= 0 ? world.labour.fillProd[s * LP.nP + LP.ha] : 1;
}

// Upper bound in destination workers. Vacancies, pay, joblessness and
// the weekly peasant quota are constraints on offers, not on qualifications.
export function qualifiedWorkers(world, LP, s, q, p) {
  if (q===p || !LP.WP[p] || p===LP.sv) return 0;
  if (p===LP.ha) return Infinity;
  const stock = world.pop?.qualifications;
  return stock ? stock[(s*LP.nP+q)*LP.nP+p]*LP.PW[p] : 0;
}

/** joblessOf(world, LP, s, p) -> jobless su of profession p (workers - employed - on a family plot). */
export function joblessOf(world, LP, s, p) {
  const g = s * LP.nP + p, H = world.households;
  return Math.max(0, workers(world, LP, s, p) - H.employed[g] - (H.onPlot ? H.onPlot[g] : 0));
}

/** payToJobless(world, tables, fromType, fromId, s, amount): over the WP groups of s by jobless su (P5 relief; plot workers are at work). */
export function payToJobless(world, tables, fromType, fromId, s, amount) {
  const LP = labourParams(tables);
  let tot = 0;
  const j = new Float64Array(LP.nP);
  for (let p = 0; p < LP.nP; p++) if (LP.WP[p]) { j[p] = joblessOf(world, LP, s, p); tot += j[p]; }
  if (!(tot > 0) || !(amount > 0)) return 0;
  for (let p = 0; p < LP.nP; p++) if (j[p] > 0) payToGroup(world, fromType, fromId, s, p, amount * j[p] / tot);
  return amount;
}

/** unemployment(world, n) -> Σ jobless ÷ Σ labour over n's states (0 with no workers; plot workers are at work, owner Q1). */
export function unemployment(world, n) {
  const H = world.households, nat = world.states.nation;
  let j = 0, l = 0;
  for (let s = 0; s < nat.length; s++) if (nat[s] === n) { j += H.jobless[s]; l += H.labour[s]; }
  return l > 0 ? j / l : 0;
}

/** monthStart(ctx): wageMonth = wage (the servants' sticky floor; stage 2 at weekOfMonth 0). */
export function monthStart(ctx) {
  const L = ctx.world.labour;
  L.wageMonth.set(L.wage);
}

/**
 * scratchOf(ctx) -> this week's labour working data: svcPaid F64 G (servant cash wages paid by each employer group),
 * coOwn F64 nS (Cottagers working Cottager-owned levels, su).
 */
export function scratchOf(ctx) {
  const G = ctx.world.households.cash.length, nS = ctx.world.dims.nStates;
  if (!ctx.scratch.lab || ctx.scratch.lab.svcPaid.length !== G) {
    ctx.scratch.lab = { svcPaid: new Float64Array(G), coOwn: new Float64Array(nS) };
  }
  return ctx.scratch.lab;
}

/** isCoOwned(LP, bd) -> a Cottager-owned level (bd.ownerGroup = the Cottagers' profession index; P4-labour s.6.2). */
export const isCoOwned = (LP, bd) => LP.co >= 0 && bd.ownerGroup === LP.co;

/** shareTarget(world, n) -> SHARE + Combination step (+ Wage boards; R8). Statistics / explain only since P10. */
export function shareTarget(world, n) {
  const N = world.nations;
  return SHARE + (COMBINATION_SHARE[N.combination?.[n] ?? 0] ?? 0) + ((N.hours?.[n] ?? 0) === WAGE_BOARDS_STEP ? WAGE_BOARDS_SHARE : 0);
}

/** targetWage(w, D, L) -> t (P4 s.4.4; the servants' wage only since P10). */
export function targetWage(w, D, Lw) {
  if (D > 0 && Lw > 0) return Math.min(2 * w, Math.max(0.5 * w, w * (1 + 0.5 * (D - Lw) / Math.min(D, Lw))));
  if (D <= 0 && Lw > 0) return 0.5 * w;
  if (Lw <= 0 && D > 0) return 2 * w;
  return w;
}

// ---------------------------------------------------------------- staff lines and building fields (P10 s.3.1)

const linesCache = new WeakMap();
/**
 * linesOf(tables, LP, bd) -> [{ p, lad, perCap }]: the building's staff lines (recipe
 * order). p = labour-market profession (a Cottager-owned level's Farmhand line counts Cottager workers as its own
 * profession, s.5.3 notes), lad = the pay ladder of the recipe's profession.
 */
export function linesOf(tables, LP, bd) {
  const r = recipeOf(tables, bd), co = isCoOwned(LP, bd);
  if (!co && linesCache.has(r)) return linesCache.get(r);
  const out = [];
  for (const x of r.staff) {
    const q = profOf(LP, x.prof);
    out.push({ p: co && q === LP.ha ? LP.co : q, lad: LP.LADDER[q], perCap: x.perCap });
  }
  if (!co) linesCache.set(r, out);
  return out;
}

/** stateBw(world, LP, lines, s) -> Σ perCap x wage[s,p] ÷ LADDER[p] ÷ Σ perCap at the state's (derived) wages (s.3.1). */
export function stateBw(world, LP, lines, s) {
  const L = world.labour, nP = LP.nP;
  let a = 0, w = 0;
  for (const x of lines) {
    if (!(x.lad > 0)) continue;
    const v = L.wage[s * nP + (x.p === LP.co ? LP.ha : x.p)];
    if (v > 0) { a += x.perCap * v / x.lad; w += x.perCap; }
  }
  if (w > 0) return a / w;
  return L.w0Fa?.[s] ?? 0;
}

/** expectedWeek(world, tables, bd, lines, bw) -> { rev, cost }: full-run week at the expected prices (pe) and wage bw (s.3.1; decisions read pe, 18 Dec 2026). */
export function expectedWeek(world, tables, bd, lines, bw) {
  const r = recipeOf(tables, bd), s = bd.state, nG = world.dims.nGoods;
  const nK = world.services?.pe ? world.services.pe.length / world.dims.nStates : 0;
  const price = (it) => (it.kind === 'good' ? world.markets.pe[s * nG + it.idx] : (world.services?.pe?.[s * nK + it.idx] ?? 0));
  const fert = world.states.fertility ? world.states.fertility[s] : yieldOf(tables, s);
  let rev = 0, cost = 0;
  for (const o of r.outputs) {
    let q = o.perCap;
    if (o.item.kind === 'good') q *= world.mods.output[s * nG + o.item.idx];
    if (r.yieldApplies) q *= fert;
    rev += q * price(o.item);
  }
  for (const x of r.inputs) cost += x.perCap * price(x.item);
  for (const x of r.runGoods) cost += x.perCap * price(x.item);
  const k = eosMult(world, tables, bd);   // economy of scale (scale.js): goods scale with throughput, staff do not
  rev *= k; cost *= k;
  for (const x of lines) cost += x.perCap * bw * x.lad;
  return { rev: rev * bd.capacity, cost: cost * bd.capacity };
}

/**
 * expectedShort(world, tables, bd, lines, bw) -> { rev, cost }: the full-staff week at the expected prices and wage bw when the
 * building gets of each input what the state's market delivered last month (goods: invest.fillLast, the mean fill of the
 * market; services: services.fill; 1 with no record). Output = MIN_THROUGHPUT + (1 - MIN_THROUGHPUT) x the lowest share (production.inputFactor); each input is paid for as far as it arrives; wages and running goods in full.
 */
export function expectedShort(world, tables, bd, lines, bw) {
  const r = recipeOf(tables, bd), s = bd.state, nG = world.dims.nGoods;
  const nK = world.services?.pe ? world.services.pe.length / world.dims.nStates : 0;
  const price = (it) => (it.kind === 'good' ? world.markets.pe[s * nG + it.idx] : (world.services?.pe?.[s * nK + it.idx] ?? 0));
  const share = (it) => Math.max(0, Math.min(1, it.kind === 'good' ? (world.invest?.fillLast?.[s * nG + it.idx] ?? 1) : (world.services?.fill?.[s * nK + it.idx] ?? 1)));
  const fert = world.states.fertility ? world.states.fertility[s] : yieldOf(tables, s);
  let rev = 0, cost = 0, low = 1;
  for (const x of r.inputs) { if (!(x.perCap > 0)) continue; const sh = share(x.item); if (sh < low) low = sh; cost += sh * x.perCap * price(x.item); }
  for (const o of r.outputs) {
    let q = o.perCap;
    if (o.item.kind === 'good') q *= world.mods.output[s * nG + o.item.idx];
    if (r.yieldApplies) q *= fert;
    rev += q * price(o.item);
  }
  rev *= MIN_THROUGHPUT + (1 - MIN_THROUGHPUT) * low;
  for (const x of r.runGoods) cost += x.perCap * price(x.item);
  const k = eosMult(world, tables, bd);   // economy of scale (scale.js): goods scale with throughput, staff do not
  rev *= k; cost *= k;
  for (const x of lines) cost += x.perCap * bw * x.lad;
  return { rev: rev * bd.capacity, cost: cost * bd.capacity };
}

/**
 * ensureStaff(world, tables, bd, opened): gives a building record the P10 fields it lacks (a new vintage, a scenario's
 * added building, an old save; s.3.1): bw from the state's wages, staff 0 (it hires), hire rate 5%, revE / costE the
 * expected full-run week. A recipe whose staff lines changed (method switch) keeps its workers by profession (carryStaff).
 */
export function ensureStaff(world, tables, bd, opened = null, methodChanged = false) {
  if (bd.plot) return;
  const LP = labourParams(tables), lines = linesOf(tables, LP, bd);
  if (!Array.isArray(bd.emp)) {
    if (!(bd.wage > 0)) bd.wage = stateBw(world, LP, lines, bd.state);
    bd.emp = new Array(lines.length).fill(0);
    bd.hireRate ??= P10.HIRE_START; bd.hireWait ??= 0; bd.cool ??= 0; bd.hireFail ??= 0;
    bd.opened ??= opened ?? world.week;
    if (bd.revE == null || bd.costE == null) {
      const e = expectedWeek(world, tables, bd, lines, bd.wage);
      bd.revE = e.rev; bd.costE = e.cost;
    }
    bd.firedMonth ??= 0; bd.excessMonth ??= 0; bd.poachedMonth ??= 0; bd.quitMonth ??= 0; bd.poachFrom ??= 0;
    bd.acct.dividend ??= 0; bd.acct.retained ??= 0; bd.acct.svc ??= 0;
  } else carryStaff(world, LP, bd, lines, methodChanged);
  bd.empP = lines.map((x) => x.p);
  bd.opened ??= opened ?? world.week;
}

/**
 * carryStaff(world, LP, bd, lines): a recipe whose staff lines changed (a method switch) keeps its workers by profession, as
 * Victoria 3 counts a building's employees per profession and fires only the over-represented ones (common/defines/00_defines.txt
 * EMPLOYMENT_PROPORTIONALITY_FIRING_EXTRA_TOLERANCE, DEFAULT_MAX_HIRING_RATE "per profession"): each profession's workers fill
 * its new lines in order up to their full staff (open capacity); the rest lose their job (noteFired). bd.empP holds each line's
 * profession; a record without it (older saves) keeps its staff when the line count is unchanged, else starts at 0.
 */
function carryStaff(world, LP, bd, lines, methodChanged) {
  const old = bd.empP, n = lines.length;
  if (!Array.isArray(old) || old.length !== bd.emp.length) {
    if (bd.emp.length !== n) bd.emp = new Array(n).fill(0);
    return;
  }
  // Passenger transport, for example, changes job counts without changing occupations.
  if (!methodChanged && old.length === n && old.every((p, l) => p === lines[l].p)) return;
  const pool = new Map();
  for (let l = 0; l < old.length; l++) if (bd.emp[l] > 0) pool.set(old[l], (pool.get(old[l]) ?? 0) + bd.emp[l]);
  const cap = Math.max(0, bd.moth > 0 ? openCap(bd) : bd.capacity), E = new Array(n).fill(0);
  for (let l = 0; l < n; l++) {
    const left = pool.get(lines[l].p) ?? 0;
    if (!(left > 0)) continue;
    E[l] = Math.min(left, lines[l].perCap * cap);
    pool.set(lines[l].p, left - E[l]);
  }
  for (const [p, x] of pool) if (x > 0) { noteFired(world, LP.nP, bd.state, p, x); bd.firedMonth = (bd.firedMonth ?? 0) + x; }
  // A level may have opened since hiring. The new method's occupations
  // and the capacity used to allocate them must describe the same instant.
  bd.capStaff = cap;
  bd.emp = E;
}

// ---------------------------------------------------------------- weekly working data

function emp(ctx) {
  const B = ctx.world.buildings.length, nS = ctx.world.dims.nStates, G = ctx.world.households.cash.length;
  const e = ctx.scratch.emp;
  if (e && e.nB === B && e.J.length === G) return e;
  ctx.scratch.emp = {
    nB: B, need: new Array(B), full: new Array(B), req: new Array(B), got: new Array(B), lay: new Uint8Array(B),
    crewNeed: new Float64Array(nS), crewGot: new Float64Array(nS), svNeed: new Float64Array(nS), svGot: new Float64Array(nS),
    J: new Float64Array(G), cut: new Array(B).fill(null),
  };
  return ctx.scratch.emp;
}

const isActive = (bd) => !bd.plot && !bd.mothballed && !bd.closed && bd.capacity > 0;
// a public building: state-owned, or a public row (school, hospital, offices) whose owners are the stand-in pool when the
// budget is off: no sales, so no margin to steer by; it pays the state's mean and hires up to 10% a week (s.5.3)
const publicRow = (tables, type) => { const i = tables.buildings?.index?.get(type); return i !== undefined && tables.buildings.rows[i].public === true; };
const isPublic = (bd, tables) => bd.ownerType === HOLDER.TREASURY || publicRow(tables, bd.type);

/**
 * nationMean(world, tables, LP) -> Float64Array[nNations x nP]: the nation's mean pay per profession over its private buildings
 * (employment-weighted, as derive does per state; 0 where nobody is employed). The construction sector (a government firm, Raymond,
 * 17 Dec 2026 night) pays this, a fixed salary as in Victoria 3.
 */
export function nationMean(world, tables, LP) {
  const nN = world.dims.nNations, nP = LP.nP, num = new Float64Array(nN * nP), den = new Float64Array(nN * nP);
  for (const bd of world.buildings) {
    if (!isActive(bd) || isPublic(bd, tables)) continue;
    const lines = linesOf(tables, LP, bd), o = world.states.nation[bd.state] * nP;
    for (let l = 0; l < lines.length; l++) {
      const x = lines[l], E = bd.emp[l];
      if (!(E > 0) || !LP.WP[x.p] || x.p === LP.sv) continue;
      num[o + x.p] += E * bd.wage * x.lad; den[o + x.p] += E;
    }
  }
  for (let g = 0; g < nN * nP; g++) num[g] = den[g] > 0 ? num[g] / den[g] : 0;
  return num;
}

/** needs(ctx): stage 2b (s.5.1). full = perCap x cap; need = full x max(run, KEEP); idle 0. */
export function needs(ctx) {
  const { world, tables } = ctx;
  const LP = labourParams(tables), e = emp(ctx), B = world.buildings;
  e.lay.fill(0); e.cut.fill(null);
  trackLandReform(world, tables);                           // DEPEASANTING s.5: emancipation week for the redemption dues
  for (let b = 0; b < B.length; b++) {
    const bd = B[b];
    bd.runPlan = bd.run;
    if (bd.plot) continue;
    ensureStaff(world, tables, bd);
    const lines = linesOf(tables, LP, bd), n = lines.length;
    const full = new Float64Array(n), need = new Float64Array(n);
    let cap = Math.max(0, bd.capacity), ru = bd.run;
    const on = isActive(bd);
    // owner answer E (16 Dec 2026): mothballed levels have no staff (workers dismissed): full staff and the KEEP floor
    // are on the open levels; ru (a share of the whole capacity) becomes the open levels' share
    if (bd.moth > 0 && on) { const K = cap; cap = openCap(bd); ru = cap > 0 ? Math.min(1, ru * K / cap) : 0; }
    for (let l = 0; l < n; l++) {
      full[l] = lines[l].perCap * cap;
      need[l] = !on ? 0 : full[l] * Math.max(ru, KEEP);
    }
    e.full[b] = full; e.need[b] = need; e.req[b] = new Float64Array(n); e.got[b] = new Float64Array(n);
    bd.capStaff = cap;
  }
}

/** pinOf(world, bd) -> active p10pin record of bd (scenario tool; replaces its signals, never money) or null. */
export function pinOf(world, bd) {
  const pins = world.labour.pins;
  if (!pins) return null;
  for (const p of pins) {
    if (p.building !== bd.id) continue;
    const from = p.from ?? 0;
    if (world.week >= from && (p.weeks == null || world.week < from + p.weeks)) return p;
  }
  return null;
}

/**
 * payLevel(H, g, pay) -> the wealth level (0..WL_MAX, fractional) one worker family of group g affords on pay a week
 * (owner answer M1 of 16 Dec 2026, AUDIT-labour L1): spendable Y = pay - payS_g x max(0, pay - payB_g) (the group's
 * saving rule per worker), λ = the basket position of Y on the group's four table baskets per worker payC_g (as
 * households.levelOf), as a Victoria 3 wealth level (labour/params.js levelOfCost). -1 while the group has no baskets yet (no heads or no workers last week).
 */
export function payLevel(H, g, pay) {
  const C = H.payC, o = g * 4;
  if (!C || !(C[o] > 0)) return -1;
  const Y = Math.max(0, pay - (H.payS?.[g] ?? 0) * Math.max(0, pay - (H.payB?.[g] ?? 0)));
  if (H.payPackages) {
    for (let l=99;l>0;l--) if (H.payPackages[g*100+l] > 0 && H.payPackages[g*100+l] <= Y) return l;
    return 0;
  }
  return levelOfCost(C, Y, o);
}

/** payRho(H, g, pay) -> payLevel ÷ (WAGE_TARGET x the group's expected level) (M1; the group's rho until it has baskets). */
export function payRho(H, g, pay) {
  const L = payLevel(H, g, pay), e = H.wlE?.[g] ?? 0;
  if (L < 0 || !(e > 0)) return H.rho ? H.rho[g] : 1;
  return L / (P10.WAGE_TARGET * e);
}

/**
 * signals(world, tables, b) -> { m, res, rho, Rs, pm } (s.5.2): margin of the revenue / cost EMAs, reserve = cash over
 * RES_WEEKS x costE, and ρ_b = Σ E_l x ρ_l ÷ Σ E_l (E all 0: ρ of the line with the largest perCap). Owner answer M1
 * (16 Dec 2026): ρ_l is the building's OWN pay, payRho(state x p_l, bw x LADDER_l): the wealth level one worker family
 * affords on it ÷ (WAGE_TARGET x expected level), so the group's jobless and plot workers no longer move it (was: the
 * whole group's households.rho = wl ÷ (WAGE_TARGET x expected), AUDIT-labour L1). A scenario pin replaces any of them
 * (pm: the margin is pinned).
 */
export function signals(world, tables, b) {
  const bd = world.buildings[b], LP = labourParams(tables);
  const sig = operatingSignals(world, bd);
  sig.rho ??= wagePressure(world.households, LP, bd, linesOf(tables, LP, bd));
  return sig;
}

function wagePressure(H, LP, bd, lines) {
  const o = bd.state * LP.nP;
  const rhoOf = (x) => payRho(H, o + x.p, (bd.wage ?? 0) * x.lad);
  let se = 0, sr = 0, big = -1, bp = -1;
  for (let l = 0; l < lines.length; l++) {
    const E = bd.emp?.[l] ?? 0;
    if (E > 0) { se += E; sr += E * rhoOf(lines[l]); }
    if (lines[l].perCap > bp) { bp = lines[l].perCap; big = l; }
  }
  return se > 0 ? sr / se : big >= 0 ? rhoOf(lines[big]) : 1;
}

// Most employers never consult the household baskets this week. A wage
// change still records pressure at the old pay, before the first change.
export function operatingSignals(world, bd) {
  const m = bd.revE > 0 ? (bd.revE - bd.costE) / bd.revE : -1;
  const Rs = P10.RES_WEEKS * Math.max(0, bd.costE ?? 0);
  const res = Rs > 0 ? bd.cash / Rs : 0;
  const out = { m, res, rho: null, Rs, pm: false };
  const pin = pinOf(world, bd);
  if (pin) {
    if (typeof pin.margin === 'number') { out.m = pin.margin; out.pm = true; }
    if (typeof pin.rho === 'number') out.rho = pin.rho;
    if (typeof pin.reserve === 'number') out.res = pin.reserve;
  }
  return out;
}

/**
 * floorOf(world, LP, bd, lines) -> floor_b (s.5.2): max(BW_MIN x w0Fa, the law floor ÷ LADDER per line). Welfare is no floor:
 * Victoria 3 tops up low earners instead (fiscal/budget.js reliefByProf; Raymond, 19 Dec 2026).
 * Raymond, 17 Dec 2026 (evening): no floor tied to peasant income (was 1.1 x plot income, DEPEASANTING s.2; Victoria 3 has
 * none). Peasant income still sets the going wage through people moving: a peasant takes a job only for JOB_SWITCH x
 * the plot income (match), and a worker paid less than the plot leaves for it (separate).
 */
export function floorOf(world, LP, bd, lines) {
  const s = bd.state;
  let f = P10.BW_MIN * (world.labour.w0Fa?.[s] ?? 0);
  for (const x of lines) {
    if (!(x.lad > 0)) continue;
    const v = HOOKS.lawWageFloor(world, s, x.p) / x.lad;
    if (v > f) f = v;
  }
  return f;
}

/**
 * decisionMargin(world, tables, bd, lines, sig, sE, sNeed) -> { m, wageShare, under }: the margin decide steers by and
 * the wage share of revenue its raise test uses (M3). A building with staff steers by its own margin (the EMAs), at any
 * size. A building with no staff has no sales to judge by (owner answer M5 of 16 Dec 2026; the 50%-of-need threshold was
 * dropped on 17 Dec 2026 as arbitrary), so m = the week it would run at today's prices, this wage and what the state's
 * markets delivered of its inputs last month (expectedShort), and wageShare = its wage bill ÷ that revenue. rev / cost
 * are that week (decide seeds the EMAs with one hiring step of it, as for a new building). A pinned margin is kept.
 */
export function decisionMargin(world, tables, bd, lines, sig, sE, sNeed) {
  let wb = 0;
  if (sNeed > 0 && !(sE > EPS) && !sig.pm) {
    const x = expectedShort(world, tables, bd, lines, bd.wage);
    for (const l of lines) wb += l.perCap * bd.wage * l.lad;
    wb *= bd.capacity;
    return { m: x.rev > 0 ? (x.rev - x.cost) / x.rev : -1, wageShare: x.rev > 0 ? wb / x.rev : 1, under: true, rev: x.rev, cost: x.cost };
  }
  for (let l = 0; l < lines.length; l++) wb += (bd.emp?.[l] ?? 0) * bd.wage * lines[l].lad;
  return { m: sig.m, wageShare: bd.revE > 0 ? wb / bd.revE : 1, under: false };
}

/**
 * Staffing (Raymond, 18 Dec 2026; prototypes/stock-equilibrium model.js settleFirm, 'partial'): every building steers its staff to a
 * target set by its expected margin m (a full week at the expected prices pe, this wage): target = full x clamp(m / TAU_HI, 0, 1).
 * Staff move ADJ of the gap a week, at most +HIRE_CAP of the current staff plus HIRE_FIXED of full staff, at least -FIRE_CAP of the
 * current staff. No severance or hiring cost. Hiring still fills only vacancies from the workers actually available (match).
 */
/** Victoria 3's BUILDING_MINIMUM_HIRING_ADJUSTMENT_FRACTION: hires under this share of full staff do not count as hiring. */
export const HIRED_MIN = 0.001;

export const STAFF = { TAU_LO: 0, TAU_HI: 0.25, ADJ: 0.25, HIRE_CAP: 0.05, HIRE_FIXED: 0.005, FIRE_CAP: 0.03 };

/** staffTarget(m, full) -> target staff of a line of full staff `full` at expected margin m (0 below TAU_LO, full from TAU_HI). */
export function staffTarget(m, full) {
  return full * Math.min(1, Math.max(0, (m - STAFF.TAU_LO) / (STAFF.TAU_HI - STAFF.TAU_LO)));
}

/** staffStep(E, target, full) -> the week's staff change of one line: a quarter of the gap, capped (+5% E + 0.5% full, -3% E). */
export function staffStep(E, target, full) {
  const d = STAFF.ADJ * (target - E);
  return Math.min(Math.max(d, -STAFF.FIRE_CAP * E), STAFF.HIRE_CAP * E + STAFF.HIRE_FIXED * full);
}

/** setWage(ctx, bd, bw, act, sig, fill): bd.wage = bw; statistics (largest step, cooldown breaks); reason 'wage'. */
function setWage(ctx, bd, bw, act, sig, fill) {
  const L = ctx.world.labour, old = bd.wage;
  if (act !== 'floor') {
    const st = old > 0 ? Math.abs(bw / old - 1) : 0;
    if (st > L.wk.maxStep) L.wk.maxStep = st;
    if (ctx.world.week - (bd.wageWk ?? -1e9) < P10.COOL) L.wk.coolBreaks += 1;
    bd.wageWk = ctx.world.week;
  }
  bd.wage = bw;
  ctx.reason({ kind: 'wage', actor: { type: 'building', id: bd.id }, act, amount: bw,
    because: [{ factor: 'margin', value: sig.m }, { factor: 'reserve_share', value: sig.res }, { factor: 'rho', value: sig.rho },
      { factor: 'fill', value: fill }, { factor: 'hire_failed', value: bd.hireFail ?? 0 }] });
}

/**
 * decide(ctx): stage 2c (s.5.3 with owner Q3), one decision per building in dense order from last week's signals.
 * m = decisionMargin (the EMA margin; with no staff, the margin of a week at the expected prices and deliveries, M5) steers the WAGE:
 * 0 floor; 1 new (no wage change in the first 2 weeks); 2 losing (m <= 10%), reserve under half, old, no cooldown:
 * cut wages 10% only if the workers are at or above 1.2 x target; 3 losing on a reserve above half: ride out;
 * 4 margin >= 20% and still >= 15% after the raise (M3), no cooldown, and the workers at or below 0.9 x target, or a
 * failed hire while employment < 50% of full staff (reference): raise 10%. Workers' wealth ρ is the building's own pay (signals, M1).
 * STAFF (18 Dec 2026, replaces the 5% lay-off steps and the hire-rate request): target = full x clamp(expected margin / 25%, 0, 1) from
 * the full week at pe (staffTarget); each line moves a quarter of the gap a week, at most +5% of its staff + 0.5% of full, at least -3%
 * of its staff (staffStep); hires are requests (req) filled from workers available, lay-offs are applied in separate (e.cut). A building
 * whose owners' cover was short last week (bd.coverShortWk) lays off 3% of its staff at once. A hiring pause (hireWait) still holds requests.
 * Public buildings pay the state's private mean (the construction sector: the nation's), never cut, request up to 10% of full staff a week, never poach.
 */
export function decide(ctx) {
  const { world, tables } = ctx;
  const LP = labourParams(tables), e = emp(ctx), B = world.buildings, L = world.labour;
  L.wk = { maxStep: 0, coolBreaks: 0, overCap: 0, splitErr: 0 };
  let natMean = null;
  for (let b = 0; b < B.length; b++) {
    const bd = B[b];
    if (!isActive(bd)) continue;
    bd.cool = Math.max(0, (bd.cool ?? 0) - 1);
    bd.hireWait = Math.max(0, (bd.hireWait ?? 0) - 1);
    const lines = linesOf(tables, LP, bd), E = bd.emp, need = e.need[b], full = e.full[b], req = e.req[b];
    let sE = 0, sFull = 0, sNeed = 0;
    for (let l = 0; l < lines.length; l++) { sE += E[l]; sFull += full[l]; sNeed += need[l]; }
    if (isPublic(bd, tables)) {
      const p0 = lines[0]?.p ?? LP.generic, lad = lines[0]?.lad ?? 1, pq = p0 === LP.co ? LP.ha : p0;
      let w = L.wage[bd.state * LP.nP + pq];
      if (bd.type === CONSTRUCTION) {                 // the construction sector: a fixed salary, the nation's mean (state mean where the nation has none)
        natMean ??= nationMean(world, tables, LP);
        const nm = natMean[world.states.nation[bd.state] * LP.nP + pq];
        if (nm > 0) w = nm;
      }
      if (w > 0 && lad > 0) bd.wage = w / lad;
      bd.floorWk = null;
      for (let l = 0; l < lines.length; l++) req[l] = Math.max(0, Math.min(need[l] - E[l], P10.HIRE_MAX * full[l]));
      continue;
    }
    const sig = operatingSignals(world, bd);
    // Raymond, 18 Dec 2026: levels that joined the building (firms.addLevels: grewWeek / grewLv) are new for NEW_AGE weeks: their
    // staff hire whatever the margin and are exempt from cuts (the wage follows the building)
    const grewAge = bd.grewWeek != null ? world.week - bd.grewWeek : Infinity;
    const grew = grewAge < P10.NEW_AGE && bd.grewLv > 0;
    const age = world.week - (bd.opened ?? -52);   // wage rules: the building's own age (joined levels share its wage; growth never blocks a cut)
    const newShare = grew ? Math.min(1, bd.grewLv / Math.max(bd.capacity, bd.grewLv)) : 0;   // the new levels' share of the open staff
    const floor = floorOf(world, LP, bd, lines);
    bd.floorWk = floor;
    const fill = sNeed > 0 ? sE / sNeed : 1;
    if (bd.wage < floor - EPS) {
      sig.rho ??= wagePressure(world.households, LP, bd, lines);
      setWage(ctx, bd, floor, 'floor', sig, fill);
    }
    const dm = decisionMargin(world, tables, bd, lines, sig, sE, sNeed);
    sig.m = dm.m;
    // an empty building restarts like a new one: its EMAs are one hiring step of the week it expects, so its own
    // results take over within a few weeks of running
    if (dm.under) { bd.revE = dm.rev * P10.LAYOFF_STEP; bd.costE = dm.cost * P10.LAYOFF_STEP; }
    // Victoria 3 subsidy (fiscal/levies.js runFullSubsidies): the treasury covers the loss, so the building acts as a
    // profitable one: no wage cut, no lay-off, hiring to full
    if (bd.subsidised) sig.m = Math.max(sig.m, P10.M_HIRE);
    // the expected margin of a full week at pe and this wage sets the staff target (a pinned margin or a subsidy replaces it)
    const xw = expectedWeek(world, tables, bd, lines, bd.wage);
    const pin = pinOf(world, bd), tauPin = typeof pin?.tau === 'number' ? pin.tau : null;     // a scenario pin may set the target share of full staff (tau: 'hold' keeps the staff)
    const mT = sig.pm ? sig.m : bd.subsidised ? 1 : xw.rev > 0 ? (xw.rev - xw.cost) / xw.rev : -1;
    const unpaid = bd.coverShortWk === world.week - 1 && !bd.subsidised;
    // Raymond, 18 Dec 2026: a building staffs only to make what sells (its sales plus refilling its shelf to normal cover):
    // unsold goods stay on its shelf and earn nothing. An empty building (dm.under) restarts by its margin alone.
    const sold = dm.under || sig.pm ? 1 : salesShare(world, tables, bd);
    // the share of full staff idled only for lack of buyers: a new buyer (a trade route, traders.spareGoods) can have it
    bd.idleSales = Math.max(0, staffTarget(mT, 1) - sold);
    const cut = new Float64Array(lines.length);
    let roomNow = 0;
    for (let l = 0; l < lines.length; l++) {
      const tgt = pin?.tau === 'hold' ? E[l] : tauPin !== null ? tauPin * full[l] : Math.min(staffTarget(mT, full[l]), sold * full[l]);
      const d = unpaid ? -STAFF.FIRE_CAP * E[l] : staffStep(E[l], Math.max(tgt, newShare * full[l]), full[l]);
      if (d < 0) { cut[l] = -d; roomNow += -d; }
      else if (bd.hireWait === 0) req[l] = Math.max(0, Math.min(d, full[l] - E[l]));
    }
    if (roomNow > EPS) {
      e.cut[b] = cut;
      ctx.reason({ kind: 'fire', actor: { type: 'building', id: bd.id }, act: 'layoff', amount: roomNow,
        because: [{ factor: unpaid ? 'unpaid_cover' : sold < 1 && sold * STAFF.TAU_HI < mT ? 'sales' : 'expected_margin', value: unpaid ? 1 : sold < 1 && sold * STAFF.TAU_HI < mT ? sold : mT }, { factor: 'reserve_share', value: sig.res }, { factor: 'margin', value: sig.m }] });
    }
    if (unpaid) { bd.hireWait = P10.NO_HIRE; bd.cool = P10.COOL; continue; }
    if (age < P10.NEW_FREEZE) { /* no wage change in a new building's first weeks */ }
    else if (sig.m <= P10.M_CUT && sig.res < P10.RES_RIDE && age >= P10.NEW_AGE && bd.cool === 0) {
      // DEPEASANTING s.2: wages are sticky downward: no cut while a vacancy is still being filled (staffed only)
      sig.rho ??= wagePressure(world.households, LP, bd, lines);
      if (sig.rho >= P10.RHO_CUT && bd.wage * (1 - P10.WAGE_STEP) >= floor - EPS && (LP.test || fill >= HIRE_NOTE)) {
        setWage(ctx, bd, bd.wage * (1 - P10.WAGE_STEP), 'fall', sig, fill);
        bd.cool = P10.COOL;
      }
    } else if (sig.m <= P10.M_CUT && sig.res >= P10.RES_RIDE) {
      // ride out: the reserve absorbs the loss
    } else if (!(sig.m <= P10.M_CUT)) {
      const empShare = sFull > 0 ? sE / sFull : 1;
      // owner answer M3 (16 Dec 2026): a raise only if the margin after it, m - WAGE_STEP x wages ÷ revenue, stays at or
      // above the hiring band (15%), so a 10% raise decided on the lagging EMA cannot land in the cut zone (AUDIT L3)
      const after = sig.m - P10.WAGE_STEP * dm.wageShare;
      // DEPEASANTING s.2: a wage rises only when the building's vacancies stayed open VAC_WEEKS weeks with no candidate at
      // the going wage (vacancies blocked by the Serfdom quota do not count; the margin test stays); the test model keeps rho.
      // Raymond, 17 Dec 2026 (evening): and only while the building is under 50% staffed (Victoria 3's
      // BUILDING_MAX_EMPLOYMENT_FRACTION_TO_RAISE_WAGES): a well-staffed building does not bid wages up for its last workers
      if (LP.test) sig.rho ??= wagePressure(world.households, LP, bd, lines);
      const vacancy = LP.test ? (sig.rho <= P10.RHO_RAISE || (bd.hireFail === 1 && empShare < P10.RAISE_EMP)) : (bd.vacWk ?? 0) >= DEP.VAC_WEEKS && empShare < P10.RAISE_EMP;
      if (sig.m >= P10.M_RAISE && after >= P10.M_HIRE && bd.cool === 0 && vacancy) {
        sig.rho ??= wagePressure(world.households, LP, bd, lines);
        setWage(ctx, bd, bd.wage * (1 + P10.WAGE_STEP), 'rise', sig, fill);
        bd.cool = P10.COOL; bd.hireWait = 0; bd.vacWk = 0;
      }
    }
  }
}

/** coOwnOf(world, tables, LP) -> F64 nS: Cottagers on Cottager-owned levels (su). */
function coOwnOf(world, tables, LP, out) {
  out.fill(0);
  for (const bd of world.buildings) {
    if (!isActive(bd) || !isCoOwned(LP, bd) || !Array.isArray(bd.emp)) continue;
    const lines = linesOf(tables, LP, bd);
    for (let l = 0; l < lines.length; l++) if (lines[l].p === LP.co) out[bd.state] += bd.emp[l];
  }
  return out;
}

/**
 * separate(ctx): stage 2d (s.5.5; owner Q5). Idle (mothballed / closed / no capacity): staff 0. Staff above full
 * (capacity wore): down to full. Glut: above 1.05 x need with the reserve under half: min(E - need, 3% of E). Lay-off
 * (decided in decide): each line's step toward its target, e.cut (at most 3% of its staff). Quits to a family plot (owner Q5, rural states): a wage line whose pay x 1.10
 * <= last week's plot income per su loses up to POACH_MAX of its staff a week to the plot (own: the same bound as
 * poaching), within the free plot jobs (P0 - P) and the profession's workers.
 */
export function separate(ctx) {
  const { world, tables } = ctx;
  const LP = labourParams(tables), nP = LP.nP, e = emp(ctx), B = world.buildings, H = world.households, L = world.labour;
  const nS = world.dims.nStates;
  const room = new Float64Array(nS), wq = new Float64Array(nS * nP), coOwn = coOwnOf(world, tables, LP, new Float64Array(nS));
  for (let s = 0; s < nS; s++) {
    for (let p = 0; p < nP; p++) {
      const g = s * nP + p, W = LP.WP[p] ? workers(world, LP, s, p) : 0;
      if (H.onPlot[g] > W) H.onPlot[g] = Math.max(0, W);     // deaths and moves: never more on a plot than workers
      wq[g] = Math.max(0, W - H.onPlot[g]);
    }
    room[s] = H.rural[s] ? Math.max(0, landOf(world, tables, s) - plotWorkers(world, tables, s, coOwn[s])) : 0;
  }
  for (let b = 0; b < B.length; b++) {
    const bd = B[b];
    if (bd.plot || !Array.isArray(bd.emp)) continue;
    const E = bd.emp;
    let sE = 0;
    for (let l = 0; l < E.length; l++) sE += E[l];
    if (!isActive(bd)) {
      if (sE > 0) {
        ctx.reason({ kind: 'fire', actor: { type: 'building', id: bd.id }, act: 'mothball', amount: sE,
          because: [{ factor: 'need', value: 0 }, { factor: 'employed', value: sE }] });
        bd.firedMonth = (bd.firedMonth ?? 0) + sE;
        { const ln = linesOf(tables, LP, bd); for (let l = 0; l < E.length; l++) noteFired(world, nP, bd.state, ln[l].p, E[l]); }
        E.fill(0);
      }
      continue;
    }
    const lines = linesOf(tables, LP, bd), full = e.full[b], need = e.need[b], s = bd.state;
    let res = null;
    const E1 = E.slice();   // staff before this week's lay-offs: glut and decided lay-offs together stay within FIRE_CAP
    for (let l = 0; l < E.length; l++) {
      if (E[l] > full[l]) { bd.excessMonth += E[l] - full[l]; E[l] = full[l]; }
      if (E[l] > (1 + P10.EXCESS_BAND) * need[l]) {
        if (res === null) res = operatingSignals(world, bd).res;
        if (res < P10.RES_RIDE) { const x = Math.min(E[l] - need[l], STAFF.FIRE_CAP * E[l]); E[l] -= x; bd.excessMonth += x; noteFired(world, nP, s, lines[l].p, x); }
      }
    }
    // lay-off (decided in decide): the line's step toward its target, at most 3% of its staff (18 Dec 2026)
    const cut = e.cut[b];
    if (cut) {
      for (let l = 0; l < E.length; l++) {
        const x = Math.min(E[l], cut[l], Math.max(0, E[l] - (1 - STAFF.FIRE_CAP) * E1[l]));
        if (x > 0) { E[l] -= x; bd.firedMonth += x; noteFired(world, nP, s, lines[l].p, x); }
      }
    }
    if (!H.rural[s] || !(room[s] > 0)) continue;
    const pw = L.plotWage[s];
    for (let l = 0; l < E.length; l++) {
      const q = lines[l].p;
      if (!LP.WP[q] || !(E[l] > 0) || !(bd.wage * lines[l].lad * P10.JOB_SWITCH <= pw)) continue;
      const g = s * nP + q;
      const x = Math.min(P10.POACH_MAX * E[l], room[s], wq[g]);
      if (!(x > 0)) continue;
      E[l] -= x; toPlot(ctx, s, q, x); wq[g] -= x; room[s] -= x; L.plotIn[s] += x; L.plotQuit[s] += x; bd.quitMonth += x;
    }
  }
}

/** allocate(L, LP, s, D, avail, jl): from[s] for demand D_p over available workers (own first, then donors, P4 s.4.2). */
function allocate(L, LP, s, D, avail, jl, un) {
  const nP = LP.nP, f0 = s * nP * nP;
  L.from.fill(0, f0, f0 + nP * nP);
  for (let p = 0; p < nP; p++) {
    const own = Math.min(avail[p], D[p]);
    L.from[f0 + p * nP + p] = own;
    jl[p] = avail[p] - own;
    un[p] = D[p] - own;
  }
  for (let p = 0; p < nP; p++) {
    for (const q of LP.donors[p]) {
      if (!(un[p] > EPS)) break;
      if (!LP.WP[q]) continue;
      const take = Math.min(un[p], jl[q]);
      if (take > 0) { L.from[f0 + p * nP + q] += take; un[p] -= take; jl[q] -= take; }
    }
  }
}

/**
 * match(ctx): stage 2e (s.5.7), per state. 1 stocks allocated over workers off the plots (own first, then donors); what
 * cannot be filled scales the lines of that profession (forced). 2 requests, pro rata, each step for every profession
 * (table order) before the next step (L4): (a) own jobless, (b) own plot workers for pay >= 1.10 x plot income, (c)
 * donors' jobless in donor order, (d) poaching:
 * requesting lines (highest pay first) take up to POACH_MAX a week of the staff of lower-paid lines (pay x 1.10 <=
 * theirs) of the same profession in other buildings, lowest paid first. 3 crews (Hands, then their donors) and servants
 * (own) from the jobless left, afresh each week. 4 allocation recomputed with all demand; jobless left -> scratch J for
 * the plots. Hire-rate adaptation (s.5.6).
 */
export function match(ctx) {
  const { world, tables } = ctx;
  const LP = labourParams(tables), nP = LP.nP, nS = world.dims.nStates, L = world.labour, H = world.households;
  const skilled = !LP.test && world.pop?.on;
  // Settled starts and old saves contain workers allocated outside their
  // profession. Recognize only those already employed before seeding skills.
  if (skilled && !world.pop.qualifications) {
    for (let s=0; s<nS; s++) for (let p=0; p<nP; p++) {
      for (const q of LP.openingDonors[p]) {
        const held = L.from[(s*nP+p)*nP+q];
        if (held>0 && LP.WP[q]) moveFamilies(ctx,s,q,p,held);
      }
    }
    updateQualifications(world, tables, LP, 0);
  }
  const allocation = !world.pop?.on ? { ...LP, donors: LP.openingDonors } : LP;
  const e = emp(ctx), B = world.buildings;
  const byState = Array.from({ length: nS }, () => []);
  for (let b = 0; b < B.length; b++) {
    const bd = B[b];
    if (!isActive(bd)) continue;
    const lines = linesOf(tables, LP, bd);
    for (let l = 0; l < lines.length; l++) byState[bd.state].push({ b, l, p: lines[l].p, lad: lines[l].lad, initial: null, given: 0 });
  }
  e.crewNeed.fill(0); e.crewGot.fill(0); e.svNeed.fill(0); e.svGot.fill(0);
  L.crewPeas ??= new Float64Array(nS); L.crewLab ??= new Float64Array(nS); L.quotaHit ??= new Uint8Array(nS);
  L.crewPeas.fill(0); L.crewLab.fill(0); L.quotaHit.fill(0);
  // no per-site crews (buildings-construction.md): sites build only with the nation's construction points, so no site posts a
  // crew need; the construction sector's own staff are its building lines. The test model has no sector, so its sites keep crews.
  if (LP.test && LP.ha >= 0) for (const st of world.sites ?? []) if (isLiveSite(st)) e.crewNeed[st.state] += crewWkOf(st) * LP.CREW;
  if (LP.sv >= 0) for (let s = 0; s < nS; s++) { let w = 0; for (let q = 0; q < nP; q++) w += H.svcWant[s * nP + q]; e.svNeed[s] = w; }
  const avail = new Float64Array(nP), jl = new Float64Array(nP), un = new Float64Array(nP), D = new Float64Array(nP);
  for (let s = 0; s < nS; s++) {
    const o = s * nP, lines = byState[s];
    for (let p = 0; p < nP; p++) {
      const W = LP.WP[p] || p === LP.co ? workers(world, LP, s, p) : 0;
      avail[p] = Math.max(0, W - (LP.WP[p] ? H.onPlot[o + p] : 0));
    }
    // 1. stocks
    D.fill(0);
    for (const x of lines) D[x.p] += B[x.b].emp[x.l];
    allocate(L, allocation, s, D, avail, jl, un);
    for (let p = 0; p < nP; p++) {
      if (!(un[p] > 1e-12 * Math.max(1, D[p]))) continue;
      const k = D[p] > 0 ? (D[p] - un[p]) / D[p] : 0;
      for (const x of lines) {
        if (x.p !== p) continue;
        const bd = B[x.b], cut = bd.emp[x.l] * (1 - k);
        bd.emp[x.l] -= cut; bd.quitMonth += cut;
      }
      D[p] -= un[p]; un[p] = 0;
    }
    // 2. requests, each step over every profession before the next step (AUDIT-labour L4; P4 s.4.2 step 1, cited by
    // P10 s.5.7: own workers for every profession first): (a) own jobless, (b) own plot workers, (c) donors' jobless
    // in table order, (d) poaching. Was: (a)-(d) per profession in table order, so an earlier profession's openings
    // took a later profession's jobless as donors before that profession's own openings were served.
    const open = (x) => e.req[x.b][x.l] - e.got[x.b][x.l];
    const fillFrom = (list, amount) => {
      let R = 0;
      for (const x of list) R += Math.max(0, open(x));
      if (!(R > 0) || !(amount > 0)) return 0;
      const give = Math.min(R, amount);
      for (const x of list) e.got[x.b][x.l] += Math.max(0, open(x)) * give / R;
      return give;
    };
    // Group in building order once. Vacancies may be filled before poaching,
    // so keep all donors separate from the initial requests.
    const RL = new Array(nP), donors = new Array(nP);
    for (let p = 0; p < nP; p++) RL[p] = [];
    for (const x of lines) {
      (donors[x.p] ??= []).push(x);
      if (e.req[x.b][x.l] > 0) RL[x.p].push(x);
    }
    for (let p = 0; p < nP; p++) if (RL[p].length) jl[p] -= fillFrom(RL[p], jl[p]);          // (a)
    for (let p = 0; p < nP; p++) {                                                           // (b) owner Q5
      if (!RL[p].length || !LP.WP[p] || !(H.onPlot[o + p] > 0)) continue;
      const el = RL[p].filter((x) => B[x.b].wage * x.lad >= P10.JOB_SWITCH * L.plotWage[s]);
      const gb = fillFrom(el, H.onPlot[o + p]);
      H.onPlot[o + p] -= gb; L.plotOut[s] += gb;
    }
    for (let p = 0; p < nP; p++) {                                                           // (c)
      if (!RL[p].length) continue;
      for (const q of LP.donors[p]) {
        if (!LP.WP[q] || !(jl[q] > 0)) continue;
        jl[q] -= fillFrom(RL[p], jl[q]);
      }
    }
    // A change of profession fills a real offer and moves the household.
    // The same worker cannot be lent to another profession at reallocation.
    const eligible = (q,p) => qualifiedWorkers(world,LP,s,q,p);
    if (skilled) for (let p=0; p<nP; p++) {
      if (!RL[p].some(x => open(x)>EPS)) continue;
      const pool = new Float64Array(nP);
      let available = 0;
      for (let q=0; q<nP; q++) {
        if (!LP.WP[q] || !(jl[q]>EPS)) continue;
        pool[q] = Math.min(eligible(q,p),jl[q]/LP.PW[q]*LP.PW[p]);
        available += pool[q];
      }
      const hired = fillFrom(RL[p],available);
      if (!(hired>0)) continue;
      for (let q=0; q<nP; q++) if (pool[q]>0) {
        const source = hired*pool[q]/available/LP.PW[p]*LP.PW[q];
        moveFamilies(ctx,s,q,p,source);
        jl[q] -= source;
      }
    }
    // (b') DEPEASANTING s.3: hires from the peasant pool. A line paying >= JOB_SWITCH x peasant income takes free peasant
    // workers; they change profession with their families (moveFamilies). Serfdom: at most 0.2% of the peasant workers
    // leave a week (quotaHit when it stopped a hire: such vacancies are not counted toward a wage rise)
    if (!LP.test && LP.co >= 0 && L.plotWage[s] > 0) {
      const lr = landReformOf(world, tables, s), free0 = freePeasants(world, tables, s);
      const quota0 = lr.quotaWeek >= 1 ? Infinity : lr.quotaWeek * workers(world, LP, s, LP.co);
      let quota = quota0, free = free0;
      for (let p = 0; p < nP && free > EPS; p++) {
        if (!RL[p].length || !LP.WP[p] || p === LP.sv) continue;
        const el = RL[p].filter((x) => open(x) > EPS && B[x.b].wage * x.lad >= P10.JOB_SWITCH * L.plotWage[s]);
        if (!el.length) continue;
        const room = Math.min(free, quota, eligible(LP.co,p));
        if (!(room > EPS)) continue;
        const gb = fillFrom(el, room);
        if (gb > 0) { moveFamilies(ctx, s, LP.co, p, gb); free -= gb; quota -= gb; }
      }
      // the quota (not the pool) was what stopped hires this week: those vacancies are not counted toward a wage rise
      if (free0 > EPS && quota <= EPS && quota0 < free0 - EPS && lines.some((x) => open(x) > EPS)) L.quotaHit[s] = 1;
    }
    for (let p = 0; p < nP; p++) {
      const rl = RL[p];
      if (!rl.length) continue;
      const req = rl.filter((x) => open(x) > EPS && !isPublic(B[x.b], tables))       // (d)
        .sort((a, c) => B[c.b].wage - B[a.b].wage || a.b - c.b || a.l - c.l);
      if (req.length) {
        const dl = donors[p].sort((a, c) => B[a.b].wage - B[c.b].wage || a.b - c.b || a.l - c.l);
        for (const r of req) {
          for (const d of dl) {
            if (!(open(r) > EPS)) break;
            if (d.b === r.b || !(B[d.b].wage * P10.JOB_SWITCH <= B[r.b].wage)) continue;
            // The same line object participates in both poaching passes.
            d.initial ??= B[d.b].emp[d.l];
            const x = Math.min(open(r), P10.POACH_MAX * d.initial - d.given, B[d.b].emp[d.l]);
            if (!(x > 0)) continue;
            B[d.b].emp[d.l] -= x; d.given += x;
            e.got[r.b][r.l] += x;
            const rb = B[r.b];
            rb.poachedMonth += x;
            rb.poachFrom = rb.poachFrom > 0 ? Math.min(rb.poachFrom, B[d.b].wage) : B[d.b].wage;
          }
        }
      }
      // Defer adding this week's hires until all switches have been
      // considered. Only incumbents can leave for a better-paid profession.
    }
    if (skilled) for (const r of lines) {
      if (!(open(r)>EPS)) continue;
      for (const d of lines) {
        if (!(open(r)>EPS)) break;
        if (d.p===r.p || !LP.WP[d.p] || !(B[d.b].emp[d.l]>EPS)) continue;
        const wage = B[d.b].wage*d.lad;
        if (wage*P10.JOB_SWITCH > B[r.b].wage*r.lad) continue;
        d.initial ??= B[d.b].emp[d.l];
        const ratio = LP.PW[r.p]/LP.PW[d.p];
        const x = Math.min(open(r),eligible(d.p,r.p),ratio*B[d.b].emp[d.l],
          ratio*(P10.POACH_MAX*d.initial-d.given));
        if (!(x>EPS)) continue;
        moveFamilies(ctx,s,d.p,r.p,x/ratio);
        B[d.b].emp[d.l] -= x/ratio;
        d.given += x/ratio;
        e.got[r.b][r.l] += x;
        B[r.b].poachedMonth += x;
        const base = wage/r.lad, old = B[r.b].poachFrom;
        B[r.b].poachFrom = old>0 ? Math.min(old,base) : base;
      }
    }
    for (const x of lines) B[x.b].emp[x.l] += e.got[x.b][x.l];
    // 3. crews (Hands, then the Hands' donors) and servants (own), afresh
    if (LP.ha >= 0 && e.crewNeed[s] > 0) {
      let left = e.crewNeed[s];
      for (const q of [LP.ha, ...LP.donors[LP.ha]]) {
        if (!(left > 0)) break;
        if (!LP.WP[q]) continue;
        const t = Math.min(left, Math.max(0, jl[q]));
        if (t > 0) { jl[q] -= t; left -= t; e.crewGot[s] += t; }
      }
      // DEPEASANTING s.6: then peasants directly (no profession change) at the crew wage, at most SITE_MAX of the state's
      // peasant workers; they give up that week's plot share (plotWorkers drops them), paid through donors()
      if (!LP.test && left > 0 && LP.co >= 0) {
        const t = Math.min(left, DEP.SITE_MAX * workers(world, LP, s, LP.co), freePeasants(world, tables, s));
        if (t > 0) { L.crewPeas[s] = t; left -= t; }
      }
    }
    if (LP.sv >= 0 && e.svNeed[s] > 0) {
      const t = Math.min(e.svNeed[s], Math.max(0, jl[LP.sv]));
      if (t > 0) { jl[LP.sv] -= t; e.svGot[s] = t; }
    }
    // 4. allocation with all demand (stocks + crews + servants); onPlot changed in (b)
    for (let p = 0; p < nP; p++) {
      const W = LP.WP[p] || p === LP.co ? workers(world, LP, s, p) : 0;
      avail[p] = Math.max(0, W - (LP.WP[p] ? H.onPlot[o + p] : 0));
    }
    D.fill(0);
    for (const x of lines) D[x.p] += B[x.b].emp[x.l];
    if (LP.ha >= 0) D[LP.ha] += e.crewGot[s];
    if (LP.sv >= 0) D[LP.sv] += e.svGot[s];
    allocate(L, allocation, s, D, avail, jl, un);
    for (let p = 0; p < nP; p++) e.J[o + p] = LP.WP[p] ? Math.max(0, jl[p]) : 0;
  }
  // Victoria 3 (00_ai.txt PRODUCTION_BUILDING_LOW_EMPLOYMENT_THRESHOLD "unless those buildings hired last week"): the week a
  // building last hired at least V3's minimum adjustment (0.1% of its full staff); investors read it (investment.js placeHold)
  for (let b = 0; b < B.length; b++) {
    const got = e.got[b], full = e.full[b];
    if (!got || !full) continue;
    let g = 0, f = 0;
    for (let l = 0; l < got.length; l++) { g += got[l]; f += full[l] ?? 0; }
    if (f > 0 && g >= HIRED_MIN * f) B[b].hiredWk = world.week;
  }
  // hire-rate adaptation (s.5.6)
  for (let b = 0; b < B.length; b++) {
    const bd = B[b];
    if (!isActive(bd) || isPublic(bd, tables)) continue;
    let r = 0, g = 0, sN = 0, sE = 0;
    for (let l = 0; l < e.req[b].length; l++) { r += e.req[b][l]; g += e.got[b][l]; sN += e.need[b][l]; sE += bd.emp[l]; }
    // DEPEASANTING s.2: weeks the building's vacancies stayed open with no candidate at the going wage (quota-blocked
    // weeks do not count); a filled request or a full staff resets
    if (!LP.test) {
      const openV = sN - sE > 0.01 * sN;
      if (!openV || (r > 0 && g >= P10.HIRE_OK * r)) bd.vacWk = 0;
      else if (!L.quotaHit[bd.state] && (r > 0 || bd.hireFail === 1)) bd.vacWk = (bd.vacWk ?? 0) + 1;
    }
    if (!(r > 0)) continue;
    const phi = g / r;
    if (phi >= P10.HIRE_OK) { bd.hireRate = Math.min(P10.HIRE_MAX, bd.hireRate + P10.HIRE_ADAPT); bd.hireFail = 0; }
    else if (phi < P10.HIRE_FAIL) {
      bd.hireRate = Math.max(P10.HIRE_MIN, bd.hireRate - P10.HIRE_ADAPT);
      if (bd.hireFail !== 1) {
        ctx.reason({ kind: 'hire', actor: { type: 'building', id: bd.id }, act: 'fail', amount: r,
          because: [{ factor: 'openings', value: r }, { factor: 'jobseekers', value: g }, { factor: 'hire_rate', value: bd.hireRate }] });
      }
      bd.hireFail = 1; bd.hireWait = P10.NO_HIRE;
    }
  }
  L.crewFill ??= new Float64Array(nS).fill(1);
  for (let s = 0; s < nS; s++) {
    L.crewLab[s] = e.crewGot[s];
    L.crewFill[s] = e.crewNeed[s] > 0 ? (e.crewGot[s] + L.crewPeas[s]) / e.crewNeed[s] : 1;
  }
}

/**
 * fitStaff(ctx): stage 8 after the month-end population change (deaths, moves, profession changes) (P10 s.5.7 step 1
 * at once, so the stocks never outnumber the people): plot workers capped at the workers; building staff, crews and
 * servants allocated again over the workers off the plots (own first, then donors); what cannot be filled scales that
 * profession's lines, crews and servants (forced, counted as quits). employed, hired and jobless follow. No money moves.
 * Owner answer NQ8 (a) of 16 Dec 2026 (WARMUP-REPORT run 4; traced: the candidate start's week-33 break at
 * jorosum:mechanics was a textile works the finance stage had mothballed whole that week: its staff stayed on its
 * lines until the next week's labour stage, and this fit skipped it, so the check's staff sum ran 0.44% over the
 * people after the month's ageing and moves): first the staff of every building that is not active (mothballed whole,
 * closed, no capacity) are let go, as the labour stage does (reason 'fire' / 'mothball', firedMonth), then the fit.
 */
export function fitStaff(ctx) {
  const { world, tables } = ctx;
  const L = world.labour, H = world.households;
  if (!L?.p10 || !H.onPlot) return;
  const LP = labourParams(tables), nP = LP.nP, nS = world.dims.nStates, B = world.buildings, e = emp(ctx);
  const byState = Array.from({ length: nS }, () => []);
  for (let b = 0; b < B.length; b++) {
    const bd = B[b];
    if (!bd.plot && !isActive(bd) && Array.isArray(bd.emp)) {
      let sE = 0;
      for (let l = 0; l < bd.emp.length; l++) sE += bd.emp[l];
      if (sE > 0) {
        ctx.reason({ kind: 'fire', actor: { type: 'building', id: bd.id }, act: 'mothball', amount: sE,
          because: [{ factor: 'need', value: 0 }, { factor: 'employed', value: sE }] });
        bd.firedMonth = (bd.firedMonth ?? 0) + sE;
        { const ln = linesOf(tables, LP, bd); for (let l = 0; l < bd.emp.length; l++) noteFired(world, nP, bd.state, ln[l].p, bd.emp[l]); }
        bd.emp.fill(0);
      }
    }
    if (!isActive(bd) || !Array.isArray(bd.emp)) continue;
    const lines = linesOf(tables, LP, bd);
    for (let l = 0; l < lines.length && l < bd.emp.length; l++) byState[bd.state].push({ b, l, p: lines[l].p });
  }
  const avail = new Float64Array(nP), jl = new Float64Array(nP), un = new Float64Array(nP), D = new Float64Array(nP);
  for (let s = 0; s < nS; s++) {
    const o = s * nP, lines = byState[s];
    for (let p = 0; p < nP; p++) {
      const W = LP.WP[p] || p === LP.co ? workers(world, LP, s, p) : 0;
      if (LP.WP[p] && H.onPlot[o + p] > W) H.onPlot[o + p] = W;
      avail[p] = Math.max(0, W - (LP.WP[p] ? H.onPlot[o + p] : 0));
    }
    D.fill(0);
    for (const x of lines) D[x.p] += B[x.b].emp[x.l];
    if (LP.ha >= 0) D[LP.ha] += e.crewGot[s];
    if (LP.sv >= 0) D[LP.sv] += e.svGot[s];
    allocate(L, LP, s, D, avail, jl, un);
    for (let p = 0; p < nP; p++) {
      if (!(un[p] > 1e-12 * Math.max(1, D[p]))) continue;
      const k = D[p] > 0 ? (D[p] - un[p]) / D[p] : 0;
      for (const x of lines) {
        if (x.p !== p) continue;
        const bd = B[x.b], cut = bd.emp[x.l] * (1 - k);
        bd.emp[x.l] -= cut; bd.quitMonth = (bd.quitMonth ?? 0) + cut;
      }
      if (p === LP.ha) e.crewGot[s] *= k;
      if (p === LP.sv) e.svGot[s] *= k;
    }
    const f0 = o * nP;
    let job = 0;
    for (let p = 0; p < nP; p++) {
      let h = 0, em = 0;
      for (let q = 0; q < nP; q++) { h += L.from[f0 + p * nP + q]; em += L.from[f0 + q * nP + p]; }
      const g = o + p;
      L.hired[g] = h; H.employed[g] = em;
      if (LP.WP[p]) { const W = workers(world, LP, s, p); L.supply[g] = W; job += Math.max(0, W - em - H.onPlot[g]); }
    }
    H.jobless[s] = job;
  }
  sumPlots(world, nP);
}

/** plotsStep(ctx): stage 2f: the jobless left after hiring move to rural family plots (plots.absorb). */
export function plotsStep(ctx) {
  const { world, tables } = ctx;
  const LP = labourParams(tables), lab = scratchOf(ctx);
  coOwnOf(world, tables, LP, lab.coOwn);
  capPlots(ctx);                                            // peasants above the plot jobs P0 (land a farm took) become jobless
  absorb(ctx, emp(ctx).J, lab.coOwn);
}

/**
 * settleGroups(ctx): end of stage 2e/2f: openings (Σ need + crews + servants), hired, supply, fills per group; employed
 * (wage jobs) and jobless (W - employed - on a plot) per group and state; plots' size; buildings' run and staff
 * fills; 'hire' reasons on staffFill crossing 0.95.
 */
export function settleGroups(ctx) {
  const { world, tables } = ctx;
  const LP = labourParams(tables), nP = LP.nP, nS = world.dims.nStates, L = world.labour, H = world.households;
  const e = emp(ctx), B = world.buildings, lab = scratchOf(ctx);
  coOwnOf(world, tables, LP, lab.coOwn);
  if (!L.coOwnS || L.coOwnS.length !== nS) L.coOwnS = new Float64Array(nS);
  L.coOwnS.set(lab.coOwn);
  L.openProd.fill(0);
  if (!L.vacant || L.vacant.length !== L.openProd.length) L.vacant = new Float64Array(L.openProd.length);   // posts asked for this week and not filled
  L.vacant.fill(0);
  const G = nS * nP, eProd = new Float64Array(G);
  for (let b = 0; b < B.length; b++) {
    const bd = B[b];
    if (!isActive(bd)) continue;
    const lines = linesOf(tables, LP, bd), o = bd.state * nP;
    for (let l = 0; l < lines.length; l++) {
      const g = o + lines[l].p;
      L.openProd[g] += e.need[b][l]; eProd[g] += bd.emp[l];
      L.vacant[g] += Math.max(0, (e.req[b]?.[l] ?? 0) - (e.got[b]?.[l] ?? 0));
    }
  }
  for (let s = 0; s < nS; s++) {
    const o = s * nP, f0 = o * nP;
    if (LP.ha >= 0) { L.openProd[o + LP.ha] += e.crewNeed[s]; eProd[o + LP.ha] += e.crewGot[s] + (L.crewPeas?.[s] ?? 0); }
    if (LP.sv >= 0) { L.openProd[o + LP.sv] += e.svNeed[s]; eProd[o + LP.sv] += e.svGot[s]; L.vacant[o + LP.sv] += Math.max(0, e.svNeed[s] - e.svGot[s]); }
    let pop = 0, lab0 = 0, job = 0;
    for (let p = 0; p < nP; p++) {
      let h = 0, em = 0;
      for (let q = 0; q < nP; q++) { h += L.from[f0 + p * nP + q]; em += L.from[f0 + q * nP + p]; }
      const g = o + p, W = LP.WP[p] ? workers(world, LP, s, p) : 0;
      L.hired[g] = h;
      L.supply[g] = W;
      L.fillProd[g] = L.openProd[g] > 0 ? Math.min(1, eProd[g] / L.openProd[g]) : 1;
      H.employed[g] = em;
      pop += H.heads[g];
      if (LP.WP[p]) { lab0 += W; job += Math.max(0, W - em - H.onPlot[g]); }
    }
    H.pop[s] = pop; H.labour[s] = lab0; H.jobless[s] = job;
  }
  sumPlots(world, nP);
  for (let b = 0; b < B.length; b++) {
    const bd = B[b], s = bd.state;
    if (bd.plot) {
      bd.capacity = plotWorkers(world, tables, s, lab.coOwn[s]);
      bd.built = Math.max(bd.built ?? 0, bd.capacity);
      bd.run = bd.capacity > 0 ? 1 : 0;
      bd.staffFill = 1;
      continue;
    }
    if (!isActive(bd)) continue;
    const lines = linesOf(tables, LP, bd), need = e.need[b], E = bd.emp;
    let sp = 0, sf = 0, se = 0, worst = -1, wf = Infinity;
    for (let l = 0; l < lines.length; l++) {
      const x = lines[l], f = need[l] > 0 ? Math.min(1, E[l] / need[l]) : 1;
      sp += x.perCap; sf += x.perCap * f; se += E[l];   // se: staff in heads; run = staff ÷ full staff (sp x capacity)
      if (f < wf) { wf = f; worst = x.p; }
    }
    const staffFill = sp > 0 ? sf / sp : 1;
    const ru = bd.runPlan ?? bd.run;
    bd.run = sp > 0 && bd.capacity > 0 ? Math.min(ru, se / (sp * bd.capacity)) : ru;
    const prev = bd.staffFill ?? 1;
    if ((staffFill < HIRE_NOTE) !== (prev < HIRE_NOTE) && worst >= 0) {
      const o = s * nP;
      ctx.reason({
        kind: 'hire', actor: { type: 'building', id: bd.id }, act: staffFill < HIRE_NOTE ? 'short' : 'staffed',
        target: { type: 'profession', id: LP.ids[worst] }, amount: staffFill,
        because: [{ factor: 'openings', value: L.openProd[o + worst] },
          { factor: 'jobseekers', value: workers(world, LP, s, worst) }],
      });
    }
    bd.staffFill = staffFill;
  }
}

/**
 * payWages(ctx): stage 2g (s.5.8). Each line: E x bw x LADDER BUILDING -> the groups
 * filling the profession (from / hired); acct.wages; noteIncome LOWER. Idle staff are paid.
 * Then servants: employer group -> Servants, svcHired = fill x svcWant, cut to cash / wage when short (P4 unchanged).
 */
export function payWages(ctx) {
  const { world, tables } = ctx;
  const LP = labourParams(tables), nP = LP.nP, L = world.labour, H = world.households;
  const lab = scratchOf(ctx), e = emp(ctx), B = world.buildings;
  for (let b = 0; b < B.length; b++) {
    const bd = B[b];
    if (!isActive(bd) || stopped(world, b)) continue;   // strikers draw no wages (design/unrest-diplomacy.md)
    const lines = linesOf(tables, LP, bd), s = bd.state, E = bd.emp;
    let w = 0;
    for (let l = 0; l < lines.length; l++) {
      const x = lines[l];
      let amt = E[l] * bd.wage * x.lad;
      if (!(amt > 0)) continue;
      payDonors(world, HOLDER.BUILDING, b, s, x.p, amt);
      w += amt;
    }
    bd.acct.wages += w;
    if (w > 0) HOOKS.noteIncome(world, INCOME.LOWER, s, w);
  }
  H.svcHired.fill(0);
  const svcPaid = lab.svcPaid;
  svcPaid.fill(0);
  if (LP.sv < 0) return;
  for (let s = 0; s < world.dims.nStates; s++) {
    const gsv = s * nP + LP.sv, wsv = L.wage[gsv], fill = e.svNeed[s] > 0 ? e.svGot[s] / e.svNeed[s] : 1;
    for (let q = 0; q < nP; q++) {
      const ge = s * nP + q, want = H.svcWant[ge];
      if (!(want > 0)) continue;
      let hired = fill * want;
      const cash = Math.max(0, H.cash[ge]);
      if (hired * wsv > cash) {
        const cut = hired - (wsv > 0 ? cash / wsv : hired);
        hired -= cut;
        H.employed[gsv] -= cut; L.hired[gsv] -= cut; L.from[gsv * nP + LP.sv] -= cut; H.jobless[s] += cut;
      }
      H.svcHired[ge] = hired;
      if (hired > 0 && wsv > 0) {
        pay(world, HOLDER.HOUSEHOLDS, ge, HOLDER.HOUSEHOLDS, gsv, hired * wsv);
        H.incomeAcc[gsv] += hired * wsv;
        svcPaid[ge] = hired * wsv;
        HOOKS.noteIncome(world, INCOME.LOWER, s, hired * wsv);
      }
    }
  }
}

/**
 * derive(ctx): stage 2i (s.5.9). wage[s, p] = Σ private lines of p: E x bw x LADDER ÷ Σ E (unchanged when nobody is
 * employed; Cottagers keep their plot value, set by setBudgets). Servants keep the P4 step: weekly toward t(D, L) (up
 * by RISE of the gap, down at once), the 1.5 x Hands cap, then max(., 0.99 x wageMonth).
 */
export function derive(ctx) {
  const { world, tables } = ctx;
  const LP = labourParams(tables), nP = LP.nP, nS = world.dims.nStates, L = world.labour, B = world.buildings;
  const num = new Float64Array(nS * nP), den = new Float64Array(nS * nP);
  for (const bd of B) {
    if (!isActive(bd) || isPublic(bd, tables)) continue;
    const lines = linesOf(tables, LP, bd), o = bd.state * nP;
    for (let l = 0; l < lines.length; l++) {
      const x = lines[l], E = bd.emp[l];
      if (!(E > 0) || !LP.WP[x.p] || x.p === LP.sv) continue;
      num[o + x.p] += E * bd.wage * x.lad; den[o + x.p] += E;
    }
  }
  for (let g = 0; g < nS * nP; g++) if (den[g] > 0) L.wage[g] = num[g] / den[g];
  if (LP.sv < 0) return;
  const e = emp(ctx);
  for (let s = 0; s < nS; s++) {
    const o = s * nP, g = o + LP.sv, w = L.wage[g], D = e.svNeed[s];
    const Lw = workers(world, LP, s, LP.sv);
    const t = targetWage(w, D, Lw);
    let w2 = w;
    if (t > w) w2 = w + RISE * (t - w); else if (t < w) w2 = t;
    if (LP.svCap >= 0 && L.wage[o + LP.svCap] > 0) w2 = Math.min(w2, Math.max(SERVANT_CAP_MULT * L.wage[o + LP.svCap], w));
    w2 = Math.max(w2, STICKY * L.wageMonth[g]);
    L.wage[g] = w2;
    const noted = L.noted[g];
    if (noted > 0 ? Math.abs(w2 / noted - 1) >= WAGE_NOTE : w2 > 0) {
      ctx.reason({
        kind: 'wage', actor: { type: 'state', id: tables.states.rows[s].id }, act: w2 >= noted ? 'rise' : 'fall',
        target: { type: 'profession', id: LP.ids[LP.sv] }, amount: w2,
        because: [{ factor: 'openings', value: D }, { factor: 'jobseekers', value: Lw }],
      });
      L.noted[g] = w2;
    }
  }
}

/** openings(ctx) = needs + decide (P4 name kept for tests and tools). */
export function openings(ctx) { needs(ctx); decide(ctx); }
/** hire(ctx) = separate + match + plots + settleGroups (P4 name kept for tests and tools). */
export function hire(ctx) { refreshLand(ctx.world, ctx.tables); separate(ctx); match(ctx); plotsStep(ctx); settleGroups(ctx); }
/** updateWages(ctx) = derive (P4 name kept). */
export function updateWages(ctx) { derive(ctx); }

/**
 * startStaff(ctx): the start hiring pass (createWorld, s.5.8): every start building (old: opened -52) gets bw from the
 * start state wages (startBuildings.wage overrides), revE / costE the expected full-run week, and E = need at run 1,
 * scaled by what the state's workers can fill (startBuildings.emp overrides).
 */
export function startStaff(ctx, given = new Map()) {
  const { world, tables } = ctx;
  const B = world.buildings;
  for (const bd of B) {
    if (bd.plot) continue;
    const g = given.get(bd.id);
    if (!Array.isArray(g?.emp)) delete bd.emp;
    if (typeof g?.wage === 'number') bd.wage = g.wage; else delete bd.wage;
    ensureStaff(world, tables, bd, -52);
    if (typeof g?.hireRate === 'number') bd.hireRate = g.hireRate;
  }
  needs(ctx);
  const e = emp(ctx);
  for (let b = 0; b < B.length; b++) {
    const bd = B[b];
    if (bd.plot) continue;
    const g = given.get(bd.id);
    if (Array.isArray(g?.emp)) bd.emp = e.need[b].length === g.emp.length ? g.emp.slice() : Array.from(e.need[b]);
    else bd.emp = Array.from(e.need[b]);
  }
  match(ctx);
  settleGroups(ctx);
  for (const bd of B) if (!bd.plot) { bd.firedMonth = 0; bd.excessMonth = 0; bd.poachedMonth = 0; bd.quitMonth = 0; }
}

/**
 * recordWeek(ctx): stage 5. Private buildings (not plots, not TREASURY-owned): vaMonth += profit + wages +
 * wages (= revenue - inputs), wbMonth += wages (statistics).
 */
export function recordWeek(ctx) {
  const { world } = ctx, L = world.labour;
  for (const bd of world.buildings) {
    if (bd.plot || bd.closed) continue;
    const pf = privateFrac(bd);                     // only the private shares' levels count (Raymond, 18 Dec 2026)
    if (!(pf > 0)) continue;
    const a = bd.acct, wb = a.wages;
    L.vaMonth[bd.state] += (a.profit + wb) * pf;
    L.wbMonth[bd.state] += wb * pf;
  }
}

/**
 * monthEnd(ctx): stage 5 at month end: va12 / wb12 EMA roll (statistics), months + 1; monthly reasons of buildings
 * (fire excess / quit, poach) and states (plots absorb / leave, s.12.1); servants' dismissal reason / alert;
 * unemployment alert on crossing UNEMP_ALERT.
 */
export function monthEnd(ctx) {
  const { world, tables } = ctx;
  const LP = labourParams(tables), L = world.labour, nS = world.dims.nStates;
  for (const bd of world.buildings) {
    if (bd.plot || !Array.isArray(bd.emp)) continue;
    let sE = 0;
    for (const x of bd.emp) sE += x;
    const fire = (act, amt) => ctx.reason({ kind: 'fire', actor: { type: 'building', id: bd.id }, act, amount: amt,
      because: [{ factor: 'employed', value: sE }] });
    if (bd.excessMonth > 1e-9) fire('excess', bd.excessMonth);
    if (bd.quitMonth > 1e-9) fire('quit', bd.quitMonth);
    if (bd.poachedMonth > 1e-9) {
      ctx.reason({ kind: 'poach', actor: { type: 'building', id: bd.id }, act: 'poach', amount: bd.poachedMonth,
        because: [{ factor: 'wage', value: bd.wage }, { factor: 'from_wage', value: bd.poachFrom }] });
    }
    bd.excessMonth = 0; bd.quitMonth = 0; bd.poachedMonth = 0; bd.firedMonth = 0; bd.poachFrom = 0;
  }
  if (L.plotIn) {
    for (let s = 0; s < nS; s++) {
      const sid = tables.states.rows[s].id, J = world.households.jobless[s];
      if (L.plotIn[s] > 1e-9) ctx.reason({ kind: 'plots', actor: { type: 'state', id: sid }, act: 'absorb', amount: L.plotIn[s],
        because: [{ factor: 'jobless', value: J }, { factor: 'plot_wage', value: L.plotWage[s] }, { factor: 'quit', value: L.plotQuit[s] }] });
      if (L.plotOut[s] > 1e-9) ctx.reason({ kind: 'plots', actor: { type: 'state', id: sid }, act: 'leave', amount: L.plotOut[s],
        because: [{ factor: 'jobless', value: J }, { factor: 'plot_wage', value: L.plotWage[s] }] });
      L.plotIn[s] = 0; L.plotOut[s] = 0; L.plotQuit[s] = 0;
    }
  }
  for (let s = 0; s < nS; s++) {
    if (L.months === 0) { L.va12[s] = L.vaMonth[s]; L.wb12[s] = L.wbMonth[s]; }
    else { L.va12[s] += (L.vaMonth[s] - L.va12[s]) / 12; L.wb12[s] += (L.wbMonth[s] - L.wb12[s]) / 12; }
    L.vaMonth[s] = 0; L.wbMonth[s] = 0;
    if (LP.sv >= 0) {
      const now = L.hired[s * LP.nP + LP.sv], last = L.svLast[s];
      if (last > 0 && now <= (1 - DISMISS_NOTE) * last) {
        ctx.reason({ kind: 'fire', actor: { type: 'state', id: tables.states.rows[s].id }, act: 'dismiss',
          target: { type: 'profession', id: 'servants' }, amount: last - now, because: [{ factor: 'hired_last_month', value: last }] });
        // night 3: "about 0 people" alerts from states with a handful of servants; alert only from 50 heads (0.05k) lost
        if (now <= (1 - DISMISS_ALERT) * last && last - now >= 0.05) ctx.alert({ kind: 'servants-dismissed', state: tables.states.rows[s].id, amount: last - now });
      }
      L.svLast[s] = now;
    }
  }
  settle(ctx);                                               // plot workers become Peasants (collapse item 7)
  L.months += 1;
  for (let n = 0; n < world.dims.nNations; n++) {
    const u = unemployment(world, n);
    if (u >= UNEMP_ALERT && L.unemp[n] < UNEMP_ALERT) ctx.alert({ kind: 'unemployment', nation: tables.nations.rows[n].id, amount: u });
    L.unemp[n] = u;
  }
}
