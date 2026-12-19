// Famine counters (weekly), births, deaths, ageing and the net natural cap (monthly): specs/P4-population.md s.5.
// Births, deaths and ageing move no money (cash per head of the group changes).

import { POP, HOUSING, COL, NCOL_FLOW } from './params.js';
import { meta, groupN } from './state.js';
import { fedWeek, pinOf } from './inputs.js';
import { weekWatch } from './distress.js';
import { solOf } from '../people.js';
import { partsOf, stepRow } from '../pm.js';
import { recipeOf } from '../production.js';

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

/** fB(fed): birth factor of the month's fed share = clamp(fed, 0.7, 1). */
export const fB = (fed) => clamp(fed, POP.FB_LO, 1);

/** fD(fed): death factor, piecewise linear: >= 1: 1; 0.85: 1.3; 0.70: 2.0; 0.55: 3.0; 0.40 and below: 4.0. */
export function fD(fed) {
  if (fed >= 1) return 1;
  if (fed >= 0.85) return 1 + (1 - fed) / 0.15 * 0.3;
  if (fed >= 0.70) return 1.3 + (0.85 - fed) / 0.15 * 0.7;
  if (fed >= 0.55) return 2.0 + (0.70 - fed) / 0.15 * 1.0;
  if (fed >= 0.40) return 3.0 + (0.55 - fed) / 0.15 * 1.0;
  return 4.0;
}

/**
 * fS(sol): death factor from the standard of living (Raymond, 17 Dec 2026: deaths follow the standard of living only;
 * food acts through it, since hunger lowers it). Piecewise linear: 0: 4.0; 10: 2.5; 20: 1.5; 30: 1.0 (a peasant on
 * a plot); 60: 0.7; 99: 0.5.
 */
export function fS(sol) {
  const X = [0, 10, 20, 30, 60, 99], Y = [4.0, 2.5, 1.5, 1.0, 0.7, 0.5];
  if (!(sol > 0)) return Y[0];
  for (let i = 1; i < X.length; i++) if (sol <= X[i]) return Y[i - 1] + (Y[i] - Y[i - 1]) * (sol - X[i - 1]) / (X[i] - X[i - 1]);
  return Y[Y.length - 1];
}

/** fI(r): income factor of births, r = real income ÷ the 1836 continent mean (P, DE15). */
export function fI(r) {
  if (r <= 1) return Math.min(1.05, 1 + 0.1 * (1 - r));
  if (r <= 2) return 1 - 0.2 * (r - 1);
  if (r <= 3) return 0.8 - 0.1 * (r - 2);
  return Math.max(0.6, 0.7 - 0.05 * (r - 3));
}

/**
 * famineWeek(ctx): weekly counters per group with people (s.5.4) and the month fed sum. Not in famine: fed < FAM_IN ->
 * cnt + 1, else 0; FAM_WEEKS -> famine on (alert famine, reason). In famine: fed > FAM_OUT -> cnt + 1, else 0; FAM_WEEKS_OUT -> famine off.
 */
export function famineWeek(ctx) {
  const { world, tables } = ctx;
  weekWatch(ctx);                                  // DEPEASANTING s.7: weeks below Subsistence (distress emigration)
  const M = meta(tables), Pp = world.pop, S = world.dims.nStates, P = M.nP;
  for (let s = 0; s < S; s++) {
    for (let p = 0; p < P; p++) {
      const g = s * P + p;
      if (!(groupN(world, g) > 0)) { Pp.famCnt[g] = 0; continue; }
      const fw = fedWeek(world, tables, s, p);
      Pp.fedSum[g] += fw;
      if (!Pp.famine[g]) {
        Pp.famCnt[g] = fw < POP.FAM_IN ? Pp.famCnt[g] + 1 : 0;
        if (Pp.famCnt[g] >= POP.FAM_WEEKS) { Pp.famine[g] = 1; Pp.famCnt[g] = 0; note(ctx, s, p, 'famine', fw); }
      } else {
        Pp.famCnt[g] = fw > POP.FAM_OUT ? Pp.famCnt[g] + 1 : 0;
        if (Pp.famCnt[g] >= POP.FAM_WEEKS_OUT) { Pp.famine[g] = 0; Pp.famCnt[g] = 0; note(ctx, s, p, 'fed', fw); }
      }
    }
  }
}

