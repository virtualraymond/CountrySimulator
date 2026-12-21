import { economyFixture } from './economy-fixture.js';
// Phase 10 scope-gaps (INDEX s.7, REVIEW-W2 item 8): state_build queue, stamp duties, nudges, lend_abroad, state
// transfer (claims, land for debt, secession), harvest card choices H02 C / H07 B / H08 B-C / H09 C, explain 'answer'
// and 'gap'. Light: chain, one seed, a few weeks; the numbers are the worked examples in the module heads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { dateOf, MONTH_WEEKS } from '../core/state.js';
import { createSim, runWeek, STAGES } from '../core/tick.js';
import { HOLDER, moneyTotal } from '../core/money.js';
import { createLedger } from '../core/ledger.js';
import { PHASE3_CHECKS } from '../core/finance/checks.js';
import * as investment from '../core/finance/investment.js';
import { LINE, N_LINE, FISCAL } from '../core/fiscal/consts.js';
import { COMMANDS } from '../core/fiscal/index.js';
import { COMMANDS as POL } from '../core/politics/commands.js';
import { createListWatch } from '../worker/snapshot.js';
import { openVintage } from '../core/finance/firms.js';
import { saleButton, typeRow } from '../ui/kit/buildrow.js';
import { bulkHtml, registryRows } from '../ui/screens/blist.js';
import { orderSale } from '../ui/screens/bmodel.js';
import { saleOffer, privatize, privatizationPrice, isInfra, startQueued, runProjects, SB, namedCost } from '../core/fiscal/statebuild.js';
import { checkNudge, chargeStamps, runNudges, STAMP, LEVY } from '../core/fiscal/levies.js';
import { runLoans, borrowRate, order as orderLoan } from '../core/fiscal/abroad.js';
import { transferState, canTransfer, neighbours } from '../core/politics/transfer.js';
import { landState } from '../core/politics/diplomacy.js';
import { eventHandler } from '../core/events/cards.js';
import '../core/events/harvest.js';
import { createHost } from '../worker/host.js';
import { IN, OUT } from '../worker/protocol.js';
import { sumLines } from '../worker/explain/index.js';

