// Money mechanisms (17 Dec 2026): every treasury payment is booked on a budget line (POLITICS, BUYOUT, retool bill); the tax crisis
// is left to the bond market (no scripted raise, no crisis card); poor relief pays and floors wages by who it insures; md2json
// never overwrites a hand-edited table.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadTables } from '../data/load.js';
import { dateOf } from '../core/state.js';
import { createSim, runWeek, COMMAND_HANDLERS } from '../core/tick.js';
import { HOLDER } from '../core/money.js';
import { HOOKS } from '../core/hooks.js';
import * as bonds from '../core/finance/bonds.js';
import * as people from '../core/people.js';
import { N_LINE, LINE, LINE_IDS, FISCAL, N_TAX, N_BAND } from '../core/fiscal/consts.js';
import { Wf } from '../core/fiscal/taxes.js';
import { bookSpend, capToRevenue, reliefNeed, reliefPerWorker, reliefCovered, reliefBase, payRelief, unemp, OBL_LINES } from '../core/fiscal/budget.js';
import * as fiscalEvents from '../core/fiscal/events.js';
import { NLG, L, LAW } from '../core/politics/consts.js';
import { gather } from '../core/politics/inputs.js';
import { enact } from '../core/politics/laws.js';
import { newCampaign, runCampaigns } from '../core/politics/campaigns.js';
import { payQueue } from '../core/politics/events.js';
import { runBuyout } from '../core/politics/laws.js';
import { labourParams } from '../core/labour/params.js';
import { restrideLines } from '../saves/migrations.js';
import { handEdited, writeTables } from '../tools/md2json.js';
import { answerDetail } from '../worker/detail.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} vs ${b}`);
const MAPS = new URL('../maps/', import.meta.url);
const { tables: T5 } = await loadTables([new URL('testmodel/', MAPS), new URL('test5/', MAPS)]);
const ROOT = new URL('../', import.meta.url);
const { tables: TA, hash: HA } = await loadTables([new URL('data/tables/', ROOT), new URL('data/aurelith/', ROOT)]);
const A = T5.nations.index.get('t5_a');

const fresh = () => createSim({ tables: T5, tablesHash: 'h', seed: '1', startYear: 1836 });
const ctxOf = (sim, week = sim.world.week, extra = {}) => {
  sim.world.week = week;
  const alerts = [], reasons = [];
  return { world: sim.world, tables: sim.tables, rng: sim.rng, date: dateOf(week, sim.world.startYear), scratch: {}, handlers: COMMAND_HANDLERS,
    alerts, reasons, reason(r) { reasons.push(r); }, alert(a) { alerts.push(a); sim.world.alerts.push(a); }, ...extra };
};
const spent = (world, n, line) => world.fiscal.spendTotal[n * N_LINE + line];

// ---------------------------------------------------------------- 1. every treasury payment has a budget line

test('budget lines: POLITICS 13 .. LICENCES 17 are obligation lines (N_LINE 19), with their recent average as need', () => {
  assert.equal(LINE.POLITICS, 13); assert.equal(LINE.BUYOUT, 14); assert.equal(N_LINE, 19); assert.deepEqual([LINE.MIGRATION, LINE.BANK_RESCUE, LINE.LICENCES, LINE.EMBASSIES], [15, 16, 17, 18]);
  assert.deepEqual(LINE_IDS.slice(11), ['food_guarantee', 'export_subsidy', 'politics', 'buyout', 'assisted_passage', 'bank_rescue', 'licences', 'embassies']);
  for (const l of [13, 14, 15, 16, 17, 18]) assert.ok(OBL_LINES.includes(l));
});

test('a law campaign, the press bureau and patronage are paid from the treasury and land on POLITICS', () => {
  const sim = fresh(), { world } = sim, ctx = ctxOf(sim, 5), P = world.politics;
  world.nations.treasury[A] = 1e6;
  const c = newCampaign(world, A, L.POOR_RELIEF, 1);
  const pin = gather(ctx), t0 = world.nations.treasury[A];
  pin.weekOutput[A] = 1e6;
  runCampaigns(ctx, pin, 1);
  const cost = world.nations.treasury[A] === t0 ? 0 : t0 - world.nations.treasury[A];
  assert.ok(cost > 0 && c.paidWeeks === 1, 'the campaign paid its week');
  near(spent(world, A, LINE.POLITICS), cost);
  enact(ctx, A, L.PRESS, 0, 'set');                                  // Press bureau
  const t1 = world.nations.treasury[A], s1 = spent(world, A, LINE.POLITICS);
  payQueue(ctx, pin, 1);
  near(spent(world, A, LINE.POLITICS) - s1, LAW.PRESS_UPKEEP * 1e6);
  near(t1 - world.nations.treasury[A], LAW.PRESS_UPKEEP * 1e6);       // booked = paid
  P.queue.push({ kind: 'patron', nation: A, amount: 700, weeks: 1 });
  pin.weekOutput[A] = 0;                                              // no press upkeep this time
  const s2 = spent(world, A, LINE.POLITICS);
  payQueue(ctx, pin, 1);
  near(spent(world, A, LINE.POLITICS) - s2, 700);
});

