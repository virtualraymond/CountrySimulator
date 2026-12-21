import { economyFixture } from './economy-fixture.js';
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
import { workplaceLevel } from '../core/politics/workplace.js';
import { HOOKS } from '../core/hooks.js';
import { reliefK, reliefRate, ssLevel } from '../core/fiscal/socialSecurity.js';
/** withInstitution(world, n, size): a Social Security institution of this size, as a Welfare law brings (tests set the law by hand). */
const withInstitution = (world, n, size = 2) => { world.socsec.level[n] = size; world.socsec.size[n] = size; };
import * as bonds from '../core/finance/bonds.js';
import * as people from '../core/people.js';
import { N_LINE, LINE, LINE_IDS, FISCAL, N_TAX, N_BAND } from '../core/fiscal/consts.js';
import { Wf } from '../core/fiscal/taxes.js';
import { bookSpend, capToRevenue, reliefNeed, reliefPerWorker, reliefCovered, reliefBase, reliefByProf, payRelief, unemp, OBL_LINES } from '../core/fiscal/budget.js';
import * as fiscalEvents from '../core/fiscal/events.js';
import { NLG, L, LAW } from '../core/politics/consts.js';
import { gather } from '../core/politics/inputs.js';
import { enact } from '../core/politics/laws.js';
import { newCampaign, runCampaigns } from '../core/politics/campaigns.js';
import { payQueue } from '../core/politics/events.js';
import { nationalize, ownerShares } from '../core/fiscal/nationalize.js';
import { labourParams } from '../core/labour/params.js';
import { restrideLines } from '../saves/migrations.js';
import { handEdited, writeTables } from '../tools/md2json.js';
import { answerDetail } from '../worker/detail.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} vs ${b}`);
const MAPS = new URL('../maps/', import.meta.url);
const { tables: T5 } = await loadTables([new URL('testmodel/', MAPS), economyFixture('chain')]);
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

