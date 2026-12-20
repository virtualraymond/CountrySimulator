// Research: points, experience, spread, costs, spending (P6-research s.2-4, s.7). Month end, politics slot, after the
// trade book roll and before politics (tick.js). Every unlock is read live through gates.js; learn() only sets the bit.
//
// world.research (saved; nT = techs rows, nN nations, nS states):
//   prog F64 nN x nT, pool F64 nN, queue I16 nN x 4 (-1 empty), auto U8 nN, rate F64 nN, src F64 nN x 5 (base, universities, laboratories, patents, above the cap),
//   exp F64 nN x nT, cost F64 nN x nT, spread F64 nN x nT, lit F64 nS, extraUni F64 nN, fund F64 nN,
//   first I16 nT, firstWeek I32 nT, orders [], licences [], royaltyMonth F64 nN, orderSeq,
//   idle U8 nN (research-idle alert sent), statWeek / added / paid / sunk (this week's point flows, RESEARCH_CHECK)
// Units: RP a week (rate, src); RP (prog, pool, cost); money in the payer's currency (licences, royalties).

import { MONTH_WEEKS, dateOf } from '../state.js';
import { treeOf, FLAG_STEAM, FLAG_BANK } from './tree.js';
import { methodOpen } from './gates.js';
import * as people from '../people.js';
import { processOrders, payRoyalties } from './licences.js';
import { tradeYear } from '../trade/book.js';
import { techId, techniqueRow } from '../pm.js';
import { NLG, L as LG } from '../politics/consts.js';
import { fx as principleFx } from '../politics/principles.js';
import { schoolsLevel } from '../progress/schools.js';
import { inFactorOf } from '../progress/public.js';
import { QUEUE } from './consts.js';

export const AHEAD = 0.25;            // defines/00_defines.txt NTechnology TECH_AHEAD_OF_TIME_PENALTY_FACTOR = 0.25: per unknown tech of an earlier era in the branch, x eras apart
// Innovation is Victoria 3's rule (Raymond 18 Dec 2026; design production-methods-tech.md): a base, plus universities,
// capped by literacy; Innovation above the cap speeds tech spread. V3 files quoted per constant.
export const BASE_RP = 50;            // static_modifiers/00_code_static_modifiers.txt base_values: country_weekly_innovation_add = 50
export const CAP_BASE = 50;           // same: country_weekly_innovation_max_add = 50
export const CAP_LIT = 150;           // country_literacy_rate (scales with literacy): country_weekly_innovation_max_add = 150
export const UNI_RP = 1;              // production_methods/07_government.txt pm_scholastic_education: 1 per staffed level (a university's
                                      // own Innovation is its method's: Philosophy department 1.5, Analytical philosophy 2; methods.json)
export const LAB_RP = 2;              // pm_analytical_philosophy_department: 2 (our laboratory takes V3's top university method)
export const SPREAD_V3_BASE = 25;     // base_values: country_tech_spread_add = 25
export const SPREAD_V3_LIT = 75;      // country_literacy_rate: country_tech_spread_add = 75 (x literacy)
export const SPREAD_EXCESS = 0.2;     // excess_innovation: country_tech_spread_add = 0.2 per point above the cap
export const PRESS_SPREAD = Object.freeze([-0.15, -0.10, 0, 0.25]);   // laws/02_free_speech.txt country_tech_spread_mult by Free Speech step: outlawed dissent, censorship, right of assembly, protected speech
export const PAT_STRONG_RP = 1.10;    // Strong patents: research x1.10 (design)
export const EXP_MAX = 0.35;          // full experience discount (design)
export const EXP_FULL = 40;           // levels for full experience (P)
export const EXP_LAG = 1 / 24;        // monthly approach (P)
export const BANK_PER_LEVEL = 10000;  // bank loans per experience level (P)
export const SPREAD_NB = 0.06;        // neighbour knows it (P)
export const SPREAD_TRADE = 0.01;     // per TRADE_UNIT of yearly trade, gold value (P)
export const TRADE_UNIT = 100000;
export const SPREAD_PACT = 0.04;      // pact partner knows it (P)
export const SPREAD_CAP = 0.40;       // spread cap before patents (P)
export const ABSORB_LIT = 60;         // literacy % for full absorption (design)
export const DISC_CAP = 0.70;         // total discount cap (design)
export const PAT_NONE = 1.5;          // own Patents = none: spread x1.5 (P)
export const PAT_STRONG = 0.5;        // inventor's Strong patents: everyone else's spread x0.5 (P)
export const PAT_YEARS_W = 780;       // for 15 years (P)
export { QUEUE };   // research/consts.js
export const SRC = Object.freeze({ UNI: 0, LAB: 1, PUBLIC: 2, PRESS: 3, ACADEMY: 4 });
export const NSRC = 5;
export const DEFAULT_LIT = 0.30;      // stand-in literacy (P; R6)
const PATENTS = { NONE: 0, REGISTRY: 1, STRONG: 2 };