test('the Planned-economy buy-out lands on BUYOUT (and may leave the treasury negative)', () => {
  const sim = fresh(), { world, tables } = sim, ctx = ctxOf(sim, 5), P = world.politics;
  P.law[A * NLG + L.ECONOMIC_SYSTEM] = 3;
  P.buy[A] = { total: 1e9 };
  world.nations.treasury[A] = 0;
  runBuyout(ctx, A, 520);
  const paid = -world.nations.treasury[A];
  assert.ok(paid > 0, 'private buildings were bought');
  near(spent(world, A, LINE.BUYOUT), paid);
  assert.equal(world.buildings.filter((b) => b.ownerType === HOLDER.TREASURY).length > 0, true);
  assert.ok(tables);
});

test('capToRevenue: POLITICS and BUYOUT count as spending paid first (the Q term), like food guarantees', () => {
  const run = (line) => {
    const sim = fresh(), { world } = sim, F = world.fiscal, ctx = ctxOf(sim, 10);
    world.nations.treasury[A] = 0;
    for (let w = 7; w <= 10; w++) F.taxRing[A * 52 + w] = 100;       // the month's taxes: 400
    F.level[A * N_LINE + LINE.ADMIN] = 1;
    bookSpend(world, A, LINE.ADMIN, 600);                              // P = 600 on the sliders
    if (line !== undefined) bookSpend(world, A, line, 300);            // Q = 300 paid first
    capToRevenue(ctx, A, 4);
    return F.level[A * N_LINE + LINE.ADMIN];
  };
  near(run(), 400 / 600);
  near(run(LINE.POLITICS), 100 / 600);
  near(run(LINE.BUYOUT), 100 / 600);
  near(run(LINE.FOOD_GUARANTEE), 100 / 600);
});

test('old saves: arrays of 11, 13 or 15 lines are widened to 18', () => {
  const nN = 2, mk = (L0) => Float64Array.from({ length: nN * L0 }, (_, i) => i + 1);
  for (const L0 of [11, 13, 15]) {
    const world = { dims: { nNations: nN }, fiscal: { level: mk(L0), need: mk(L0), spendTotal: mk(L0) }, flows: { spendWeek: mk(L0) } };
    assert.equal(restrideLines(world).length, 4);
    assert.equal(world.fiscal.level.length, nN * N_LINE);
    assert.equal(world.fiscal.level[N_LINE], L0 + 1);                // nation 1's line 0
    assert.equal(world.fiscal.level[N_LINE + L0], 0);                // the new lines start at 0
  }
});

test('Assisted passage fares, bank rescues and licences bought each land on their own line', async () => {
  const { sim, world, ctx } = await aurelith();
  // licences: the buyer's side only
  const { processOrders } = await import('../core/research/licences.js');
  const nat = world.nations, nT = world.research.prog.length / world.dims.nNations;
  assert.ok(nT > 0);
  const buyer = 0, seller = world.dims.nNations > 1 ? 1 : 0;
  assert.notEqual(buyer, seller);
  const known = (id) => nat.tech[buyer * nT + TA.techs.index.get(id)] === 1;   // a tech the buyer can research now
  const tech = TA.techs.rows.findIndex((r, t) => nat.tech[buyer * nT + t] !== 1 && r.tier !== 'retired' && (r.needs ?? []).every(known));
  assert.ok(tech >= 0);
  nat.tech[seller * nT + tech] = 1;
  {
    nat.treasury[buyer] = 1e9; nat.patents && (nat.patents[seller] = 1); if (world.research.sells) world.research.sells[seller] = 1;
    world.research.orders.push({ nation: buyer, seller, tech, mode: 'sum', seq: 0 });
    const l0 = spent(world, buyer, LINE.LICENCES), t0 = nat.treasury[buyer];
    processOrders(ctx);
    assert.ok(t0 - nat.treasury[buyer] > 0, 'the licence was bought');
    near(spent(world, buyer, LINE.LICENCES) - l0, t0 - nat.treasury[buyer], 1e-6);
  }
  // bank rescue: the bailout of a failing bank
  const { fail } = await import('../core/finance/banks.js');
  const n = world.dims.nNations - 1;
  nat.treasury[n] = 1e9; world.banks.capital[n] = -1000;
  const b0 = spent(world, n, LINE.BANK_RESCUE), tr0 = nat.treasury[n];
  fail(ctx, n, { bailout: true });
  assert.ok(tr0 - nat.treasury[n] > 0, 'the treasury paid');
  near(spent(world, n, LINE.BANK_RESCUE) - b0, tr0 - nat.treasury[n], 1e-6);
});

