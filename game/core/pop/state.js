// P4-population world shape and start (specs/P4-population.md s.1, s.11; R3, R6, R8).
//   initPopShape(world, tables): createWorld (after P4-labour's initShape). Every array, zero people.
//   initPop(world, tables, rng): createSim (option pop, default true): start people, literacy, free land, cholera
//   levels, hungry spells; sets pop.on = 1 (runPopulation / popWeekly do nothing while it is 0).
//   idx(world, s, p, a) -> cell of pop.n (a: 0 child 0-14, 1 work 15-59, 2 old 60+).

import { POP, PROF, PROF_DEFAULT, MIX_FAMILY, profileOf, NCOL_FLOW, NCOL_MONTH } from './params.js';
import { listServices } from '../state.js';
import { heads as facadeHeads } from '../people.js';

/** idx(world, s, p, a) -> index into pop.n. */
export const idx = (world, s, p, a) => (s * world.pop.nP + p) * 3 + a;

const metaCache = new WeakMap();
/**
 * meta(tables) -> static data (cached per tables; never saved): profession ids and constants, key profession
 * indices (-1 when absent), region profiles, the lodging service index, test-model flag.
 */
export function meta(tables) {
  let m = metaCache.get(tables);
  if (m) return m;
  const rows = tables.professions?.rows ?? [];
  const nP = Math.max(1, rows.length);
  const ids = rows.length ? rows.map((r) => r.id) : ['people'];
  const test = !tables.methods;
  const prof = ids.map((id) => PROF[id] ?? PROF_DEFAULT);
  const pi = (id) => ids.indexOf(id);
  const pw = Float64Array.from(prof, (c) => (test ? 1 : c.pw));       // R2: test model 1
  const wageMult = Float64Array.from(rows.length ? rows : [{}], (r) => (typeof r.wageMultiplier === 'number' ? r.wageMultiplier : 1));
  const regions = (tables.overseas_regions?.rows ?? []).map((r) => ({ id: r.id, row: r, prof: profileOf(r.id) }));
  const svc = listServices(tables);
  m = Object.freeze({
    nP, ids, test, prof, pw, wageMult, regions, nR: regions.length,
    co: pi('cottagers'), fa: pi('farmhands'), sv: pi('servants'), ha: pi('hands'), op: pi('operatives'),
    me: pi('mechanics'), bk: pi('bookkeepers'), mr: pi('merchants'), pf: pi('professionals'),
    pr: pi('proprietors'), ge: pi('gentry'),
    lodging: svc.findIndex((x) => x.id === 'lodging'), nK: svc.length,
  });
  metaCache.set(tables, m);
  return m;
}

/** Law mirrors and nation fields this package reads or owns (R8: create with the defaults if absent). */
function ensureNations(world) {
  const N = world.dims.nNations, nat = world.nations;
  for (const [k, v] of Object.entries(POP.LAW_DEFAULTS)) if (!nat[k]) nat[k] = new Int8Array(N).fill(v);
  if (!nat.quarantine) nat.quarantine = new Uint8Array(N);
  if (!nat.consent) nat.consent = new Uint8Array(N);
  if (!nat.health) nat.health = new Float64Array(N).fill(1);
}

/** initPopShape(world, tables): world.pop (zero people), flows.pop, households.heads / adults, nation fields. */
export function initPopShape(world, tables) {
  const M = meta(tables);
  const S = world.dims.nStates, P = M.nP, R = M.nR, N = world.dims.nNations, G = S * P;
  const F = (n) => new Float64Array(n);
  world.pop = {
    on: 0,                       // 1 after initPop (createSim option pop)
    nP: P,                       // professions per state in these arrays
    n: F(G * 3),                 // people (thousands) per state x profession x age
    lit: F(G),                   // literacy of people 15+ (R6)
    city: F(G), slum: F(G),      // rent-paying city people / slum dwellers per group
    E: F(G), lsExpect: F(G),     // 5-year consumption memory (real spend per head per month), points added to ls
    fedSum: F(G),                // month sum of weekly fed shares
    famCnt: new Int16Array(G), famine: new Uint8Array(G), poorMonths: new Int16Array(G),
    dRate: F(G),                 // last month's normal death rate (per thousand a year, before the net cap; report)
    places: F(S), cov: F(S), pressure: F(S), crowd: F(S), // H (thousand places), sanitation cover, pressure, kappa
    lodgAcc: F(S), trafficAcc: F(S), portAcc: F(S),       // month accumulators
    rentAvg: F(S), rentCap: F(S), freeLand: F(S),
    cholera: new Int16Array(S), immune: new Int32Array(S), cholSrc: new Int8Array(S), cholDead: F(S),
    pressHigh: new Uint8Array(S), // pressure above 70 with Ā > 0.5 at the last month end (alert on crossing)
    outRing: F(S * 12), outNoted: F(S).fill(1),
    weeksAcc: 0,
    ties: F(S * S), migNoted: F(S * (S + R)),
    abroad: F(S * R), abroad5: F(S * R), abroad10: F(S * R), arrived: F(N * R), immNoted: F(N * R),
    regionChol: F(R),
    hungry: {},                  // { regionId: { from, to } } (old realms' hungry spell, drawn at initPop)
    ref: { set: 0, income: 0, handWage: 0 },
    profNoted: F(S * 64),        // last recorded monthly flow per state x rule slot (reasons on change)
    month: F(S * NCOL_MONTH), year: F(S * NCOL_FLOW), lastYear: F(S * NCOL_FLOW),
    switch: { vital: 1, professions: 1, migration: 1, overseas: 1, epidemics: 1 },
    pin: null,
  };
  world.flows.pop = F(S * NCOL_FLOW);
  const H = world.households;
  if (!H.heads || H.heads.length !== G) H.heads = F(G);
  if (!H.adults || H.adults.length !== S) H.adults = F(S);
  ensureNations(world);
}