const tid = (tables, t) => tables.techs.rows[t].id;
const nid = (tables, n) => tables.nations.rows[n].id;
const patentsOf = (world, n) => world.nations.patents?.[n] ?? PATENTS.REGISTRY;

/**
 * initResearch(world, tables): world.research; nations.tech when absent (finance off); E at target; costs.
 * Without a techs table (test maps unless the scenario's `techTable: "full"`) research is off: no world.research, so
 * Phase 1-3 worlds, goldens and saves stay as they were.
 */
export function initResearch(world, tables) {
  if (!tables.techs?.rows?.length) return;
  const tr = treeOf(tables);
  const nN = world.dims.nNations, nS = world.dims.nStates, nT = tr.nT;
  if (!world.nations.tech || world.nations.tech.length !== nN * nT) {
    const tech = new Uint8Array(nN * nT);
    tables.nations.rows.forEach((r, n) => {
      for (const id of r.techs ?? []) { const t = tables.techs?.index.get(id); if (t !== undefined) tech[n * nT + t] = 1; }
    });
    world.nations.tech = tech;
  }
  const f = (k) => new Float64Array(k);
  world.research = {
    prog: f(nN * nT), pool: f(nN), queue: new Int16Array(nN * QUEUE).fill(-1), auto: new Uint8Array(nN).fill(1),
    rate: f(nN), src: f(nN * NSRC), exp: f(nN * nT), cost: f(nN * nT), spread: f(nN * nT),
    lit: Float64Array.from(tables.states.rows, (r) => r.literacy ?? DEFAULT_LIT),
    extraUni: f(nN), fund: f(nN).fill(1),
    first: new Int16Array(nT).fill(-1), firstWeek: new Int32Array(nT).fill(-1),
    orders: [], licences: [], royaltyMonth: f(nN), orderSeq: 0,
    idle: new Uint8Array(nN),
    statWeek: -1, added: f(nN), paid: f(nN), sunk: f(nN),
  };
  world.research.exp.set(expTargets(world, tables));     // no warm-up at the start
  computeSources(world, tables);
  refresh(world, tables);
}

// ---------------------------------------------------------------- research points (s.3)

/** literate(world, n) -> { L, people } of nation n: L = Σ_s pop_s x 1000 x lit_s. */
export function literate(world, n) {
  const pop = world.households.pop, lit = world.research.lit, sn = world.states.nation;
  let L = 0, P = 0;
  for (let s = 0; s < world.dims.nStates; s++) {
    if (sn[s] !== n) continue;
    L += pop[s] * 1000 * lit[s];
    P += pop[s] * 1000;
  }
  return { L, people: P };
}

/** innovationCap(litPct) -> V3's weekly cap: 50 + 150 x literacy share. */
export const innovationCap = (litPct) => CAP_BASE + CAP_LIT * Math.max(0, Math.min(100, litPct)) / 100;
/** capPrinciple(world, n) -> what Advanced research 3 adds to nation n's weekly cap: 5 a Schools institution level (V3 power_bloc_principles
 *  principle_advanced_research_3 institution_modifier country_weekly_innovation_max_add = 5; an institution_modifier applies once per level). */
export const capPrinciple = (world, n) => principleFx(world, n, 'innovCap') * schoolsLevel(world, n);   // Schools institution level, 0-5 (core/progress/schools.js schoolsLevel)
/** innovationCapOf(world, n) -> nation n's weekly cap: innovationCap(literacy) + capPrinciple. */
export const innovationCapOf = (world, n) => innovationCap(litPctOf(world, n)) + capPrinciple(world, n);