const MAPS = new URL('../maps/', import.meta.url);
const { tables: T5 } = await loadTables([new URL('testmodel/', MAPS), economyFixture('chain')]);
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} vs ${b}`);
const S = (id) => T5.states.index.get(id);
const A = 0, B = 1;

const fresh = (seed = '1') => createSim({ tables: T5, tablesHash: 'h', seed, startYear: 1836 });
function ctxOf(sim, week = sim.world.week) {
  sim.world.week = week;
  const alerts = [], reasons = [], issued = [];
  return { world: sim.world, tables: sim.tables, rng: sim.rng, date: dateOf(week, sim.world.startYear), scratch: {},
    alerts, reasons, issued, handlers: { ...COMMANDS, ...POL }, issue(c) { issued.push(c); },
    reason(r) { reasons.push(r); }, alert(a) { alerts.push(a); sim.world.alerts.push(a); } };
}
const cmd = (ctx, kind, args, nation = 't5_a') => (COMMANDS[kind] ?? POL[kind])(ctx, { kind, nation, args });
const rejects = (ctx) => ctx.alerts.filter((a) => a.kind === 'command-rejected').map((a) => a.code);

test('state_build: checks, queue, weekly start with no budget or cash check (the site pays as it buys: tests/state-site-payment.test.js)', () => {
  const sim = fresh(), { world } = sim, F = world.fiscal, ctx = ctxOf(sim, 3);
  cmd(ctx, 'state_build', { state: 't5_b3', type: 'wagons' });
  cmd(ctx, 'state_build', { state: 't5_a0', type: 'school' });           // a school is the Schools institution's fixed staff: never built
  cmd(ctx, 'state_build', { state: 't5_a0', type: 'wagons', size: -1 });
  assert.deepEqual(rejects(ctx), ['not_own', 'fixed', 'range']);
  cmd(ctx, 'state_build', { state: 't5_a0', type: 'wagons', size: 2 });
  assert.equal(F.queue.length, 1);
  world.nations.treasury[A] = 0;                                         // an empty treasury does not hold it: no cash check
  const cost = investment.projectCost(ctx, 'wagons', S('t5_a0'), 2);
  const nSites = world.sites.length;
  startQueued(ctx, A);
  assert.equal(F.queue.length, 0);
  const site = world.sites[nSites];
  assert.equal(world.sites.length, nSites + 2);                          // each level is its own construction
  assert.equal(site.size, 1);
  assert.equal(site.purpose, 'state'); assert.equal(site.ownerType, HOLDER.TREASURY); near(site.cost + world.sites[nSites + 1].cost, cost);
  assert.equal(site.cash, 0);                                            // no advance
  const before = rejects(ctx).length;   // no cap on the player's queue, as in Victoria 3 (statebuild.js AI_QUEUE is the AI's own)
  for (let k = 0; k < SB.AI_QUEUE + 1; k++) cmd(ctx, 'state_build', { state: 't5_a1', type: 'wagons' });
  assert.ok(!rejects(ctx).slice(before).includes('full'));
});

test('stamp duty on new building: 5% x cost x collection, once per private site; shares locked on the test model', () => {
  const sim = fresh(), { world } = sim, F = world.fiscal, ctx = ctxOf(sim, 1);
  cmd(ctx, 'set_stamp', { kind: 'building', rate: 0.04 });
  cmd(ctx, 'set_stamp', { kind: 'building', rate: 0.05 });           // same quarter: no lock
  cmd(ctx, 'set_stamp', { kind: 'shares', rate: 0.02 });
  cmd(ctx, 'set_stamp', { kind: 'building', rate: 0.5 });
  assert.deepEqual(rejects(ctx), ['locked', 'range']);
  near(F.stamp[A * STAMP.N + STAMP.BUILDING], 0.05);
  world.nations.ownersCash[A] = 1e5;
  const s = S('t5_a0');
  const i = investment.startSite(ctx, { state: s, type: 'mill', owner: A, size: 1, cost: 1000, equity: 0, loan: 0, bank: -1 });
  const o0 = world.nations.ownersCash[A], t0 = world.nations.treasury[A], m0 = moneyTotal(world);
  chargeStamps(ctx);
  const paid = 0.05 * 1000 * F.collect[s];
  near(o0 - world.nations.ownersCash[A], paid); near(world.nations.treasury[A] - t0, paid);
  near(F.levyTotal[A * LEVY.N + LEVY.BUILDING], paid); near(world.flows.levyWeek[A], paid);
  near(moneyTotal(world), m0);
  assert.equal(world.sites[i].stamp, 1);
  chargeStamps(ctx);
  near(F.levyTotal[A * LEVY.N + LEVY.BUILDING], paid);                   // once only
});

test('nudges: licence fee 5% of revenue from private buildings (levy, acct.profit), limits; no invitation', () => {
  const sim = fresh(), { world } = sim, F = world.fiscal, ctx = ctxOf(sim, 1);
  const b = world.buildings.findIndex((x) => x.type === 'mill' && world.states.nation[x.state] === A);
  assert.ok(b >= 0);
  const bd = world.buildings[b];
  cmd(ctx, 'nudge', { kind: 'licence', type: 'mill', rate: 0.05 });
  cmd(ctx, 'nudge', { kind: 'licence', type: 'mill', rate: 0.05 });
  cmd(ctx, 'nudge', { kind: 'licence', type: 'farm', rate: 0.2 });
  cmd(ctx, 'nudge', { kind: 'licence', type: 'ironworks', rate: 0.05 });
  assert.deepEqual(rejects(ctx), ['duplicate', 'range', 'limit']);
  let rev = 0;
  for (const x of world.buildings) if (x.type === 'mill' && world.states.nation[x.state] === A) { x.acct.revenue = 500; rev += 500; }
  for (const x of world.buildings) if (x.type === 'farm') x.acct.revenue = 0;
  const t0 = world.nations.treasury[A], c0 = bd.cash, p0 = bd.acct.profit, m0 = moneyTotal(world);
  runNudges(ctx);
  near(world.nations.treasury[A] - t0, 0.05 * rev); near(c0 - bd.cash, 25); near(p0 - bd.acct.profit, 25); near(moneyTotal(world), m0);
  const id = F.nudges.find((x) => x.type === 'mill').id;
  cmd(ctx, 'nudge', { cancel: id });
  assert.equal(F.nudges.filter((x) => x.nation === A).length, 0);
  cmd(ctx, 'nudge', { kind: 'invite', state: 't5_a0' });
  assert.equal(rejects(ctx).at(-1), 'unknown_kind', 'the invitation lever is gone (owners commit their whole pool)');
});

test('lend_abroad is refused (no_state_loans, V3WAY s.7); an old save\'s loan is still paid across at 6.3b (0.5% fee) and serviced: i = owed x r / 12, due = i + orig / 120', () => {
  const sim = fresh(), { world } = sim, F = world.fiscal, ctx = ctxOf(sim, 1);
  world.nations.treasury[A] = 1e6; world.nations.treasury[B] = -100;
  cmd(ctx, 'lend_abroad', { to: 't5_a', amount: 10 });
  cmd(ctx, 'lend_abroad', { to: 't5_b', amount: 3e5 });
  cmd(ctx, 'lend_abroad', { to: 't5_b', amount: 1000 });
  assert.deepEqual(rejects(ctx), ['no_state_loans', 'no_state_loans', 'no_state_loans']);
  assert.equal(F.govLoans.length, 0, 'no new loan is ever started');
  orderLoan(ctx, A, { to: 't5_b', amount: 1000 });                     // the record an old save holds
  assert.equal(F.govLoans.length, 1); assert.equal(F.govLoans[0].pending, 1000); assert.equal(F.govLoans[0].owed, 0);
  const m0 = moneyTotal(world), o0 = world.nations.ownersCash[A];
  runLoans(ctx);
  const L = F.govLoans[0], got = 1000 * (1 - 0.005);
  near(L.owed, got); near(world.nations.treasury[A], 1e6 - 1000); near(world.nations.treasury[B], -100 + got);
  near(world.nations.ownersCash[A] - o0, 5); near(moneyTotal(world), m0);
  near(L.rate, borrowRate(world, B));
  const ctx3 = ctxOf(sim, 3), tB = world.nations.treasury[B], tA = world.nations.treasury[A];
  runLoans(ctx3);
  const i = got * L.rate / 12, due = i + got / 120;
  near(tB - world.nations.treasury[B], due); near(world.nations.treasury[A] - tA, due * 0.995);
  near(L.owed, got + i - due);
});

/** runWith(sim, n, extra): n weeks with the Phase 3 ledger checks; `extra(ctx)` runs as a last stage in the first week. */
function runWith(sim, n, extra) {
  const ledger = createLedger(PHASE3_CHECKS);
  for (let k = 0; k < n; k++) {
    const stages = k === 0 && extra ? [...STAGES, { id: 'extra', cadence: 'weekly', phase: 10, run: extra }] : STAGES;
    runWeek(sim, { stages, ledger });
  }
}

test('transferState: refusals; money and bank books kept (ledger holds that week and after); loans re-denominated', () => {
  const sim = fresh();
  runWith(sim, 6);
  const { world } = sim, a2 = S('t5_a2');
  assert.equal(canTransfer(world, T5, S('t5_a1'), B), 'capital');
  assert.equal(canTransfer(world, T5, a2, A), 'nation');
  assert.deepEqual(neighbours(world, T5, a2), [B]);
  let cashS = 0;
  const nP = world.households.cash.length / world.dims.nStates;
  for (let p = 0; p < nP; p++) cashS += world.households.cash[a2 * nP + p];
  assert.ok(cashS > 0);
  let moved = false;
  runWith(sim, 5, (ctx) => { moved = transferState(ctx, a2, B, 'test'); });
  assert.ok(moved);
  assert.equal(world.states.nation[a2], B);
  for (const L of world.credit.loans) {
    const bd = L.bType === HOLDER.BUILDING ? world.buildings[L.bId] : null;
    if (bd?.state === a2) { assert.equal(L.cur, B); assert.equal(L.foreign, L.bank !== B); }
  }
  // the Phase 3 checks (money-banks, deposits, bank-balance, loan-book, bullion) held in the transfer week and 4 more
});

test('land for debt: offered only past 3 years of taxes and with a border state; bonds of the creditor written off', () => {
  const sim = fresh(), { world } = sim, ctx = ctxOf(sim, 2);
  world.fiscal.taxYear[A] = 100; world.nations.debt[A] = 250;
  assert.equal(landState(ctx, B, A), -1);                               // 250 <= 300
  world.nations.debt[A] = 400;
  assert.equal(landState(ctx, B, A), S('t5_a2'));                       // the only a-state bordering t5_b
  assert.equal(landState(ctx, A, A), -1);
});

test('harvest cards: H08 B relief 0.5 x loss x 13 x farm income (RELIEF); H08 C levee and H09 C irrigation as named works', () => {
  const sim = fresh();
  runWith(sim, 2);
  const { world } = sim, ctx = ctxOf(sim, world.week), s = S('t5_a0'), F = world.fiscal;
  world.harvest.dMult[s] = 0.6;
  const h8 = eventHandler('H08');
  const t0 = world.nations.treasury[A], r0 = F.spendTotal[A * N_LINE + LINE.RELIEF];
  h8.apply(ctx, { event: 'H08', nation: A, unit: s }, 'B');
  const paid = F.spendTotal[A * N_LINE + LINE.RELIEF] - r0;
  assert.ok(paid > 0); near(t0 - world.nations.treasury[A], paid);
  h8.apply(ctx, { event: 'H08', nation: A, unit: s }, 'C');
  eventHandler('H09').apply(ctx, { event: 'H09', nation: A, unit: s }, 'C');
  assert.deepEqual(F.projects.map((p) => [p.kind, p.weeks]), [['levee', SB.LEVEE_WEEKS], ['irrigation', SB.IRRIGATION_WEEKS]]);
  near(F.projects[0].cost, namedCost(world, s, 'levee'));
  near(F.projects[0].cost, SB.LEVEE_COST * F.wf[s] / SB.FULL_WF);
  const tp = world.nations.treasury[A], irrWeek = F.projects[1].perWeek;
  near(irrWeek, namedCost(world, s, 'irrigation') / SB.IRRIGATION_WEEKS);
  for (let k = 0; k < SB.LEVEE_WEEKS; k++) runProjects(ctx);
  near(tp - world.nations.treasury[A], namedCost(world, s, 'levee') + SB.LEVEE_WEEKS * irrWeek, 1e-9);
  assert.equal(F.levee[s], 1);
  assert.equal(F.projects.length, 1);
});

test('explain: answer (yes / no from aiAccepts) and gap (ledger of the six weighted measure differences)', async () => {
  const out = [];
  const h = createHost({ post: (m) => out.push(m) });
  await h.handle({ type: IN.INIT, seed: '1', sources: [new URL('testmodel/', MAPS).href, economyFixture('chain').href], checks: false });
  await h.handle({ type: IN.STEP, weeks: 4 });
  out.length = 0;
  ['answer:t5_a:t5_b:treaty', 'gap:t5_a', 'gap:t5_b'].forEach((id, i) => h.handle({ type: IN.DETAIL, what: 'explain', id, reqId: i }));
  h.flush();
  const got = out.filter((m) => m.type === OUT.DETAIL).map((m) => m.data);
  assert.equal(got.length, 3);
  assert.ok(got[0].value === 'yes' || got[0].value === 'no');
  assert.equal(got[0].lines[0].key, 'rel');
  for (const e of got.slice(1)) near(sumLines(e.lines), e.value);
  near(got[1].value, -got[2].value);                                     // two nations: each is the other's rival
});

test('AI: the lend step is gone (V3WAY s.7); works desk queues an allowed best plan', async () => {
  const gaps = await import('../core/ai/gaps.js');
  const { worksStateBuild } = gaps;
  assert.equal(gaps.lendStep, undefined);
  const sim = fresh(), { world } = sim, ctx = ctxOf(sim, 1);
  world.nations.treasury[A] = 1e6; world.nations.treasury[B] = -100;
  world.nations.outputYear[B] = 1000; world.nations.debt[B] = 800;       // debt / output 0.8: B's premium climbs
  // sized by the private rule on the return (investment audit M8 (a), 16 Dec 2026: investment.sizeOf; was R x hurdle)
  const c = { state: S('t5_a0'), type: 'wagons', perUnit: { ret: 0.15, hurdle: 0.1, cost: 100 }, scale: 50 };
  world.ai.band[A] = 2;
  assert.equal(worksStateBuild(ctx, A, { R: 1.5, c }, 1.2), true);
  assert.equal(ctx.issued.at(-1).kind, 'state_build');
  near(ctx.issued.at(-1).args.size, 50 * 0.02 * Math.min(5, (0.15 - 0.1) / 0.05));
  assert.equal(worksStateBuild(ctx, A, { R: 1.5, c: { ...c, type: 'mill' } }, 1.2), true);    // Laissez-faire: no private construction, the state may use it all
  assert.equal(worksStateBuild(ctx, A, { R: 1.0, c }, 1.2), false);     // under the bar
});

test('state_build law share (V3 numbers): private construction never refuses the order; an item over the share waits, the next one starts', () => {
  const sim = fresh(), { world } = sim, F = world.fiscal, ctx = ctxOf(sim, 3);
  const cost = investment.projectCost(ctx, 'mill', S('t5_a0'), 1);
  const site = (ownerType, purpose, c) => ({ owner: A, ownerType, purpose, type: ownerType === HOLDER.TREASURY ? 'mill' : 'wagons', cost: c, state: S('t5_a0'), size: 1 });
  const rej = () => { ctx.alerts.length = 0; F.queue.length = 0; cmd(ctx, 'state_build', { state: 't5_a0', type: 'mill' }); return rejects(ctx); };
  for (const [share, stateC] of [[0.75, 2.9], [0.25, 1 / 3], [0.5, 1], [0.9, 8.9]]) {
    world.lawFx.stateBuild[A] = share;
    world.sites = [site(HOLDER.TREASURY, 'state', cost * 9)];
    assert.deepEqual(rej(), [], `no private, share ${share}`);
    world.sites = [site(HOLDER.OWNERS, 'private', cost), site(HOLDER.TREASURY, 'state', cost * stateC * 1.2)];
    assert.deepEqual(rej(), [], `over ${share}: still queued`);
    assert.equal(F.queue.length, 1);
  }
  // over the share: the mill waits, the infrastructure item behind it starts
  world.lawFx.stateBuild[A] = 0.25;
  world.sites = [site(HOLDER.OWNERS, 'private', cost), site(HOLDER.TREASURY, 'state', cost * 5)];
  F.queue.length = 0;
  cmd(ctx, 'state_build', { state: 't5_a0', type: 'mill' });
  cmd(ctx, 'state_build', { state: 't5_a0', type: 'wagons' });
  assert.equal(F.queue.length, 2);
  world.nations.treasury[A] = 1e9; F.spendMonth[A] = 0;
  startQueued(ctx, A, 1, 4);
  assert.deepEqual(F.queue.map((q) => q.type), ['mill']);
  assert.equal(world.sites.at(-1).type, 'wagons');
});

test('Privatize lists just the selected building, allows withdrawal and transfers affordable state levels', () => {
  const sim = fresh(), { world } = sim, ctx = ctxOf(sim, 3);
  const sites = world.buildings.filter((x) => world.states.nation[x.state] === A && !x.plot && !x.closed && x.capacity > 0 && !isInfra(T5, x.type)).slice(0, 2);
  const [bd, other] = sites;
  for (const x of sites) {
    Object.assign(x, { ownerType: HOLDER.TREASURY, ownerNation: A, revE: 100, costE: 50, levels: 3, loanIds: [] });
    delete x.shares;
  }
  world.lawFx.privateInvest[A] = 1;
  world.lawFx.privatize[A] = 0;
  const offer = () => saleOffer(world, T5, bd, A);
  const site = () => ({ id: bd.id, sale: offer(), typeName: bd.type, methods: [], owner: {} });
  const ui = { store: { week: 3 }, send: (c) => cmd(ctx, c.kind, c.args) };
  const price = offer().price;
  world.nations.ownersCash[A] = 1.5 * price;
  assert.match(saleButton(site(), true), /aria-pressed="false"/);
  const watch = createListWatch();
  watch.next(sim);
  orderSale(ui, site(), true);
  assert.equal(watch.next(sim).buildings.find((x) => x.id === bd.id).sale.on, true);
  assert.match(typeRow({ items: [site()], methods: [] }), /data-act="privatize"[^>]*aria-pressed="true"/);
  assert.match(registryRows([site()])[0].cells.owner, /aria-pressed="true"/);
  orderSale(ui, site(), false);
  privatize(ctx, A);
  assert.equal(offer().levels, 3);
  orderSale(ui, site(), true);
  bd.revE = 0;
  privatize(ctx, A);
  assert.equal(offer().levels, 3);
  bd.revE = 100;
  const before = world.nations.treasury[A];
  privatize(ctx, A);
  near(world.nations.treasury[A] - before, price, 1e-9);
  assert.equal(offer().levels, 2);
  assert.equal(saleOffer(world, T5, other, A).levels, 3);
  world.nations.ownersCash[A] = 10 * price;
  world.lawFx.privateInvest[A] = 0;
  assert.match(saleButton(site()), /disabled/);
  privatize(ctx, A);
  assert.equal(offer().levels, 2);
  world.lawFx.privateInvest[A] = 1;
  privatize(ctx, A);
  assert.equal(offer().levels, 0);
  assert.equal(offer().on, true);
  assert.doesNotMatch(saleButton(site(), true), /disabled/);
  orderSale(ui, site(), false);
  assert.equal(offer().on, false);
  assert.match(registryRows([site()])[0].cells.owner, /No state levels yet/);
  world.lawFx.privatize[A] = 1;
  for (const html of [saleButton(site(), true), registryRows([site()])[0].cells.owner, typeRow({ items: [site()], methods: [] })]) {
    assert.match(html, /sale-forced[^>]*aria-pressed="true"[^>]*Locked by Laissez-Faire[^>]*disabled>.*>ON</);
  }
  const selection = { sel: new Set([bd.id]) };
  assert.match(bulkHtml(selection, [site()]), /data-bulk="privatize" disabled.*Laissez-Faire/);
  assert.equal(checkNudge(ctx, A, { kind: 'privatize', building: bd.id, on: false }), 'law');
  world.lawFx.privatize[A] = 0;
  assert.match(bulkHtml(selection, [site()]), /data-bulk="privatize">/);
  orderSale(ui, site(), true);
  assert.equal(offer().on, true);
  world.sites.push({ id: 99001, type: bd.type, state: bd.state, owner: A, ownerType: HOLDER.TREASURY,
    size: 1, cost: 1000, cash: 0, loanId: -1, done: false });
  openVintage(ctx, world.sites.length - 1);
  assert.equal(offer().levels, 1);
  const treasury = world.nations.treasury[A], nextPrice = offer().price;
  privatize(ctx, A);
  near(world.nations.treasury[A] - treasury, nextPrice, 1e-9);
  assert.equal(offer().levels, 0);
  assert.equal(offer().on, true);
});

test('privatize: under Laissez-faire the owners\' pool buys the state\'s levels at the V3 price (250 / 1,000 of base build cost a level), as far as its cash reaches, money conserved; other steps do nothing', () => {
  const sim = fresh(), { world } = sim, ctx = ctxOf(sim, 3);
  const b = world.buildings.findIndex((x) => x.ownerType !== HOLDER.TREASURY && x.capacity > 0 && !isInfra(T5, x.type));
  assert.ok(b >= 0);
  const bd = world.buildings[b], n = world.states.nation[bd.state];
  bd.ownerType = HOLDER.TREASURY; bd.ownerNation = n; bd.revE = 100; bd.costE = 50; bd.levels = 3; delete bd.shares;
  const price = privatizationPrice(world, T5, bd);
  assert.ok(price > 0);
  world.lawFx.privatize[n] = 1; world.nations.ownersCash[n] = 1.5 * price;   // cash for one level
  const tr1 = world.nations.treasury[n];
  privatize(ctx, n);
  near(world.nations.treasury[n] - tr1, price, 1e-9);
  assert.deepEqual(bd.shares.map((s) => [s.type, s.lv]).sort(), [[HOLDER.OWNERS, 1], [HOLDER.TREASURY, 2]].sort(), 'one level changed hands');
  assert.equal(bd.ownerType, HOLDER.TREASURY, 'the state still holds the most');
  world.lawFx.privatize[n] = 0; privatize(ctx, n);
  assert.equal(bd.ownerType, HOLDER.TREASURY);
  world.lawFx.privatize[n] = 1;
  world.nations.ownersCash[n] = 0; privatize(ctx, n);                     // pool cannot pay: skipped
  assert.equal(bd.ownerType, HOLDER.TREASURY);
  world.nations.ownersCash[n] = 1e12;
  const total = moneyTotal(world), tr = world.nations.treasury[n];
  privatize(ctx, n);
  assert.equal(bd.ownerType, HOLDER.OWNERS);
  assert.ok(world.nations.treasury[n] > tr);
  near(moneyTotal(world), total, 1e-9);
});