/**
 * initPop(world, tables, rng): start people from households.heads[g] (P4-labour) or the façade stand-in
 * (households.pop[s] x share1836[p]) x the s.2 age mix; test model: every start person in the work age (R3).
 * Literacy: states row literacy ?? nations row literacy ?? 0.30 (R6). A frozen start (startHouseholds ages / lit, owner
 * answer to WARMUP-REPORT Q-A (a)) gives each group's age shares and literacy instead. freeLand from states rows. Region cholera
 * levels from the profiles; old realms' hungry spell: start year uniform 1845-1848, 2-4 years (stream population).
 */
export function initPop(world, tables, rng) {
  if (!world.pop) initPopShape(world, tables);
  ensureNations(world);
  const M = meta(tables), Pp = world.pop, S = world.dims.nStates, P = M.nP;
  const H = world.households;
  let any = false;
  for (let g = 0; g < S * P; g++) if (H.heads[g] > 0) { any = true; break; }
  for (let s = 0; s < S; s++) {
    const row = tables.states.rows[s], nrow = tables.nations.rows[world.states.nation[s]];
    const lit = typeof row.literacy === 'number' ? row.literacy : typeof nrow?.literacy === 'number' ? nrow.literacy : POP.LIT_DEFAULT;
    Pp.freeLand[s] = typeof row.freeLand === 'number' ? row.freeLand : 0;
    for (let p = 0; p < P; p++) {
      const g = s * P + p;
      const heads = any ? H.heads[g] : facadeHeads(world, s, p);
      // owner answer to WARMUP-REPORT Q-A (a), 16 Dec 2026: a group with a frozen age split (startHouseholds ages, kept
      // by initPeople as households.startAges) and literacy (startLit) starts as stage A left it, not re-split by the mix
      const A = H.startAges, fz = A && A[g * 3] + A[g * 3 + 1] + A[g * 3 + 2] > 0;
      const mix = fz ? [A[g * 3], A[g * 3 + 1], A[g * 3 + 2]] : M.test ? [0, 1, 0] : (M.prof[p].mix ?? MIX_FAMILY);
      for (let a = 0; a < 3; a++) Pp.n[g * 3 + a] = Math.max(0, heads) * mix[a];
      Pp.lit[g] = H.startLit?.[g] >= 0 ? H.startLit[g] : lit;
    }
  }
  const st = rng.stream('population');
  M.regions.forEach((r, i) => {
    Pp.regionChol[i] = r.prof?.chol ?? 0;
    const push = r.prof?.push;
    if (push?.kind === 'hungry') {
      const from = push.from[0] + st.int(push.from[1] - push.from[0] + 1);
      const len = push.len[0] + st.int(push.len[1] - push.len[0] + 1);
      Pp.hungry[r.id] = { from, to: from + len };
    }
  });
  Pp.on = 1;
  syncTotals(world);
}

/** syncHeads(world, g): households.heads[g] = Σ ages of group g (R3). */
export function syncHeads(world, g) {
  const n = world.pop.n, o = g * 3;
  world.households.heads[g] = n[o] + n[o + 1] + n[o + 2];
}

/** syncTotals(world): households.heads for every group and households.adults[s] = Σ work + old (R3). */
export function syncTotals(world) {
  const S = world.dims.nStates, P = world.pop.nP, n = world.pop.n, H = world.households;
  for (let s = 0; s < S; s++) {
    let ad = 0;
    for (let p = 0; p < P; p++) {
      const o = (s * P + p) * 3;
      H.heads[s * P + p] = n[o] + n[o + 1] + n[o + 2];
      ad += n[o + 1] + n[o + 2];
    }
    H.adults[s] = ad;
  }
}

/** groupN(world, g) -> people of group g (all ages). */
export const groupN = (world, g) => { const n = world.pop.n, o = g * 3; return n[o] + n[o + 1] + n[o + 2]; };

/** stateN(world, s) -> people of state s. */
export function stateN(world, s) {
  const P = world.pop.nP, n = world.pop.n;
  let t = 0;
  for (let i = s * P * 3; i < (s + 1) * P * 3; i++) t += n[i];
  return t;
}