/** spreadMult(world, n, litPct) -> V3's spread multiplier on our spread discount: the free-speech law step, and Innovation
 * above the cap (excess_innovation adds 0.2 spread a point onto V3's base 25 + 75 x literacy: the same share here). */
export function spreadMult(world, n, litPct) {
  const press = 1 + (PRESS_SPREAD[world.politics?.law?.[n * NLG + LG.PRESS]] ?? 0);   // no politics (test worlds): x1
  const excess = Math.max(0, -(world.research?.src?.[n * NSRC + 4] ?? 0));
  return press * (1 + principleFx(world, n, 'spread') * schoolsLevel(world, n)) * (1 + SPREAD_EXCESS * excess / (SPREAD_V3_BASE + SPREAD_V3_LIT * litPct / 100));   // x Advanced research (V3 institution_modifier country_tech_spread_mult: 1 + spread x Schools level)
}

/** R6: refresh research.lit from people.literacy (heads-weighted over professions) when world.pop exists. */
function refreshLiteracy(world, tables) {
  if (!world.pop?.on) return;                 // seam-1: world.pop always has its shape; on = P4-population running
  const nP = people.nProf(tables), lit = world.research.lit;
  for (let s = 0; s < world.dims.nStates; s++) {
    let h = 0, l = 0;
    for (let p = 0; p < nP; p++) { const x = people.heads(world, s, p); h += x; l += x * people.literacy(world, s, p); }
    if (h > 0) lit[s] = l / h;
  }
}

/** rateOf(world, tables, n) -> { rate, src: [base, uni, lab, patents, above cap (<= 0)], produced, cap } RP a week;
 * rate = Σ src = min(produced, cap), produced = (base + universities + laboratories) x Strong patents. */
export function rateOf(world, tables, n) {
  return sourceTotals(world, tables, n)[n];
}

// Visit each workplace once per week, preserving building order within a nation.
function sourceTotals(world, tables, only = -1) {
  const tr = treeOf(tables), R = world.research, sn = world.states.nation;
  const totals = Array.from({ length: world.dims.nNations }, (_, n) => {
    const fund = 0.5 + 0.5 * R.fund[n];
    return { uni: R.extraUni[n] * UNI_RP * fund, lab: 0, fund };
  });
  for (let b = 0; b < world.buildings.length; b++) {
    const bd = world.buildings[b], n = sn[bd.state];
    if (!totals[n] || (only >= 0 && n !== only)) continue;
    const ty = tables.buildings?.index?.get(bd.type) ?? -1;
    if (ty < 0 || (ty !== tr.uniType && ty !== tr.labType)) continue;
    const staffed = bd.capacity * people.staffFill(world, b) * inFactorOf(bd);
    if (ty === tr.uniType) totals[n].uni += staffed * (techniqueRow(tables, techId(tables, bd.method))?.innovation || UNI_RP) * totals[n].fund;
    else totals[n].lab += staffed * LAB_RP;
  }
  for (let n = 0; n < totals.length; n++) if (only < 0 || only === n)
    totals[n] = cappedRate(world, n, totals[n]);
  return totals;
}

function cappedRate(world, n, { uni, lab }) {
  const raw = BASE_RP + uni + lab;
  const produced = raw * (patentsOf(world, n) === PATENTS.STRONG ? PAT_STRONG_RP : 1);
  const cap = innovationCapOf(world, n);
  const rate = Math.min(produced, cap);
  return { rate, src: [BASE_RP, uni, lab, produced - raw, rate - produced], produced, cap };
}

function computeSources(world, tables) {
  const R = world.research, totals = sourceTotals(world, tables);
  for (let n = 0; n < world.dims.nNations; n++) {
    const { rate, src } = totals[n];
    R.rate[n] = rate;
    for (let k = 0; k < NSRC; k++) R.src[n * NSRC + k] = src[k];
  }
}

// ---------------------------------------------------------------- experience (s.3)

/** bestByType(world, tables, n) -> Int32Array per building type: methods index of the best open method, -1 none. */
function bestByType(world, tables, n) {
  const B = tables.buildings?.rows ?? [], M = tables.methods;
  const best = new Int32Array(B.length).fill(-1), order = new Float64Array(B.length).fill(-Infinity);
  if (!M) return best;
  for (let i = 0; i < M.rows.length; i++) {
    const m = M.rows[i], ty = tables.buildings.index.get(m.building);
    if (ty === undefined || !methodOpen(world, tables, n, i)) continue;
    if (m.order > order[ty]) { order[ty] = m.order; best[ty] = i; }
  }
  return best;
}

