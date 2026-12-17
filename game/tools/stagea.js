// Stage A of the warm-up (tools/warmup.js; specs/P10-employment.md s.11.3): which game stages run, and the budgets.
// Shared by tools/warmup.js and tools/scenario.js (scenario key init.stageA), so a 1-year scenario can check the
// stage A rules on a test map.
//
// Owner rule 4 (16 Dec 2026): stage A runs the real budgets (fiscal on: taxes and spending, fiscal.weekly at the
// finance stage); banks, investment (but for its cards step) and politics stay off (firms, population and AI in
// part: Q8, Q3, Q7 below). The
// works programme stays off: it is built by the investment stage, which stage A does not run.
// Owner decision (b) of 16 Dec 2026: nations borrow with bonds by the real bond rules (core/finance/bonds.js weekly
// after fiscal.weekly: a treasury below 0 issues a 10-year deficit bond; coupons, redemption, premium, tax crisis and the
// default test as in the game) instead of running a negative treasury, so 1836 may open with some debt (written by the
// warm-up freeze as startNations debt; bonds.init loads it). Stage A has no banks, so the buyers are the real rule's
// with no bank room: the nation's owners' pool, at most 15% of its cash an issue; an unsold part leaves the treasury
// short, as in the game.
// Owner answers of 16 Dec 2026 to the warm-up report's open questions (specs/P10-employment.md, top owner block):
// - Q7: every nation's budget is run by the AI Treasury desk (core/ai/treasury.js: cash band, repayment pace, the
//   deficit order's tax steps and the surplus order's repayment, tax cut and line raise), as for AI nations in a game:
//   core/ai runBudgetDesks at the AI stage, every nation (the unclaimed pseudo-nation too: "every nation's budget").
//   As for an AI nation in a game, the budget's automatic rules are off (fiscal.auto 0, core/ai initAi's rule R21): a
//   tax crisis or a failed default test opens the budget's M09 card, which the AI Cabinet's crisis window answers
//   (cabinet.crisis: 'raise'; 'reschedule', or a partial / full default with the band frozen and the debt over 0.8 x
//   output) and the cards step applies (core/events/cards.js runCards, in the investment stage's place: the game's
//   cards step runs inside the investment stage, which stage A does not run). Two parts of the Treasury desk stay off
//   in stage A: the works programme switch (the works programme is off, rule 4) and surplus step 5, loans abroad (no
//   start table holds government loans; an open question in the warm-up report).
// - Q8: the firms stage's loss weeks and mothballing run (core/finance/firms.js mothballStep after bonds.weekly, the
//   firms stage's own place): a building with MOTHBALL_WEEKS loss weeks in a row mothballs ONE level (owner answer E
//   of 16 Dec 2026; its last level: the whole building, run 0); mothballed levels run 0 and wear at the idle rate, and
//   reopen by tools/warmup.js reopenStep (the type's return in the nation >= h_A and its good sells). No bankruptcy or
//   scrap (no banks; nothing shrinks faster than idle decay, rule 1).
// - Q3: the population stage's migration runs (P4-population s.8: internal and cross-border moves by prospects; month
//   end): initPop with only the migration switch on (no births, deaths, epidemics, profession changes or overseas
//   emigration). households.heads and adults then come from the people (syncTotals), so the head tax's adults are the
//   real ones (work + old ages), not people.js's all-heads stand-in.

import { STAGES } from '../core/tick.js';
import { initFiscal, fiscalWeekly } from '../core/fiscal/index.js';
import * as bonds from '../core/finance/bonds.js';
import { mothballStep } from '../core/finance/firms.js';
import { LINE, N_LINE } from '../core/fiscal/consts.js';
import { initPop, meta as popMeta, syncTotals } from '../core/pop/state.js';
import { MIX_FAMILY } from '../core/pop/params.js';
import { runBudgetDesks } from '../core/ai/index.js';
import { runCards } from '../core/events/cards.js';
import { HOLDER } from '../core/money.js';
import { payAcross } from '../core/trade/tariffs.js';
import { loanRate, BANK } from '../core/finance/banks.js';

export const STAGE_A = Object.freeze({
  NO_STAGES: Object.freeze(['investment', 'politics']),
  FISCAL_ONLY: 'finance',
  // Q3: the population stage runs with these switches only (migration)
  POP_SWITCH: Object.freeze({ vital: 0, professions: 0, migration: 1, overseas: 0, epidemics: 0 }),
  // Q7: the budget desks' options in stage A (core/ai/treasury.js run; cards: the Cabinet's M09 answers); tariff 'direct':
  // the W2 (a) tariff step sets the law itself (politics is off in stage A; in a game it is a law campaign, owner answer
  // to REVIEW-MONEY-FLOW Q2 (b) of 16 Dec 2026)
  DESKS: Object.freeze({ works: false, lend: false, cards: true, tariff: 'direct' }),
});