function note(ctx, s, p, act, fw) {
  const { tables, world } = ctx;
  const sid = tables.states.rows[s].id, pid = meta(tables).ids[p];
  const g = s * world.pop.nP + p, weeks = world.pop.weeksAcc + 1;
  ctx.reason({ kind: 'pop', actor: { type: 'state', id: sid }, act, target: { type: 'profession', id: pid }, amount: fw,
    because: [{ factor: 'fed_avg', value: world.pop.fedSum[g] / weeks }, { factor: 'weeks', value: act === 'fed' ? POP.FAM_WEEKS_OUT : POP.FAM_WEEKS }] });
  // night 3: groups of under 10 people (Gentry of 0.7 people in Joryorvale) swing between fed 0 and 1 week to week and raised
  // red famine alerts; the famine state and reason record stay, only the alert needs 10 people or more
  if (act === 'famine' && groupN(world, g) >= 0.01) ctx.alert({ kind: 'famine', state: sid, profession: pid, fed: fw });
}

/**
 * workMortality(world, tables, M) -> Float64Array(nStates x nP): per group, Σ over the buildings it works in of the extra
 * mortality of their method steps (step.mortality, Victoria 3's building_<pop>_mortality_mult, e.g. Worker exploitation)
 * x the workers employed there, divided by the group's working-age people: the share by which its death rate rises.
 * The whole group (families too) dies faster, as a V3 pop does. Zero when no step carries a mortality.
 */
export function workMortality(world, tables, M) {
  const S = world.dims.nStates, P = M.nP, out = new Float64Array(S * P);
  if (!tables.methodsteps) return out;
  const profRows = tables.professions?.rows ?? [];
  for (const bd of world.buildings) {
    if (bd.closed || bd.plot || !Array.isArray(bd.emp)) continue;
    const parts = partsOf(tables, bd.method);
    if (!parts) continue;
    let m = 0;
    for (const g of ['power', 'labour', 'secondary']) m += (parts[g] ? stepRow(tables, parts[g])?.mortality : 0) || 0;
    if (!(m > 0)) continue;
    const staff = recipeOf(tables, bd).staff;
    for (let l = 0; l < staff.length; l++) {
      const p = M.ids.indexOf(profRows[staff[l].prof]?.id);
      if (p >= 0 && bd.emp[l] > 0) out[bd.state * P + p] += m * bd.emp[l];
    }
  }
  const n = world.pop.n;
  for (let g = 0; g < S * P; g++) out[g] = out[g] > 0 && n[g * 3 + 1] > 0 ? Math.min(1, out[g] / n[g * 3 + 1]) : 0;
  return out;
}

/**
 * month(ctx, I, C, mf): births, deaths (net cap), ageing for every group with people (s.5.2-5.5).
 * C: city.update result (cityShare, svCity per state). Writes pop.n, pop.dRate, flows.pop born / died.
 */