test('budget lines: POLITICS 13 .. EMBASSIES 17 are obligation lines (N_LINE 18), with their recent average as need', () => {
  assert.equal(LINE.POLITICS, 13); assert.equal(LINE.BUYOUT, 14); assert.equal(N_LINE, 18); assert.deepEqual([LINE.BANK_RESCUE, LINE.LICENCES, LINE.EMBASSIES], [15, 16, 17]);
  assert.deepEqual(LINE_IDS.slice(11), ['food_guarantee', 'export_subsidy', 'politics', 'buyout', 'bank_rescue', 'licences', 'embassies']);
  for (const l of [13, 14, 15, 16, 17]) assert.ok(OBL_LINES.includes(l));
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

test('nationalisation compensation lands on BUYOUT', () => {
  const sim = fresh(), { world, tables } = sim, ctx = ctxOf(sim, 5);
  world.nations.econ[A] = 3;
  world.nations.treasury[A] = 1e9;
  const bd = world.buildings.find((b) => ownerShares(world, tables, b, A).length);
  assert.equal(nationalize(ctx, A, bd.id, Infinity, true), null);
  const paid = 1e9 - world.nations.treasury[A];
  assert.ok(paid > 0, 'private levels were bought');
  near(spent(world, A, LINE.BUYOUT), paid);
  assert.equal(bd.ownerType, HOLDER.TREASURY);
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

test('bank rescues and licences bought each land on their own line', async () => {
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
  nat.ownersCash[n] = 0; nat.treasury[n] = 1e9; world.banks.capital[n] = -1000;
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

// ---------------------------------------------------------------- 3. Welfare steps (Victoria 3: one social-security relief for every wage profession)

async function aurelith() {
  const sim = createSim({ tables: TA, tablesHash: HA, seed: 1 });
  runWeek(sim);
  const { world } = sim, LP = labourParams(TA);
  let s = 0;
  for (let t = 0; t < world.dims.nStates; t++) if (people.labourForce(world, t) > people.labourForce(world, s)) s = t;
  return { sim, world, LP, s, n: world.states.nation[s], ctx: ctxOf(sim) };
}

test('Poor Laws and Wage Subsidies: the need is k x Wf x u x L for the jobless plus the top-ups of the low paid, k = 0.2 x the Social Security level (a start of Aurelith)', async () => {
  const { world, s, n } = await aurelith();
  withInstitution(world, n);
  for (const step of [1, 2]) {
    world.nations.poorRelief[n] = step;
    for (let t = 0; t < world.dims.nStates; t++) {
      if (world.states.nation[t] !== n) continue;
      world.fiscal.wf[t] = Wf(world, TA, t);
      near(reliefK(world, n), 0.2 * ssLevel(world, n), 1e-12);
      const old = reliefK(world, n) * Wf(world, TA, t) * unemp(world, t) * Math.max(0, people.labourForce(world, t));
      const all = reliefByProf(world, TA, reliefK(world, n), step, t), nP = world.labour.wp.length;
      near(reliefNeed(world, TA, t), all.slice(t * nP, t * nP + nP).reduce((a, x) => a + x, 0), 1e-9);
      assert.ok(reliefNeed(world, TA, t) >= old - 1e-9);
    }
  }
  assert.ok(reliefNeed(world, TA, s) > 0 || people.jobless(world, s) === 0);
});

test('Old Age Pension: every wage profession is covered, at 0.3 x level x Wf (Victoria 3 welfare payments 0.2 + 0.1 a level)', async () => {
  const { world, LP, s, n } = await aurelith();
  for (const step of [1, 2, 3]) for (const p of [LP.ha, LP.sv, LP.op].filter((x) => x >= 0)) assert.equal(reliefCovered(world, step, p), !!LP.WP[p]);
  assert.equal(reliefCovered(world, 0, LP.ha), false);
  const wf = world.fiscal.wf[s] = Wf(world, TA, s);
  world.nations.poorRelief[n] = 3; withInstitution(world, n);
  const lv = ssLevel(world, n);
  assert.ok(lv >= 1);
  assert.ok(reliefNeed(world, TA, s) >= 0.3 * lv * reliefBase(world, TA, s, 3) - 1e-9);
  near(reliefPerWorker(world, s, LP.ha), 0.3 * lv * wf);
  world.nations.poorRelief[n] = 1;
  near(reliefPerWorker(world, s, LP.sv), 0.2 * lv * wf); near(HOOKS.reliefPerWorker(world, s, LP.sv), 0.2 * lv * wf);
  world.nations.poorRelief[n] = 0;
  assert.equal(reliefPerWorker(world, s, LP.ha), 0);
});

test('law wage floor: the Basic basket x (1 + Workplace Safety level x Labor Rights target + Social Security level x Welfare target); Servants and Cottagers uncovered', async () => {
  const { world, LP, s, n } = await aurelith();
  const P = world.politics, basket = world.households.basicCost[s] = 2;
  const floor = (hours, relief, p = LP.ha) => { P.law[n * NLG + L.WORKING_HOURS] = hours; P.law[n * NLG + L.POOR_RELIEF] = relief; return HOOKS.lawWageFloor(world, s, p); };
  assert.equal(floor(0, 1), 0); assert.equal(floor(1, 0), 0);
  withInstitution(world, n); const lv = ssLevel(world, n);
  floor(2, 0); const wl = workplaceLevel(world, n);
  assert.ok(wl >= 1);
  near(floor(2, 1), (1 + 0.1 * wl) * basket);   // Workers' Protections alone (0.1 a Workplace Safety level)
  near(floor(0, 2), (1 + 0.1 * lv) * basket);   // Wage Subsidies alone (0.1 a level)
  near(floor(0, 3), (1 + 0.15 * lv) * basket);   // Old Age Pension (0.15 a level)
  near(floor(2, 3), (1 + 0.15 * lv + 0.1 * wl) * basket);
  assert.equal(floor(2, 3, LP.sv), 0); if (LP.co >= 0) assert.equal(floor(2, 3, LP.co), 0);
});

test('law preview prices each welfare step: the jobless and the low paid it covers, topped up to its share', async () => {
  const { sim, world, LP, s, n } = await aurelith();
  const H = world.households, L_ = world.labour, nP = LP.nP;
  H.employed[s * nP + LP.sv] = 0; if (H.onPlot) H.onPlot[s * nP + LP.sv] = 0; L_.supply[s * nP + LP.sv] = 80;     // many jobless Servants: every step covers them
  world.nations.poorRelief[n] = 1; withInstitution(world, n);
  const env = { sim, me: n };
  const pv = answerDetail(env, { what: 'lawpreview', args: { nation: TA.nations.rows[n].id, group: 'poor_relief', step: 3 } });
  const line = pv.lines.find((x) => /Welfare bill/.test(x.text));
  assert.ok(line, 'a relief line');
  const k1 = reliefRate(1, ssLevel(world, n)), k3 = reliefRate(3, ssLevel(world, n));   // both at today's Social Security level
  const r1 = reliefByProf(world, TA, k1, 1), r3 = reliefByProf(world, TA, k3, 3);
  let b1 = 0, b3 = 0;
  for (let t = 0; t < world.dims.nStates; t++) if (world.states.nation[t] === n) for (let p = 0; p < nP; p++) { b1 += r1[t * nP + p]; b3 += r3[t * nP + p]; }
  assert.ok(b3 > b1);
  near(line.was, b1, 1e-6); near(line.value, b3, 1e-6);
  near(line.delta, -(b3 - b1), 1e-6);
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