/**
 * Owners' loans across borders in stage A (owner answer to WARMUP-REPORT N1 / REVIEW-MONEY-FLOW R2-Q1 (b), 16 Dec 2026:
 * full owners' pools lend to empty owners' pools in other nations, a stand-in for the banks' cross-border lending, which
 * stage A does not run; loans with interest and repayment, money conserved). The rule (the review's (b), built as
 * recommended; every number PROVISIONAL):
 * - fair pool of nation n: T_n = k x outputYear_n, k = Σ max(0, owners' cash) ÷ Σ outputYear over the nations (both in
 *   gold, cash x par): the pool n would hold if the continent's owners' money sat in proportion to output;
 * - a FULL pool (cash above T) offers SHARE (15%, the owners' monthly bond-buying share) of its cash above T a month;
 * - an EMPTY pool (cash under EMPTY x T, half its fair pool) asks for EMPTY x T - cash, at most LIMIT x T owed in all;
 * - lent L = min(offers, asks) (gold), split pro rata on both sides: lender m pays borrower n L x share_m x share_n
 *   (payAcross OWNERS m -> OWNERS n: FX fee, goldNet), held in the borrower's money (owed[m x nN + n] += what arrived);
 * - each month end, before new loans: interest owed x RATE ÷ 12 accrues, due = interest + owed ÷ TERM_MONTHS, paid =
 *   min(due, the borrower's owners' cash above 0) (payAcross OWNERS n -> OWNERS m); unpaid interest stays owed (no
 *   default rule in stage A). RATE = a bank's foreign loan rate at the start (banks.loanRate at the continent rate,
 *   start confidence, foreign), TERM_MONTHS = a bank loan's 10 years.
 * State: world.credit.ownerLoans { owed F64(nN x nN), gold F64(nN): gold received minus paid by n's owners on these
 * loans, cumulative (so the warm-up report can tell them from trade) }. Not carried into the 1836 start (the freeze
 * reports what is outstanding).
 */
export const OWNERS_LEND = Object.freeze({ SHARE: 0.15, EMPTY: 0.5, LIMIT: 1, TERM_MONTHS: 120,
  RATE: loanRate(BANK.CONTINENT_RATE, BANK.CONF_START, true) });

/** ownersLend(ctx): month end, stage A's finance stage (after bonds and mothballing): service, then new loans. */
export function ownersLend(ctx) {
  const { world } = ctx, nat = world.nations, nN = world.dims.nNations, own = nat.ownersCash, out = nat.outputYear;
  if (!out || nN < 2) return;
  world.credit ??= {};
  const OL = (world.credit.ownerLoans ??= { owed: new Float64Array(nN * nN), gold: new Float64Array(nN) });
  const par = (n) => nat.par?.[n] || 1;
  const move = (from, to, amount) => {             // payAcross between two owners' pools; gold moved booked in OL.gold
    const gn = nat.goldNet, a = gn[from], b = gn[to];
    const got = payAcross(ctx, HOLDER.OWNERS, from, HOLDER.OWNERS, to, amount);
    OL.gold[from] += gn[from] - a; OL.gold[to] += gn[to] - b;
    return got;
  };
  // 1. service
  for (let m = 0; m < nN; m++) for (let n = 0; n < nN; n++) {
    const i = m * nN + n;
    if (!(OL.owed[i] > 0)) continue;
    const it = OL.owed[i] * OWNERS_LEND.RATE / 12;
    const paid = Math.min(it + OL.owed[i] / OWNERS_LEND.TERM_MONTHS, OL.owed[i] + it, Math.max(0, own[n]));
    OL.owed[i] += it - paid;
    if (paid > 0) move(n, m, paid);
    if (OL.owed[i] < 1e-9) OL.owed[i] = 0;
  }
  // 2. new loans
  let cashG = 0, outG = 0;
  for (let n = 0; n < nN; n++) { cashG += Math.max(0, own[n]) * par(n); outG += Math.max(0, out[n]) * par(n); }
  if (!(outG > 0) || !(cashG > 0)) return;
  const k = cashG / outG, offer = new Float64Array(nN), ask = new Float64Array(nN);
  let O = 0, W = 0;
  for (let n = 0; n < nN; n++) {
    const T = k * Math.max(0, out[n]);
    if (!(T > 0)) continue;
    if (own[n] > T) { offer[n] = OWNERS_LEND.SHARE * (own[n] - T) * par(n); O += offer[n]; continue; }
    let owedBy = 0;
    for (let m = 0; m < nN; m++) owedBy += OL.owed[m * nN + n];
    const want = Math.min(OWNERS_LEND.EMPTY * T - own[n], OWNERS_LEND.LIMIT * T - owedBy);
    if (want > 0) { ask[n] = want * par(n); W += ask[n]; }
  }
  const L = Math.min(O, W);
  if (!(L > 0)) return;
  for (let m = 0; m < nN; m++) {
    if (!(offer[m] > 0)) continue;
    for (let n = 0; n < nN; n++) {
      if (!(ask[n] > 0) || n === m) continue;
      const g = L * (offer[m] / O) * (ask[n] / W);   // gold
      OL.owed[m * nN + n] += move(m, n, g / par(m));
    }
  }
}