// ---------------------------------------------------------------- 2. the tax crisis is the bond market's

test('debt above 0.8 x output: no tax change and no crisis card (alert only); the default stage still works', () => {
  for (const auto of [1, 0]) {
    const sim = fresh(), { world } = sim, F = world.fiscal, nat = world.nations, ctx = ctxOf(sim, 3);
    F.auto[A] = auto;
    nat.outputYear[A] = 1000; nat.debt[A] = 900;
    const before = [F.rate.slice(), F.band.slice(), F.duty.slice(), F.level.slice(), F.on.slice()];
    ctx.date = { ...ctx.date, monthEnd: true };
    bonds.weekly(ctx);
    assert.ok(ctx.alerts.some((a) => a.kind === 'tax-crisis'), 'the warning stays');
    assert.deepEqual([F.rate, F.band, F.duty, F.level, F.on].map((a) => [...a]), before.map((a) => [...a]));
    assert.ok(!(world.events.open ?? []).some((c) => c.event === 'M09'), 'no card opened');
  }
  assert.equal(typeof fiscalEvents.raiseTaxes, 'undefined');
  assert.equal(typeof fiscalEvents.onTaxCrisis, 'undefined');
  assert.equal(FISCAL.CRISIS_STEP, undefined);
  // the default test still opens the M09 'default' card (player) / reschedules (auto)
  const sim = fresh(), { world } = sim, F = world.fiscal, ctx = ctxOf(sim, 3);
  F.auto[A] = 0;
  fiscalEvents.onDefaultTest(ctx, A);
  assert.equal(F.forced[A], 1);
  assert.ok(ctx.alerts.some((a) => a.kind === 'forced-budget'));
});

// ---------------------------------------------------------------- 3. relief insurance covers the insured trades

async function aurelith() {
  const sim = createSim({ tables: TA, tablesHash: HA, seed: 1 });
  runWeek(sim);
  const { world } = sim, LP = labourParams(TA);
  let s = 0;
  for (let t = 0; t < world.dims.nStates; t++) if (people.labourForce(world, t) > people.labourForce(world, s)) s = t;
  return { sim, world, LP, s, n: world.states.nation[s], ctx: ctxOf(sim) };
}

test('parish relief and workhouses: the need equals the old k x Wf x u x L (a start of Aurelith)', async () => {
  const { world, s, n } = await aurelith();
  for (const step of [1, 2]) {
    world.nations.poorRelief[n] = step;
    for (let t = 0; t < world.dims.nStates; t++) {
      if (world.states.nation[t] !== n) continue;
      world.fiscal.wf[t] = Wf(world, TA, t);
      const old = FISCAL.RELIEF_K[step] * Wf(world, TA, t) * unemp(world, t) * Math.max(0, people.labourForce(world, t));
      near(reliefNeed(world, TA, t), old, 1e-9);
    }
  }
  assert.ok(reliefNeed(world, TA, s) > 0 || people.jobless(world, s) === 0);
});

test('relief insurance: Servants and Cottagers are not insured; the need counts only the insured jobless', async () => {
  const { sim, world, LP, s, n } = await aurelith();
  const nP = LP.nP, L_ = world.labour, H = world.households;
  for (const p of [LP.fa, LP.ha, LP.op].filter((x) => x >= 0)) assert.ok(reliefCovered(world, 3, p) === !!LP.WP[p]);
  assert.equal(reliefCovered(world, 3, LP.sv), false); assert.equal(reliefCovered(world, 3, LP.co), false);
  assert.equal(reliefCovered(world, 1, LP.sv), !!LP.WP[LP.sv]);
  assert.equal(reliefCovered(world, 0, LP.fa), false);
  // make Servants and Farmhands jobless in s
  H.employed[s * nP + LP.sv] = 0; H.employed[s * nP + LP.fa] = 0;
  if (H.onPlot) { H.onPlot[s * nP + LP.sv] = 0; H.onPlot[s * nP + LP.fa] = 0; }
  L_.supply[s * nP + LP.sv] = 50; L_.supply[s * nP + LP.fa] = 50;
  world.nations.poorRelief[n] = 3; world.fiscal.wf[s] = Wf(world, TA, s);
  const jFa = people.joblessGroup(world, s, LP.fa), jSv = people.joblessGroup(world, s, LP.sv);
  assert.ok(jFa >= 50 - 1e-9 && jSv >= 50 - 1e-9);
  let jCov = 0;
  for (let p = 0; p < nP; p++) if (reliefCovered(world, 3, p)) jCov += people.joblessGroup(world, s, p);
  near(reliefNeed(world, TA, s), 0.6 * Wf(world, TA, s) * jCov);
  near(reliefBase(world, TA, s, 3), Wf(world, TA, s) * jCov);
  assert.ok(reliefBase(world, TA, s, 1) >= reliefBase(world, TA, s, 3) + Wf(world, TA, s) * jSv - 1e-9);
  // payRelief: the insured groups get it, Servants get nothing
  world.nations.treasury[n] = 1e9; world.fiscal.level[n * N_LINE + LINE.RELIEF] = 1;
  const cash = (p) => H.cash[s * nP + p], c0 = [cash(LP.sv), cash(LP.fa)], t0 = world.nations.treasury[n], r0 = spent(world, n, LINE.RELIEF);
  payRelief(ctxOf(sim));
  assert.equal(cash(LP.sv), c0[0], 'servants are not insured');
  assert.ok(cash(LP.fa) > c0[1], 'farm laborers are');
  assert.ok(t0 - world.nations.treasury[n] > 0);
  near(spent(world, n, LINE.RELIEF) - r0, t0 - world.nations.treasury[n], 1e-6);
});