/**
 * expTargets(world, tables) -> F64 nN x nT: target = min(1, X / 40). X = Σ cap of buildings of the tech's types in
 * n's states that run the best open method of their type (no methods table, or a type with no methods: every
 * level); a state with a research laboratory counts its largest such building (cap >= 5) twice; STEAM: buildings on
 * a steam method; BANK: banks.loans[n] / 10,000.
 */
export function expTargets(world, tables) {
  const tr = treeOf(tables), nT = tr.nT, nN = world.dims.nNations, nS = world.dims.nStates;
  const out = new Float64Array(nN * nT);
  if (!nT) return out;
  const nB = tables.buildings?.rows.length ?? 0, M = tables.methods;
  const typeHasMethods = new Uint8Array(nB);
  if (M) for (const m of M.rows) { const ty = tables.buildings.index.get(m.building); if (ty !== undefined) typeHasMethods[ty] = 1; }
  const sn = world.states.nation, W = world.buildings;
  const labIn = new Uint8Array(nS);
  for (const bd of W) if (tables.buildings?.index?.get(bd.type) === tr.labType && bd.capacity > 0) labIn[bd.state] = 1;
  // Each state belongs to one nation. Keep the original accumulation
  // order inside each nation and share the state-indexed maxima.
  const labs = Array.from({ length: nN }, () => []);
  const buildings = Array.from({ length: nN }, () => []);
  for (let s = 0; s < nS; s++) if (labIn[s]) labs[sn[s]]?.push(s);
  for (const bd of W) buildings[sn[bd.state]]?.push(bd);
  const maxType = new Float64Array(nS * nB), maxSteam = new Float64Array(nS);
  for (let n = 0; n < nN; n++) {
    const best = bestByType(world, tables, n);
    const capType = new Float64Array(nB);                 // counted capacity per type
    let steam = 0;
    for (const bd of buildings[n]) {
      const ty = tables.buildings?.index?.get(bd.type);
      if (ty === undefined) continue;
      const counted = !M || !typeHasMethods[ty] || (best[ty] >= 0 && techId(tables, bd.method) === M.rows[best[ty]].id);
      if (counted) {
        capType[ty] += bd.capacity;
        const k = bd.state * nB + ty;
        if (bd.capacity > maxType[k]) maxType[k] = bd.capacity;
      }
      if (M && bd.method != null && /steam/.test(bd.method)) {
        steam += bd.capacity;
        if (bd.capacity > maxSteam[bd.state]) maxSteam[bd.state] = bd.capacity;
      }
    }
    const bank = world.fin ? (world.banks?.loans?.[n] ?? 0) / BANK_PER_LEVEL : 0;
    for (let t = 0; t < nT; t++) {
      if (!tr.real[t]) continue;
      const types = tr.expTypes[t], fl = tr.expFlags[t];
      let X = 0;
      for (let j = 0; j < types.length; j++) X += capType[types[j]];
      if (fl & FLAG_STEAM) X += steam;
      if (fl & FLAG_BANK) X += bank;
      for (const s of labs[n]) {
        let mx = 0;
        for (let j = 0; j < types.length; j++) mx = Math.max(mx, maxType[s * nB + types[j]]);
        if (fl & FLAG_STEAM) mx = Math.max(mx, maxSteam[s]);
        if (mx >= 5) X += mx;
      }
      out[n * nT + t] = Math.min(1, X / EXP_FULL);
    }
  }
  return out;
}

function updateExperience(world, tables) {
  const target = expTargets(world, tables), E = world.research.exp;
  for (let i = 0; i < E.length; i++) E[i] += (target[i] - E[i]) * EXP_LAG;
}

// ---------------------------------------------------------------- costs (s.3)

// schoolsLevel (imported above): V3's institution level that institution modifiers scale by, 0 under No Schools else the size clamped 1..5.

/** aheadOf(world, tables, n, t) -> V3's Ahead of Time Penalty on tech t for nation n (design/production-methods-tech.md):
 *  raw = 0.25 x Σ over the unknown techs of earlier V3 eras in its branch of (eras apart); pen = raw x (1 + mult), mult the
 *  Advanced research principle's -5% a Schools level (V3 institution_modifier country_ahead_of_time_research_penalty_mult).
 *  -> { pen, raw, mult, skipped: [{ era, count }] } (earliest era first). */