/**
 * stageAInit(world, tables, rng): the stage A world on top of createSim({ finance: false, pop: false }): the budgets
 * and bonds (stageAFiscal), then the people for migration (Q3: initPop, switches STAGE_A.POP_SWITCH). The Treasury
 * desk (Q7) needs nothing more: createSim made world.ai. Deterministic (initPop draws only the old realms' hungry
 * spell, stream population, which no stage A rule reads).
 */
export function stageAInit(world, tables, rng) {
  stageAFiscal(world, tables);
  initPop(world, tables, rng);
  Object.assign(world.pop.switch, STAGE_A.POP_SWITCH);
}

/**
 * stageAFiscal(world, tables): world.fiscal as in a game (core/fiscal initFiscal: taxes on, spending lines, poor
 * relief; state-owned buildings are the treasury's, their losses booked on their line) and the bond book
 * (bonds.init: nations.debt, revenue and output rings, credit.bonds). Q7: every nation is run as an AI nation, so the
 * budget's automatic rules are off (fiscal.auto 0, as core/ai initAi sets them for AI nations): the Treasury desk and
 * the Cabinet's card answers run it (stageAStages). The works programme is off (WORKS line level 0: no works jobs,
 * sites or works bonds).
 */
export function stageAFiscal(world, tables) {
  syncAdults(world);
  bonds.init(world, tables);
  initFiscal(world, tables);
  const F = world.fiscal;
  F.auto.fill(0);
  F.works.fill(0);
  for (let n = 0; n < world.dims.nNations; n++) F.level[n * N_LINE + LINE.WORKS] = 0;
}

/**
 * syncAdults(world): without the people (pop off), households.adults (P4-population's, created at 0 by createWorld)
 * is never filled; the head tax reads it. Then the stand-in is core/people.js's: the adults of s = all heads of s
 * (households.pop[s]). With the people on (stage A, Q3), syncTotals keeps adults (work + old) and this does nothing.
 */
export function syncAdults(world) {
  if (world.pop?.on) return;
  const H = world.households;
  if (H.adults && H.adults.length === H.pop.length) H.adults.set(H.pop);
}

/**
 * syncPeopleToHeads(world, tables): the warm-up tool's people moves between professions (tools/warmup.js movePeople)
 * write households.heads; with the people on (Q3) each changed group's ages follow its heads: scaled by heads ÷
 * people, or, for a group that had nobody, the profession's age mix (test model: all of working age, as initPop).
 * Literacy and the 5-year memory of the group stay. Then syncTotals (heads, adults). No money moves (heads only).
 */
export function syncPeopleToHeads(world, tables) {
  const Pp = world.pop;
  if (!Pp?.on) return;
  const M = popMeta(tables), H = world.households, n = Pp.n, G = H.heads.length;
  for (let g = 0; g < G; g++) {
    const o = g * 3, N = n[o] + n[o + 1] + n[o + 2], h = Math.max(0, H.heads[g]);
    if (Math.abs(N - h) <= 1e-12 * Math.max(1, h)) continue;
    if (N > 0) { const k = h / N; for (let a = 0; a < 3; a++) n[o + a] *= k; }
    else {
      const mix = M.test ? [0, 1, 0] : (M.prof[g % M.nP].mix ?? MIX_FAMILY);
      for (let a = 0; a < 3; a++) n[o + a] = h * mix[a];
    }
  }
  syncTotals(world);
}

/**
 * stageAStages({ afterHouseholds }) -> the stage list of stage A: STAGE_A.NO_STAGES off (investment, politics); the
 * finance stage runs fiscal.weekly, bonds.weekly (the game's order, stages/finance.js 3b and 4) and the firms stage's
 * loss weeks / mothballing (Q8, its place 5), then at month end the owners' loans across borders (ownersLend, N1 (b)),
 * and nothing else (no banks, currencies, bankruptcy or scrap); in the
 * investment stage's place only the cards step (runCards: the M09 cards); the population stage runs with the stage A
 * switches (Q3, set by stageAInit; nothing without the people); the AI stage runs the Treasury desk and the Cabinet's
 * card answers for every nation (Q7). afterHouseholds(ctx), when given, runs after the households
 * stage (the warm-up reads the week's unmet staple need there, Q6: the week's scratch is gone after runWeek).
 */
export function stageAStages({ afterHouseholds = null } = {}) {
  const finance = (ctx) => {
    syncAdults(ctx.world); fiscalWeekly(ctx); bonds.weekly(ctx); mothballStep(ctx);
    if (ctx.date?.monthEnd) ownersLend(ctx);      // owner answer N1 / R2-Q1 (b): owners' loans across borders
  };
  const ai = (ctx) => runBudgetDesks(ctx, Array.from({ length: ctx.world.dims.nNations }, (_, n) => n), STAGE_A.DESKS);
  return STAGES.map((s) => {
    if (s.id === STAGE_A.FISCAL_ONLY) return { ...s, run: finance };
    if (s.id === 'ai') return { ...s, run: ai };
    if (s.id === 'investment') return { ...s, run: runCards };
    if (s.id === 'households' && afterHouseholds) return { ...s, run: (ctx) => { s.run(ctx); afterHouseholds(ctx); } };
    return STAGE_A.NO_STAGES.includes(s.id) ? { ...s, run() {} } : s;
  });
}
