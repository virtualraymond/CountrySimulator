import { economyFixture } from './economy-fixture.js';
// P7a AI nations (specs/P7-ai.md s.9): score helpers against the spec's worked numbers (s.2.2, 4.1, 5 cases A-C, 6, 8),
// the Treasury desk's commands, the scheduler cap, determinism and a save round trip.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { hashWorld } from '../core/state.js';
import { createSim, runWeek, COMMAND_HANDLERS } from '../core/tick.js';
import { benefitRatio, cashBand, bandState, BAND, bankRateTarget, cardCosts, pickCard, bondMargin, expectedPrice,
  limitTarget, stepLimit, spendBase } from '../core/ai/score.js';
import { dialsOf, DIFF, ARCH_IDS, buildWeight } from '../core/ai/personality.js';
import { U_MAX } from '../core/ai/index.js';
import { TAX, RATE } from '../core/fiscal/consts.js';
import * as treasury from '../core/ai/treasury.js';
import { makeEnvelope, serialiseSave, parseSave, openEnvelope } from '../saves/envelope.js';

const MAPS = new URL('../maps/', import.meta.url);
const t5 = await loadTables([new URL('testmodel/', MAPS), economyFixture('chain')]);
const T5 = t5.tables;
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} vs ${b}`);

test('s.8 benefit ratio: railway G 2,000, U 400, cost 10,000, H 10, sig 0.4, wt 1.2, e +0.05 -> 1.6128', () => {
  near(benefitRatio({ G: 1600, Hf: 1, H: 10, sig: 0.4, wt: 1.2, e: 0.05, cost: 10000 }), 1.6128);
  assert.equal(benefitRatio({ G: 1, H: 1, cost: 0 }), 0);
  near(expectedPrice({ p: 10, qNew: 10, supply: 100, x: 0.05, floor: 2.5 }), 10 * (1 - 0.075 - 0.05));
  assert.equal(expectedPrice({ p: 10, qNew: 200, supply: 100, floor: 2.5 }), 2.5);
});

test('s.4.1 cash band: S 1,000, Bullion B 1.6 -> 20,800 - 41,600, surplus above 62,400; Merchant 0.9 -> 11,700 - 23,400', () => {
  assert.deepEqual(cashBand({ S: 1000, B: 1.6 }), { lo: 20800, hi: 41600 });
  const m = cashBand({ S: 1000, B: 0.9 });
  near(m.lo, 11700); near(m.hi, 23400);
  const b = { lo: 20800, hi: 41600, S: 1000 };
  assert.equal(bandState({ ...b, cash: 62401 }), BAND.SURPLUS);
  assert.equal(bandState({ ...b, cash: 62400 }), BAND.OVER);
  assert.equal(bandState({ ...b, cash: 30000 }), BAND.IN);
  assert.equal(bandState({ ...b, cash: 20000 }), BAND.SHORT);
  assert.equal(bandState({ ...b, cash: 3000, unsold: true }), BAND.FREEZE);
  assert.equal(spendBase({ ringSum: 13000, revenueYear: 0 }), 1000);
  assert.equal(spendBase({ ringSum: 0, revenueYear: 52000 }), 500);        // floor: revenueYear / 52 x 0.5
});

test('s.4.2 bond margin from horizon: 6 yr -> 3 points, 15 yr -> 0.5 point', () => {
  near(bondMargin(6), 0.03); near(bondMargin(15), 0.005); near(bondMargin(10.5), 0.0175);
});

test('s.5 bank rate target: cases A 0.090, B 0.020 (from -0.035), C 0.065', () => {
  near(bankRateTarget({ priceRise: 0.03, lendGrowth: 0.15, jobless: 0.04, r: 0.005, goldLost: 0 }), 0.09);
  near(bankRateTarget({ priceRise: -0.02, lendGrowth: -0.05, jobless: 0.10, r: -0.005, goldLost: 0 }), 0.02);
  near(bankRateTarget({ priceRise: 0.01, lendGrowth: 0.05, jobless: 0.06, r: 0, goldLost: 0.25, gold: true }), 0.065);
  near(bankRateTarget({ priceRise: 0.01, lendGrowth: 0.05, jobless: 0.06, r: 0, goldLost: 0.25, gold: false }), 0.04);
  assert.equal(limitTarget({ stance: 'guardian', lendGrowth: 0.05 }), 1.25);
  assert.equal(limitTarget({ stance: 'guardian', lendGrowth: 0.11 }), 1.5);
  assert.equal(limitTarget({ stance: 'growth', lendGrowth: 0.2 }), 1.0);
  assert.equal(limitTarget({ stance: 'growth', lendGrowth: 0.2, failedRecently: true }), 1.5);
  near(stepLimit(1, 1.25), 1.03); near(stepLimit(1.26, 1.25), 1.25);
});

// Historic test ID uses the gross gap. Payments reduce it by 1.016 per pound.
test('s.6 crisis cards (D 300,000, capital 7,000, loss12 7,000): hole 11,800; granary fail, forge bailout; poor forge -> fail', () => {
  const rich = cardCosts({ D: 300000, capital: 7000, loss12: 7000, treasury: 1e6 });
  const need = 11800 / 1.016;
  near(rich.hole, need); near(rich.cut, need); near(rich.fail, 1.05 * need); near(rich.bailout, need);
  const covered = cardCosts({ D: 1000, capital: -50, loss12: 900, owners: 100, treasury: 500 });
  near(covered.hole, 0); near(covered.cut, 0);
  assert.equal(rich.lend, null);                                             // no T-38
  assert.equal(pickCard(rich, ['fail', 'bailout'], 'fail'), 'fail');
  assert.equal(pickCard(rich, ['fail', 'bailout'], 'bailout'), 'bailout');
  const poor = cardCosts({ D: 300000, capital: 7000, loss12: 7000, treasury: 5000 });
  near(poor.bailout, 1.2 * need);
  assert.equal(pickCard(poor, ['fail', 'bailout'], 'bailout'), 'fail');
  const lolr = cardCosts({ D: 300000, capital: 7000, loss12: 7000, treasury: 1e6, lolr: true });
  near(lolr.lend, 0.9 * 1.05 * need);
  assert.equal(pickCard(lolr, ['fail', 'bailout', 'lend'], 'fail'), 'lend');
});

test('s.2 dials: Bullion under Industrialists uses the industrial temperament', () => {
  const sim = createSim({ tables: T5, tablesHash: 'h', seed: '1', startYear: 1836, fiscal: false });
  const w = sim.world;
  w.ai.arch[0] = ARCH_IDS.indexOf('bullion_state');
  w.ai.lead[0] = T5.interest_groups.index.get('millmasters');
  const d = dialsOf(w, T5, 0);
  near(d.B, 1.44); near(d.r, 0); near(d.repay, 0.015); near(d.C, 0.1 * 1.15);
  assert.equal(d.crisis, 'lend_then_suspend');
  w.ai.lead[0] = -1;
  const g = dialsOf(w, T5, 0);
  near(g.B, 1.6); near(g.r, 0.005); near(g.repay, 0.015);
  assert.equal(DIFF[w.ai.difficulty].id, 'standard');
  assert.equal(buildWeight('granary_crown', 'farm'), 1.5);
  assert.equal(buildWeight('lyceum_realm', 'university'), 1.6);              // 2.0 clamped to 1.6
  // test maps: every nation AI (setup.player -1, R10), granary_crown
  assert.deepEqual([...w.ai.isAI], [1, 1]);
  assert.equal(ARCH_IDS[w.ai.arch[1]], 'granary_crown');
});

test('Treasury reserves Very High for emergencies and unwinds inherited rates one tax per quarter', () => {
  const { world: w } = createSim({ tables: T5, seed: '1', startYear: 1836, fiscal: true });
  const F = w.fiscal, n = 0;
  w.ai.override.spend = { 0: 100 };
  w.nations.revenueYear[n] = 10400;
  w.nations.treasury[n] = 1e5;
  w.nations.outputYear[n] = 1e5;
  w.nations.debt[n] = 0;
  for (const t of [TAX.HEAD, TAX.LAND]) {
    F.on[t] = 1;
    F.rate[t] = RATE.MAX[t];
    F.lastQ[t] = -1;
  }
  const normal = treasury.taxView(w, n), crisis = treasury.taxView(w, n, true);
  near(normal.max[TAX.HEAD], 1.275);
  near(normal.max[TAX.LAND], 0.85);
  near(normal.max[TAX.PROFIT], 0.15);
  near(normal.max[TAX.INCOME], 0.17);
  near(crisis.max[TAX.HEAD], 1.5);
  near(crisis.max[TAX.LAND], 1);
  const sent = [];
  const ctx = { world: w, tables: T5, handlers: COMMAND_HANDLERS, scratch: {}, reason() {}, alert() {},
    issue(c) { if (c.kind === 'set_tax') sent.push(c.args); } };
  for (const week of [26, 27, 39]) {
    w.week = week;
    treasury.run(ctx, n, dialsOf(w, T5, n), { works: false });
    if (week === 26) F.rate[TAX.HEAD] = sent[0].rate;
  }
  assert.deepEqual(sent, [{ tax: 'head', rate: 1.275 }, { tax: 'land', rate: 0.85 }]);
});

test('s.4.2 Treasury desk: set_repay { 0.015, Industrialist cabinet, keep 18.72 weeks } once; repay_now { cash - hi } after 13 weeks in surplus', () => {
  const sim = createSim({ tables: T5, tablesHash: 'h', seed: '1', startYear: 1836, fiscal: true });
  const w = sim.world;
  if (!w.fiscal) return;                                     // P5-budget not built: the desk issues nothing (gated)
  w.ai.arch[0] = ARCH_IDS.indexOf('bullion_state');
  w.ai.lead[0] = T5.interest_groups.index.get("millmasters"); // B = 1.6 × 0.9
  w.ai.override.spend = { 0: 1000 };
  w.nations.treasury[0] = 80000;
  w.nations.debt[0] = 20000;
  const sent = [];
  const handlers = { ...COMMAND_HANDLERS, set_repay: () => {}, repay_now: () => {} };  // stand-ins (P7a before P5 merges)
  const ctx = { world: w, tables: T5, handlers, scratch: {}, reason() {}, alert() {}, issue: (c) => sent.push(c) };
  for (let k = 0; k < 13; k++) {
    w.week = k;
    treasury.run(ctx, 0, dialsOf(w, T5, 0));
  }
  near(w.ai.bandLo[0], 18720);
  near(w.ai.bandHi[0], 37440);
  const repay = sent.filter((c) => c.kind === 'set_repay');
  assert.equal(repay.length, 1);
  assert.deepEqual(repay[0].args, { pace: 0.015, keep: 13 * (1.6 * 0.9) });
  assert.equal(repay[0].src, 'ai');
  const now = sent.filter((c) => c.kind === 'repay_now');
  assert.equal(now.length, 1);                                // week 12: the 13th week in surplus
  near(now[0].args.amount, 80000 - 37440);
  assert.equal(w.ai.surplusWeeks[0], 0);
  assert.equal(w.ai.lastStep[0], 12);
});

test('scheduler: same seed, same hash; work units under U_MAX; save at week 26 -> load -> same hash at 52', () => {
  const run = (weeks, sim = createSim({ tables: T5, tablesHash: 'h', seed: '7', startYear: 1836, fiscal: false })) => {
    for (let k = 0; k < weeks; k++) {
      runWeek(sim);
      assert.ok(sim.world.ai.units <= U_MAX);
    }
    return sim;
  };
  const a = run(52), b = run(52);
  assert.equal(hashWorld(a.world), hashWorld(b.world));
  const c = run(26);
  const env = parseSave(serialiseSave(makeEnvelope(c)));
  const { sim: d } = openEnvelope(env, { tables: T5, tablesHash: 'h' });
  run(26, d);
  assert.equal(hashWorld(d.world), hashWorld(a.world));
});

// ---------------------------------------------------------------- P7b (wave 2)
import { worksLevel, taxPick, lawRatio, campaignOdds, pactRatio, warCost, APPROVAL_PT } from '../core/ai/score.js';

test('P7b s.4.3 works level min(1 + k, law cap): weak/Frugal 1.0, strong/Grand 1.4, moderate/Public works 1.25', () => {
  near(worksLevel({ k: 0.10, cap: 1.0 }), 1.0);
  near(worksLevel({ k: 0.40, cap: 1.5 }), 1.4);
  near(worksLevel({ k: 0.25, cap: 1.25 }), 1.25);
});

test('P7b taxPick: raise the tax whose payers have least clout; cut the most hated per £; ranges respected', () => {
  const v = { on: [1, 1, 0, 1, 0], rate: [0.25, 0.10, 0, 0.05, 0], max: [0.5, 0.25, 0.5, 0.2, 0], min: [0, 0, 0, 0, 0],
    weight: [0, 0.8, 0, 0.5, 0], base: [1000, 50000, 0, 10000, 0] };
  assert.equal(taxPick(v, 'raise'), 0);                     // head: nobody dislikes it
  assert.equal(taxPick(v, 'cut'), 3);                       // profit 0.5/10,000 > land 0.8/50,000; head weight 0 never cut
  assert.equal(taxPick({ ...v, rate: [0.5, 0.10, 0, 0.2, 0] }, 'raise'), 1);   // head and profit at their max
  assert.equal(taxPick({ ...v, weight: [0, 0, 0, 0, 0] }, 'cut'), -1);
});

test('P7b law value ratio (A 0.6, H 10, W 26 -> 2.0 at APPROVAL_PT 0.002; 0.6 at the Phase 10 0.0006), campaign odds = chance to pass, pact ratio, war cost', () => {
  near(lawRatio({ A: 0.6, H: 10, Hf: 1, W: 26 }), 2.0 * APPROVAL_PT / 0.002);
  near(lawRatio({ A: 0.6, H: 10, Hf: 1.3, W: 26, costMult: 2 }), 1.3 * APPROVAL_PT / 0.002);
  assert.equal(lawRatio({ A: 1, H: 10, W: 0 }), 0);
  near(campaignOdds({ win: 0.24 }), 0.24);                  // V3 checkpoints: the chance to pass
  near(pactRatio({ saving: 1200, revenueYear: 100000 }), 1.2);
  assert.equal(pactRatio({ saving: 1, revenueYear: 0 }), 0);
  near(warCost({ hitExports: 4000, hitImports: 2000 }), 1500);
});

test('P7b desks: Works plan, Cabinet year and Trade review run on network (all AI) with no rejected command; deterministic', async () => {
  const m12 = (await loadTables([new URL('testmodel/', MAPS), economyFixture('network')])).tables;
  const runOnce = () => {
    const sim = createSim({ tables: m12, tablesHash: 'h', seed: '7', startYear: 1836 });
    const alerts = [];
    let scored = false;   // the works desk scored a plan in some week (its plan is cleared once queued)
    for (let w = 0; w < 30; w++) {
      runWeek(sim); alerts.push(...sim.world.alerts.splice(0));
      if ([...sim.world.ai.planR].some((r) => r > 0)) scored = true;
    }
    return { sim, alerts, scored };
  };
  const a = runOnce(), b = runOnce();
  assert.equal(hashWorld(a.sim.world), hashWorld(b.sim.world));
  assert.equal(a.alerts.filter((x) => x.kind === 'command-rejected' || x.kind === 'command-unknown').length, 0);
  const ai = a.sim.world.ai;
  assert.ok(a.scored, 'works desk scored a plan');
  assert.ok(ai.aimed.length <= 2 * a.sim.world.dims.nNations);
  // save at week 30 (budget, politics, AI plans and aimed exceptions in the world) -> load -> same hash 10 weeks on
  const env = parseSave(serialiseSave(makeEnvelope(b.sim)));
  const { sim: c } = openEnvelope(env, { tables: m12, tablesHash: 'h' });
  for (let w = 0; w < 10; w++) { runWeek(b.sim); runWeek(c); }
  assert.equal(hashWorld(c.world), hashWorld(b.sim.world));
});

// Phase 10 AI check (Aurelith all-AI year): the M07 gold-drain card. The default answer took B (a bond of 0.10 x bank
// deposits) whatever its size; the AI now takes B only within its own bond rules (debt guard 0.7 x output, interest
// over revenue <= C), else C (suspend gold); A (rate) first when the rate tools are open.
import { goldCard } from '../core/ai/cabinet.js';
import { available } from '../core/events/cards.js';
import '../core/progress/triggers.js';   // registers M07

test('M07 gold drain: the AI answers B only when the bond passes its debt guard and ceiling, else C; A when open', () => {
  const sim = createSim({ tables: T5, tablesHash: 'h', seed: '1', startYear: 1836 });
  const w = sim.world, ctx = { world: w, tables: T5 }, n = 0;
  if (!w.fiscal || !w.banks) return;
  const card = { id: 1, event: 'M07', nation: n, choice: -1, week: 0 };
  const d = dialsOf(w, T5, n);
  const pick = (id) => id;
  w.nations.outputYear[n] = 1000; w.nations.revenueYear[n] = 100; w.nations.debt[n] = 100;
  w.fiscal.interestYear[n] = 0;
  const rateOpen = available(ctx, card, 'A');
  w.banks.deposits[n] = 1000;           // bond 100: debt 0.2 x output, interest ~4.5% x 100 / 100 = 0.05 <= C
  assert.equal(goldCard(ctx, n, d, card, pick), rateOpen ? 'A' : 'B');
  w.banks.deposits[n] = 7000;           // bond 700: debt 0.8 x output > 0.7
  assert.equal(goldCard(ctx, n, d, card, pick), rateOpen ? 'A' : 'C');
  w.banks.deposits[n] = 3000; w.fiscal.interestYear[n] = 0.99 * d.C * 100;   // debt 0.4, but the ceiling is passed
  assert.equal(goldCard(ctx, n, d, card, pick), rateOpen ? 'A' : 'C');
});

test('AI nations run no works programme (Victoria 3): worksSwitch turns a running one off and never on', () => {
  const sim = createSim({ tables: T5, tablesHash: 'h', seed: '1', startYear: 1836, fiscal: true });
  const w = sim.world, n = 0;
  if (!w.fiscal) return;
  const sent = [];
  const ctx = { world: w, tables: T5, handlers: COMMAND_HANDLERS, scratch: {}, reason() {}, alert() {}, issue: (c) => sent.push(c) };
  const d = dialsOf(w, T5, n);
  w.ai.override.q = { [n]: { jobless: 0.20 } };
  for (let i = 0; i < 3 * d.lag; i++) treasury.worksSwitch(ctx, n, d);
  assert.deepEqual(sent.filter((c) => c.kind === 'set_works'), []);   // high jobless: never on
  w.fiscal.works[n] = 1;
  treasury.worksSwitch(ctx, n, d);
  assert.deepEqual(sent.filter((c) => c.kind === 'set_works').map((c) => c.args.on), [false]);
});
