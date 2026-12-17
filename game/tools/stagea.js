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
import { payAcross, FX_FEE } from '../core/trade/tariffs.js';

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
 * topUpPools(ctx) -> { k, T, before, after, transfers: [{ from, to, gold }] }: owner answer NQ7 (d) of 16 Dec 2026
 * (WARMUP-REPORT run 4; replaces N1 / R2-Q1 (b), the owners' loans across borders in stage A, which is dropped: its
 * unpaid interest compounded and its payments held the borrowers' pools at 0). Run once, at the freeze
 * (tools/warmup.js freeze, before the loan rebase); money moved, not created:
 * - fair pool of nation n: T_n = k x outputYear_n, k = Σ max(0, owners' cash) ÷ Σ max(0, outputYear) over the nations
 *   (both in gold, x par): the pool n would hold if the continent's owners' money sat in proportion to output;
 * - every pool below T_n is topped up to T_n (need_n = T_n - cash_n), the money taken from the pools above T in
 *   proportion to their cash above T (offer_m = cash_m - T_m); moved M = min(Σ need, Σ offer) in gold (= Σ need when no
 *   pool is below 0, as then Σ T = Σ cash);
 * - lender m pays borrower n g = M x offer_m ÷ Σ offer x need_n ÷ Σ need in gold: payAcross OWNERS m -> OWNERS n of
 *   g ÷ ((1 - FX_FEE) x par_m), so with the fee kept in the payer's own pool m loses g ÷ par_m and n gains g ÷ par_n
 *   (a pure gold transfer; goldNet booked).
 * Without outputs, or with one nation, nothing moves.
 */
export function topUpPools(ctx) {
  const { world } = ctx, nat = world.nations, nN = world.dims.nNations, own = nat.ownersCash, out = nat.outputYear;
  const par = (n) => nat.par?.[n] || 1, before = Array.from(own), transfers = [];
  const res = { k: 0, T: new Array(nN).fill(0), before, after: before, transfers };
  if (!out || nN < 2) return res;
  let cashG = 0, outG = 0;
  for (let n = 0; n < nN; n++) { cashG += Math.max(0, own[n]) * par(n); outG += Math.max(0, out[n]) * par(n); }
  if (!(outG > 0) || !(cashG > 0)) return res;
  const k = cashG / outG, T = Array.from({ length: nN }, (_, n) => k * Math.max(0, out[n]));
  const need = new Float64Array(nN), offer = new Float64Array(nN);
  let N = 0, O = 0;
  for (let n = 0; n < nN; n++) {
    if (own[n] < T[n]) { need[n] = (T[n] - own[n]) * par(n); N += need[n]; }
    else if (own[n] > T[n]) { offer[n] = (own[n] - T[n]) * par(n); O += offer[n]; }
  }
  res.k = k; res.T = T;
  const M = Math.min(N, O);
  if (M > 0) {
    for (let m = 0; m < nN; m++) {
      if (!(offer[m] > 0)) continue;
      for (let n = 0; n < nN; n++) {
        if (!(need[n] > 0)) continue;
        const g = M * (offer[m] / O) * (need[n] / N);
        payAcross(ctx, HOLDER.OWNERS, m, HOLDER.OWNERS, n, g / ((1 - FX_FEE) * par(m)));
        transfers.push({ from: m, to: n, gold: g });
      }
    }
  }
  res.after = Array.from(own);
  return res;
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
  // Fix B: stage A must not wear literacy down (the year-end step, pop/expect.js, drives it to the school rate over 60
  // years); the groups keep the seed literacy. A stage A world flag only: never in a game, a save or the start tables.
  world.pop.litFrozen = true;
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
 * loss weeks / mothballing (Q8, its place 5), and nothing else (no banks, currencies, bankruptcy or scrap; owner
 * answer NQ7 (d): no owners' loans across borders, N1 (b) dropped: the pools are topped up once at the freeze,
 * topUpPools); in the investment stage's place only the cards step (runCards: the M09 cards); the population stage runs with the stage A
 * switches (Q3, set by stageAInit; nothing without the people); the AI stage runs the Treasury desk and the Cabinet's
 * card answers for every nation (Q7). afterHouseholds(ctx), when given, runs after the households
 * stage (the warm-up reads the week's unmet staple need there, Q6: the week's scratch is gone after runWeek).
 */
export function stageAStages({ afterHouseholds = null, mothball = true } = {}) {
  const finance = (ctx) => {
    syncAdults(ctx.world); fiscalWeekly(ctx); bonds.weekly(ctx); if (mothball) mothballStep(ctx);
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