export function aheadOf(world, tables, n, t) {
  const tr = treeOf(tables), nT = tr.nT, tech = world.nations.tech, e = tr.era[t], b = tr.branch[t];
  const count = new Uint16Array(e);
  let sum = 0;
  for (let u = 0; u < nT; u++) {
    if (!tr.real[u] || tr.branch[u] !== b || tr.era[u] >= e || tech[n * nT + u] === 1) continue;
    count[tr.era[u]]++; sum += e - tr.era[u];
  }
  const raw = AHEAD * sum, mult = Math.max(-1, principleFx(world, n, 'aheadPerSchool') * schoolsLevel(world, n));
  const skipped = [];
  for (let x = 0; x < e; x++) if (count[x]) skipped.push({ era: x, count: count[x] });
  return { pen: raw * (1 + mult), raw, mult, skipped };
}

/** costOf(world, tables, n, t) -> { cost, ahead, dExp, dSpr } (cost 0 when known or not a research tech): base x (1 + Ahead of
 *  Time Penalty) x (1 - min(0.70, experience + spread)). */
export function costOf(world, tables, n, t, _year = 0, pre = null) {
  const tr = treeOf(tables), nT = tr.nT, nN = world.dims.nNations, R = world.research, tech = world.nations.tech;
  if (!tr.real[t] || tech[n * nT + t] === 1) return { cost: 0, ahead: 1, dExp: 0, dSpr: 0 };
  // All unknown technologies of the same branch and era have the
  // same skipped predecessors for this nation in a single snapshot.
  let ahead;
  if (pre?.penalties) {
    const byEra = pre.penalties[tr.branch[t]] ??= [];
    ahead = byEra[tr.era[t]] ??= 1 + aheadOf(world, tables, n, t).pen;
  } else ahead = 1 + aheadOf(world, tables, n, t).pen;
  const dExp = EXP_MAX * R.exp[n * nT + t];
  let raw = 0;
  const known = pre?.known?.[t];
  for (let i = 0, end = known ? known.length : nN; i < end; i++) {
    const m = known ? known[i] : i;
    if (!known && (m === n || tech[m * nT + t] !== 1)) continue;
    raw += SPREAD_NB * tr.neighbour[n * nN + m]
      + SPREAD_TRADE * (pre ? pre.trade[n * nN + m] : tradeYear(world, n, m)) / TRADE_UNIT
      + SPREAD_PACT * (world.diplo?.pact?.[n * nN + m] ?? 0);
  }
  let pat = patentsOf(world, n) === PATENTS.NONE ? PAT_NONE : 1;
  const h = R.first[t];
  if (h >= 0 && h !== n && patentsOf(world, h) === PATENTS.STRONG && world.week - R.firstWeek[t] < PAT_YEARS_W) pat *= PAT_STRONG;
  const litPct = pre ? pre.litPct[n] : litPctOf(world, n);
  const dSpr = Math.min(SPREAD_CAP, raw * spreadMult(world, n, litPct)) * pat * Math.min(1, litPct / ABSORB_LIT);
  const cost = tr.baseCost[t] * ahead * (1 - Math.min(DISC_CAP, dExp + dSpr));
  return { cost, ahead, dExp, dSpr };
}

/** litPctOf(world, n) -> 100 x literate / people of nation n (0 with no people). */
export function litPctOf(world, n) {
  const { L, people: P } = literate(world, n);
  return P > 0 ? 100 * L / P : 0;
}

// A licence or discovery can change this list even within the same month.
const sources = new WeakMap();
export function researchSources(world, tables) {
  const tech = world.nations.tech, nT = treeOf(tables).nT;
  const prev = sources.get(world);
  if (prev && prev.known.length === nT && prev.tech.length === tech.length &&
      tech.every((v, i) => v === prev.tech[i])) return prev.known;
  const known = Array.from({ length: nT }, () => []);
  for (let m = 0; m < world.dims.nNations; m++) {
    for (let t = 0; t < nT; t++) if (tech[m * nT + t] === 1) known[t].push(m);
  }
  sources.set(world, { tech: tech.slice(), known });
  return known;
}