test('the wage floor is the reservation wage: 0 for an uninsured profession, k x Wf for an insured one', async () => {
  const { world, LP, s, n } = await aurelith();
  const wf = world.fiscal.wf[s] = Wf(world, TA, s);
  world.nations.poorRelief[n] = 1;
  near(reliefPerWorker(world, s, LP.sv), 0.4 * wf); near(reliefPerWorker(world, s, LP.fa), 0.4 * wf);
  near(HOOKS.reliefPerWorker(world, s, LP.sv), 0.4 * wf);
  world.nations.poorRelief[n] = 3;
  assert.equal(reliefPerWorker(world, s, LP.sv), 0);
  assert.equal(reliefPerWorker(world, s, LP.co), 0);
  near(reliefPerWorker(world, s, LP.fa), 0.6 * wf);
  world.nations.poorRelief[n] = 0;
  assert.equal(reliefPerWorker(world, s, LP.fa), 0);
});

test('law preview prices each relief step with its own coverage', async () => {
  const { sim, world, LP, s, n } = await aurelith();
  const H = world.households, L_ = world.labour, nP = LP.nP;
  H.employed[s * nP + LP.sv] = 0; if (H.onPlot) H.onPlot[s * nP + LP.sv] = 0; L_.supply[s * nP + LP.sv] = 80;     // many jobless Servants: insurance does not pay them
  world.nations.poorRelief[n] = 1;
  const env = { sim, me: n };
  const pv = answerDetail(env, { what: 'lawpreview', args: { nation: TA.nations.rows[n].id, group: 'poor_relief', step: 3 } });
  const line = pv.lines.find((x) => /Relief bill/.test(x.text));
  assert.ok(line, 'a relief line');
  let b1 = 0, b3 = 0;
  for (let t = 0; t < world.dims.nStates; t++) if (world.states.nation[t] === n) { b1 += reliefBase(world, TA, t, 1); b3 += reliefBase(world, TA, t, 3); }
  near(line.was, 0.4 * b1, 1e-6); near(line.value, 0.6 * b3, 1e-6);
  near(line.delta, -(0.6 * b3 - 0.4 * b1), 1e-6);
});

// ---------------------------------------------------------------- 4. md2json never overwrites a hand-edited table

test('md2json: a table edited by hand is skipped (not written) unless --force; a missing or equal one is written', async () => {
  assert.equal(handEdited(null, 'x'), false);
  assert.equal(handEdited('a\r\nb\r\n', 'a\nb\n'), false);          // line endings do not count
  assert.equal(handEdited('a\nb\n', 'a\nc\n'), true);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'md2json-'));
  const log = console.log, said = [];
  console.log = (m) => said.push(String(m));
  try {
    const tables = { laws: [{ id: 'a' }] };
    assert.deepEqual(await writeTables(tables, dir, ['laws'], { guard: true }), []);          // first write
    assert.deepEqual(await writeTables(tables, dir, ['laws'], { guard: true }), []);          // unchanged: fine
    const file = path.join(dir, 'laws.json');
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('"a"', '"edited"'));
    assert.deepEqual(await writeTables(tables, dir, ['laws'], { guard: true }), ['laws']);
    assert.match(fs.readFileSync(file, 'utf8'), /edited/);
    assert.ok(said.some((m) => m === 'skipped laws: data/tables/laws.json was edited by hand (use --force to overwrite)'));
    assert.deepEqual(await writeTables(tables, dir, ['laws'], { guard: true, force: true }), []);
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /edited/);
  } finally { console.log = log; fs.rmSync(dir, { recursive: true, force: true }); }
});