export function month(ctx, I, C, mf) {
  const { world, tables } = ctx;
  const M = meta(tables), Pp = world.pop, S = world.dims.nStates, P = M.nP, n = Pp.n;
  const fl = world.flows.pop, nat = world.states.nation;
  const refInc = Pp.ref.income > 0 ? Pp.ref.income : 0;
  const k = mf / 12;
  const wm = workMortality(world, tables, M);   // working conditions (V3 building mortality): 0 unless a method step carries it
  for (let s = 0; s < S; s++) {
    let workers = 0;
    for (let p = 0; p < P; p++) workers += n[(s * P + p) * 3 + 1] * M.pw[p];
    const fl0 = Pp.freeLand[s];
    const frontier = 1 + POP.FRONTIER * (fl0 > 0 ? (workers > 0 ? Math.min(1, fl0 / (0.1 * workers)) : 1) : 0);
    const pcs = pinOf(world, tables, 'cityShare', s);
    const cs = pcs !== undefined ? pcs : C.cityShare[s];
    const cov = Pp.cov[s];
    const slumK = world.nations.housing[nat[s]] === HOUSING.CODES ? POP.SLUM_D_CODES : POP.SLUM_D;
    const health = world.nations.health[nat[s]];
    const born = new Float64Array(P);
    for (let p = 0; p < P; p++) {
      const g = s * P + p, o = g * 3;
      const N = n[o] + n[o + 1] + n[o + 2];
      if (!(N > 0)) { Pp.dRate[g] = 0; continue; }
      const c = M.prof[p];
      const fed = I.fed[g];
      const pr = pinOf(world, tables, 'r', s, p);
      const r = pr !== undefined ? pr : refInc > 0 ? I.realIncome[g] / refInc : 1;
      const B = POP.B0 * fB(fed) * (1 - POP.LIT_B * Pp.lit[g]) * (1 - POP.CITY_B * cs) * fI(r) * frontier * c.births;
      let births = B / 1000 * N * k;
      // city death factor (s.5.3): city groups (1.25 - 0.25 cov)(1 + 0.2 slumShare); servants by svCity; country 1
      const cityF = POP.CITY_D - POP.COVER_D * cov;
      let fC = 1;
      if (c.city === 1 && !c.ownHouse) {
        const slumShare = N > 0 ? Pp.slum[g] / N : 0;
        fC = cityF * (1 + slumK * slumShare);
      } else if (c.city === 'sv') fC = C.svCity[s] * cityF + (1 - C.svCity[s]);
      // deaths follow the standard of living, not the food eaten (a group with no spending level yet: factor 1)
      const ps = pinOf(world, tables, 'sol', s, p);
      const sol = ps !== undefined ? ps : (world.households.wl?.[g] > 0 ? solOf(world, g) : -1);
      const D = Math.max(POP.DMIN, POP.D0 * (sol >= 0 ? fS(sol) : 1) * health * fC) * (1 + wm[g]);
      Pp.dRate[g] = D;
      const d = [0, 0, 0];
      let deaths = 0;
      for (let a = 0; a < 3; a++) { d[a] = POP.MAGE[a] * D / 1000 * n[o + a] * k; deaths += d[a]; }
      // net cap on births - normal deaths (epidemic deaths are outside it, DE11)
      const lo = POP.NET_LO * N * k, hi = POP.NET_HI * N * k;
      if (births - deaths < lo && deaths > 0) {
        const kk = (births - lo) / deaths;
        for (let a = 0; a < 3; a++) d[a] *= kk;
        deaths = births - lo;
      } else if (births - deaths > hi) births = deaths + hi;
      for (let a = 0; a < 3; a++) { n[o + a] = Math.max(0, n[o + a] - d[a]); }
      const to = c.birthsTo === 'hands' && M.ha >= 0 ? M.ha : p;
      born[to] += births;
      fl[s * NCOL_FLOW + COL.BORN] += births;
      fl[s * NCOL_FLOW + COL.DIED] += deaths;
    }
    for (let p = 0; p < P; p++) {
      const o = (s * P + p) * 3;
      // ageing after deaths (s.5.5): child -> work 0.049 a year, work -> old 0.013 a year; this month's newborn
      // join the children after ageing (they are 0 years old)
      const up1 = POP.UP_CHILD * n[o] * k, up2 = POP.UP_WORK * n[o + 1] * k;
      n[o] += born[p] - up1; n[o + 1] += up1 - up2; n[o + 2] += up2;
    }
  }
}