function snapshotCosts(world, tables, year, before = null) {
  const tr = treeOf(tables), nT = tr.nT, R = world.research, nN = world.dims.nNations;
  const pre = before ?? { trade: new Float64Array(nN * nN), litPct: new Float64Array(nN) };
  pre.known = researchSources(world, tables);
  if (!before) for (let n = 0; n < nN; n++) {
    pre.litPct[n] = litPctOf(world, n);
    for (let m = 0; m < n; m++) pre.trade[n * nN + m] = pre.trade[m * nN + n] = tradeYear(world, n, m);
  }
  for (let n = 0; n < nN; n++) {
    pre.penalties = Object.create(null);
    for (let t = 0; t < nT; t++) {
      const c = costOf(world, tables, n, t, year, pre);
      R.cost[n * nT + t] = c.cost;
      R.spread[n * nT + t] = c.dSpr;
    }
  }
  return pre;
}

/** refresh(world, tables): cost / spread with the known bits now (same E and trade); the date of world.week. */
export function refresh(world, tables) {
  snapshotCosts(world, tables, dateOf(world.week, world.startYear).year);
}

// ---------------------------------------------------------------- learning and spending (s.3, s.4)

/** researchable(world, tables, n, t): a research tech, not known, every need known (any decade). */
export function researchable(world, tables, n, t) {
  const tr = treeOf(tables), nT = tr.nT, tech = world.nations.tech;
  if (!tr.real[t] || tech[n * nT + t] === 1) return false;
  const nd = tr.needs[t];
  for (let j = 0; j < nd.length; j++) if (tech[n * nT + nd[j]] !== 1) return false;
  return true;
}

/**
 * learn(ctx, n, t, how, extra): nations.tech bit; first researcher and week (how === 'research' only); alert 'tech'.
 * Reason records are written by the caller (learn by research, licence).
 */
export function learn(ctx, n, t, how) {
  const { world, tables } = ctx, nT = treeOf(tables).nT, R = world.research;
  world.nations.tech[n * nT + t] = 1;
  if (how === 'research' && R.first[t] < 0) { R.first[t] = n; R.firstWeek[t] = world.week; }
  ctx.alert({ kind: 'tech', nation: nid(tables, n), tech: tid(tables, t), how });
}

const actor = (tables, n) => ({ type: 'nation', id: nid(tables, n) });
const target = (tables, t) => ({ type: 'tech', id: tid(tables, t) });

function shift(q, o) {
  for (let k = 0; k < QUEUE - 1; k++) q[o + k] = q[o + k + 1];
  q[o + QUEUE - 1] = -1;
}

/** spend(ctx, n, w): s.3 spending loop for nation n over w weeks (snapshot costs). */
function spend(ctx, n, w) {
  const { world, tables, date } = ctx, tr = treeOf(tables), nT = tr.nT, R = world.research, q = R.queue, o = n * QUEUE;
  const add = R.rate[n] * w;
  R.added[n] += add;
  let avail = R.pool[n] + add;
  R.pool[n] = 0;
  for (let guard = 0; guard <= 4 * nT + 8; guard++) {
    if (q[o] < 0 && R.auto[n]) {
      let best = -1, bc = Infinity;
      for (let t = 0; t < nT; t++) if (researchable(world, tables, n, t) && R.cost[n * nT + t] < bc) { bc = R.cost[n * nT + t]; best = t; }
      if (best >= 0) {
        q[o] = best;
        ctx.reason({ kind: 'research', actor: actor(tables, n), act: 'pick', target: target(tables, best), amount: bc });
      }
    }
    if (q[o] < 0) {
      R.pool[n] = avail;
      if (!R.idle[n]) { R.idle[n] = 1; ctx.alert({ kind: 'research-idle', nation: nid(tables, n) }); }
      return;
    }
    R.idle[n] = 0;
    const t = q[o];
    if (!researchable(world, tables, n, t)) {
      const known = world.nations.tech[n * nT + t] === 1;
      shift(q, o);
      ctx.reason({ kind: 'research', actor: actor(tables, n), act: 'drop', target: target(tables, t),
        because: [{ factor: known ? 'known' : 'needs', value: 1 }] });
      continue;
    }
    const cost = R.cost[n * nT + t], need = cost - R.prog[n * nT + t];
    if (avail >= need) {
      avail -= need;
      R.prog[n * nT + t] = 0;
      R.paid[n] += cost;
      learn(ctx, n, t, 'research');
      const because = [                                    // the discounts of the paid (snapshot) cost, biggest first
        { factor: 'experience', value: EXP_MAX * R.exp[n * nT + t] }, { factor: 'spread', value: R.spread[n * nT + t] },
        { factor: 'ahead of time', value: aheadOf(world, tables, n, t).pen }].sort((a, b) => b.value - a.value);
      ctx.reason({ kind: 'research', actor: actor(tables, n), act: 'learn', target: target(tables, t), amount: cost, because });
      shift(q, o);
      continue;
    }
    R.prog[n * nT + t] += avail;
    return;
  }
  R.pool[n] = avail;   // not reached for a finite tree
}

// Existing saves may have completed part of a month under the old rule
// that credited all weeks at month end. Catch those weeks up exactly once.
function beginPoints(world, date) {
  const R = world.research;
  const weeks = Math.min(date.weekOfMonth + 1, Math.max(0, world.week - (R.statWeek ?? -1)));
  R.statWeek = world.week; R.added.fill(0); R.paid.fill(0); R.sunk.fill(0);
  return weeks;
}

// Credit current staffing and supplies to the selected technology. Keep
// excess points for the monthly decisions, cost review and licence orders.
export function weeklyInnovation(ctx) {
  const { world, tables, date } = ctx, R = world.research;
  if (!R || date.monthEnd) return;
  const weeks = beginPoints(world, date), nT = treeOf(tables).nT;
  computeSources(world, tables);
  for (let n = 0; n < world.dims.nNations; n++) {
    const t = R.queue[n * QUEUE];
    const earned = R.added[n] = R.rate[n] * weeks;
    R.pool[n] += earned;
    if (t < 0 || !researchable(world, tables, n, t)) continue;
    const i = n * nT + t;
    const used = Math.min(R.pool[n], Math.max(0, R.cost[i] - R.prog[i]));
    R.prog[i] += used;
    R.pool[n] -= used;
  }
}

/** monthly(ctx): month end (s.4). Step 1 (trade) is the wave-0 book.roll, run before this stage. */
export function monthly(ctx) {
  const { world, tables, date } = ctx, R = world.research;
  if (!R) return;
  const nN = world.dims.nNations, w = MONTH_WEEKS[date.month];
  const credit = beginPoints(world, date);
  processOrders(ctx);                                   // 2. licence orders, in seq order
  payRoyalties(ctx, w);                                 // 3. royalties of live royalty licences
  refreshLiteracy(world, tables);                       // 4. sources
  computeSources(world, tables);
  updateExperience(world, tables);                      // 5. experience
  const before = snapshotCosts(world, tables, date.year);              // 6. cost snapshot
  for (let n = 0; n < nN; n++) spend(ctx, n, credit);        // 7. spending
  snapshotCosts(world, tables, date.year, before);      // 8. same trade and literacy, new discoveries
}

// ---------------------------------------------------------------- point conservation (s.3; tests and ledger "all")

/**
 * RESEARCH_CHECK 'research-points': each week, per nation
 *   pool0 + R x w = pool1 + Σ_t (prog1 - prog0) + paid (costs of techs learned by research) + sunk (licensed progress).
 */
export const RESEARCH_CHECK = {
  id: 'research-points',
  begin(world) {
    const R = world.research;
    return R ? { pool: Float64Array.from(R.pool), prog: Float64Array.from(R.prog) } : null;
  },
  end(world, tables, memo) {
    const R = world.research;
    if (!R || !memo || R.statWeek !== world.week) return [];
    const nT = R.prog.length / world.dims.nNations, out = [];
    for (let n = 0; n < world.dims.nNations; n++) {
      let dp = 0;
      for (let t = 0; t < nT; t++) dp += R.prog[n * nT + t] - memo.prog[n * nT + t];
      const expected = memo.pool[n] + R.added[n], actual = R.pool[n] + dp + R.paid[n] + R.sunk[n];
      if (Math.abs(expected - actual) > 1e-6 * Math.max(1, Math.abs(expected), Math.abs(actual))) {
        out.push({ check: 'research-points', week: world.week, holder: `nation:${tables.nations.rows[n].id}`, expected, actual });
      }
    }
    return out;
  },
};
