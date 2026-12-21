import { economyFixture } from './economy-fixture.js';
// Improve relations (V3 increase_relations): the embassy, its weekly pay and goodwill, its ends, the commands, the AI's use,
// the old-save fill and the nation card. Light: a chain world, no long runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, COMMAND_HANDLERS } from '../core/tick.js';
import { DIPLO } from '../core/politics/consts.js';
import { runEmbassies, relTargetOf, goodwillOf, checkEmbassy, monthEnd } from '../core/politics/diplomacy.js';
import { LINE, N_LINE } from '../core/fiscal/consts.js';
import { restrideLines, fillMissing } from '../saves/migrations.js';
import * as diplomacy from '../ui/screens/diplomacy.js';

const MAPS = new URL('../maps/', import.meta.url);
const { tables: T5 } = await loadTables([new URL('testmodel/', MAPS), economyFixture('chain')]);
const fresh = () => createSim({ tables: T5, tablesHash: 'h', seed: '1', startYear: 1836 });
const ctxOf = (sim, extra = {}) => ({ world: sim.world, tables: sim.tables, rng: sim.rng, scratch: {}, date: { month: 0 },
  handlers: COMMAND_HANDLERS, reasons: [], alerts: [], reason(r) { this.reasons.push(r); }, alert(a) { this.alerts.push(a); }, ...extra });
const A = T5.nations.index.get('t5_a'), B = T5.nations.index.get('t5_b');
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} vs ${b}`);
const cmd = (kind, args) => ({ kind, nation: 't5_a', args });

function open(sim, extra = {}) {
  const { world } = sim, ctx = ctxOf(sim, extra), nN = world.dims.nNations;
  world.politics.weekOutput[A] = 1000;
  world.nations.treasury[A] = 1e6;
  COMMAND_HANDLERS.improveRelations(ctx, cmd('improveRelations', { to: 't5_b' }));
  return { world, ctx, nN, i: A * nN + B, j: B * nN + A };
}
const cashSum = (world) => world.households.cash.reduce((a, b) => a + b, 0);

test('monthly targets match pairwise trade shares after book changes and zero trade', () => {
  const sim = fresh(), w = sim.world, { nNations: N, nGoods: G } = w.dims;
  const year = w.trade.book.year;
  for (const amount of [0.0123, 0]) {
    year.fill(0);
    year[(A * N + B) * G] = amount;
    year[(B * N + A) * G + 1] = amount * 3;
    monthEnd(ctxOf(sim), 4);
    for (let a = 0; a < N; a++) for (let b = a + 1; b < N; b++)
      assert.equal(w.diplo.relTarget[a * N + b], relTargetOf(w, sim.tables, a, b));
  }
});

test('a paid week costs 0.0015 x weekly output, goes to the capital Professionals, is booked on EMBASSIES, and earns +0.21 relations and goodwill', () => {
  const sim = fresh(), { world, ctx, i, j } = open(sim);
  assert.equal(ctx.alerts.length, 0); assert.equal(world.diplo.embassy[i], 1);
  const r0 = world.diplo.rel[i], money0 = world.nations.treasury[A] + cashSum(world), t0 = world.nations.treasury[A];
  world.week = 3;                                              // started at week 0: four weekly steps
  runEmbassies(ctx, 4);
  const cost = DIPLO.EMBASSY_COST * 1000;
  near(t0 - world.nations.treasury[A], 4 * cost, 1e-9);
  near(world.nations.treasury[A] + cashSum(world), money0, 1e-6);                     // money conserved: the treasury's drop is the households' gain
  near(world.flows.spendWeek[A * N_LINE + LINE.EMBASSIES], 4 * cost, 1e-9);
  near(world.diplo.goodwill[i], 4 * 0.21); near(world.diplo.rel[i] - r0, 4 * 0.21); assert.equal(world.diplo.rel[j], world.diplo.rel[i]);
});

test('an unpaid week gains nothing and says so once; paying again resumes', () => {
  const sim = fresh(), { world, ctx, i } = open(sim);
  world.nations.treasury[A] = 0; world.week = 1;
  runEmbassies(ctx, 2); runEmbassies(ctx, 1);
  assert.equal(world.diplo.goodwill[i], 0);
  assert.equal(ctx.reasons.filter((r) => r.act === 'embassy_stall').length, 1);
  world.nations.treasury[A] = 1e6; world.week = 2;
  runEmbassies(ctx, 1);
  near(world.diplo.goodwill[i], 0.21);
});

test('it ends at relations 50 (alert for the human), and at goodwill 50 (the last gain is the room left)', () => {
  let sim = fresh(), { world, ctx, i } = open(sim);
  world.setup.player = A;
  world.diplo.rel[i] = world.diplo.rel[B * world.dims.nNations + A] = 49.9; world.week = 0;
  runEmbassies(ctx, 1);
  assert.equal(world.diplo.embassy[i], 0);
  assert.ok(world.diplo.rel[i] >= 50);
  assert.ok(ctx.alerts.some((a) => a.kind === 'embassy-ended'));
  assert.ok(ctx.reasons.some((r) => r.act === 'embassy_end'));
  sim = fresh(); ({ world, ctx, i } = open(sim));
  world.diplo.goodwill[i] = 49.9; world.week = 0;
  runEmbassies(ctx, 1);
  near(world.diplo.goodwill[i], 50); assert.equal(world.diplo.embassy[i], 0);
  assert.equal(checkEmbassy(ctx, A, B), 'goodwill');
});

test('a tariff war or an embargo ends it; a recall keeps the goodwill', () => {
  let sim = fresh(), { world, ctx, i } = open(sim);
  world.diplo.wars.push({ a: B, b: A, good: -1, since: 0, rounds: 0, lastMove: 0, lastA: -999, lastB: -999 });
  runEmbassies(ctx, 1); assert.equal(world.diplo.embassy[i], 0);
  sim = fresh(); ({ world, ctx, i } = open(sim));
  world.trade.overrides.push({ kind: 'embargo', nation: 't5_b', target: 't5_a', until: 999 });
  runEmbassies(ctx, 1); assert.equal(world.diplo.embassy[i], 0);
  sim = fresh(); ({ world, ctx, i } = open(sim));
  world.week = 1; runEmbassies(ctx, 2);
  COMMAND_HANDLERS.recallEmbassy(ctx, cmd('recallEmbassy', { to: 't5_b' }));
  assert.equal(world.diplo.embassy[i], 0); near(world.diplo.goodwill[i], 0.42);
});

test('goodwill is a term of the relations target, so the drift does not erase it', () => {
  const sim = fresh(), { world } = sim, nN = world.dims.nNations;
  const t0 = relTargetOf(world, sim.tables, A, B);
  world.diplo.goodwill[A * nN + B] = 7; world.diplo.goodwill[B * nN + A] = 3;
  near(goodwillOf(world, A, B), 10); near(relTargetOf(world, sim.tables, A, B) - t0, 10);
  world.diplo.rel[A * nN + B] = world.diplo.rel[B * nN + A] = 10;
  monthEnd(ctxOf(sim), 4);                                       // no embassy open: the earned goodwill still holds the target up
  assert.ok(world.diplo.rel[A * nN + B] >= 10 - 1e-9 || world.diplo.relTarget[A * nN + B] >= t0 + 10 - 1e-9);
});

test('the commands reject self, decentralized, exists, relations, war and embargo', () => {
  const rejected = (sim, c, kind = 'improveRelations', tables = null) => {
    const ctx = ctxOf(sim, tables ? { tables } : {});
    COMMAND_HANDLERS[kind](ctx, c); return ctx.alerts.find((a) => a.kind === 'command-rejected')?.code ?? null;
  };
  let sim = fresh(); sim.world.politics.weekOutput[A] = 1000;
  assert.equal(rejected(sim, cmd('improveRelations', { to: 't5_a' })), 'self');
  assert.equal(checkEmbassy(ctxOf(sim), A, A), 'self');
  assert.equal(rejected(sim, cmd('improveRelations', { to: 't5_b' })), null);
  assert.equal(rejected(sim, cmd('improveRelations', { to: 't5_b' })), 'exists');
  assert.equal(rejected(fresh(), cmd('recallEmbassy', { to: 't5_b' }), 'recallEmbassy'), 'none');
  sim = fresh(); const nN = sim.world.dims.nNations;
  sim.world.diplo.rel[A * nN + B] = 50;
  assert.equal(rejected(sim, cmd('improveRelations', { to: 't5_b' })), 'relations');
  sim = fresh(); sim.world.diplo.wars.push({ a: A, b: B, good: -1, since: 0, rounds: 0, lastMove: 0, lastA: -999, lastB: -999 });
  assert.equal(rejected(sim, cmd('improveRelations', { to: 't5_b' })), 'war');
  sim = fresh(); sim.world.trade.overrides.push({ kind: 'embargo', nation: 't5_a', target: 't5_b', until: 999 });
  assert.equal(rejected(sim, cmd('improveRelations', { to: 't5_b' })), 'embargo');
  sim = fresh();
  const rows = T5.nations.rows.map((r, n) => (n === B ? { ...r, playable: false } : r));
  assert.equal(rejected(sim, cmd('improveRelations', { to: 't5_b' }), 'improveRelations', { ...T5, nations: { ...T5.nations, rows } }), 'decentralized');
});

test('an old save with 18-line budget arrays (fares, no embassies) migrates to 18 lines without fares and gets zeroed embassy arrays', () => {
  const sim = fresh(), { world } = sim, nN = world.dims.nNations, old = sim.world;
  world.fiscal.level[LINE.BANK_RESCUE] = 0.7;
  // the layout before embassies: lines 0-14, fares at 15, bank rescues and licences at 16-17
  const shrink = (a) => { const b = new Float64Array(nN * 18); for (let n = 0; n < nN; n++) for (let l = 0; l < 18; l++) b[n * 18 + l] = l === 15 ? 9 : a[n * N_LINE + (l < 15 ? l : l - 1)]; return b; };
  world.fiscal.level = shrink(world.fiscal.level); world.fiscal.need = shrink(world.fiscal.need);
  world.fiscal.spendTotal = shrink(world.fiscal.spendTotal); world.flows.spendWeek = shrink(world.flows.spendWeek);
  for (const k of ['embassy', 'embassyFrom', 'embassyStall', 'goodwill']) delete world.diplo[k];
  const done = fillMissing(world, fresh().world);
  assert.equal(world.fiscal.level.length, nN * N_LINE); assert.equal(world.flows.spendWeek.length, nN * N_LINE);
  assert.equal(world.fiscal.level[LINE.EMBASSIES], 0);   // restride zero-fills the new line
  assert.equal(world.fiscal.level[LINE.BANK_RESCUE], 0.7);   // fares dropped, the lines after moved down
  assert.ok(done.includes('diplo.embassy') && done.includes('diplo.goodwill'));
  assert.equal(world.diplo.embassy.length, nN * nN); assert.equal(world.diplo.goodwill.reduce((a, b) => a + b, 0), 0);
  assert.equal(restrideLines(world).length, 0); assert.equal(old, world);
});

test('nation card: the Improve relations button with its weekly cost, locked buttons with weeks to go, and the top goods traded', () => {
  const ids = ['a', 'b', 'c'], names = ['Alpha', 'Beta', 'Gamma'], rel = Float64Array.from([0, 30, 12, 30, 0, 70, 12, 70, 0]);
  const emb = (on, blocked = null) => ({ cost: 1.5, gain: 0.21, max: 50, end: 50, to: { b: { on, goodwill: 4.2, stalled: false, blocked }, c: { on: false, goodwill: 0, blocked: 'war' } } });
  const card = (e, m = 1, trade = null) => diplomacy.nationCardHtml({ ids, names, me: 0, m, rel, moves: null, trade, ag: { list: [], wars: [], risk: [], embassy: e } });
  let html = card(emb(false));
  assert.match(html, /class="dp-improve"/); assert.match(html, /Improve relations <small>£1\.50 a week/);
  assert.match(html, /needs 40 · ~48 wk with an embassy/);          // 10 / 0.21 = 47.6 -> 48
  html = card(emb(true));
  assert.match(html, /Recall embassy/); assert.match(html, /\+0\.21 a week/); assert.match(html, /goodwill 4\.2 \/ 50/);
  html = card(emb(false), 2);                                         // a blocked one is disabled and says why
  assert.match(html, /class="dp-improve dp-low"[^>]* disabled/); assert.match(html, /a tariff war stands between you/);
  assert.doesNotMatch(html, /with an embassy/);
  const store = { static: { stateNation: [0, 1, 2], ids: { nations: ['a', 'b', 'c'], goods: ['grain', 'cloth', 'iron'] } },
    snap: { arrays: { price: new Float64Array([2, 3, 4, 2, 3, 4, 2, 3, 4]) }, trade: { routes: [
      { src: 1, dst: 0, good: 0, shipped: 10 }, { src: 2, dst: 0, good: 2, shipped: 5 }, { src: 0, dst: 1, good: 1, shipped: 4 }] } } };
  const trade = diplomacy.tradeWithModel(store, T5, 0, 'b');
  assert.deepEqual(trade.buy.map((x) => x.gid), ['grain']); assert.deepEqual(trade.sell.map((x) => x.gid), ['cloth']);
  html = card(emb(false), 1, trade);
  assert.match(html, /Trade with them/); assert.match(html, /data-open="trade"[^>]*tab[^>]*tariff/); assert.match(html, /You buy/); assert.match(html, /You sell/);
});

test('the AI opens an embassy toward the partner whose treaty only relations refuse, when it holds 26 weeks of the cost; recalls when it cannot pay', async () => {
  const { embassies } = await import('../core/ai/cabinet.js');
  const sim = fresh(), { world } = sim, nN = world.dims.nNations, issued = [];
  const ctx = ctxOf(sim, { issue: (c) => issued.push(c), aiReasons: [] });
  world.politics.weekOutput[A] = 1000; world.nations.revenueYear[A] = 1000;
  world.nations.tariffLevel[B] = 2; world.nations.tariffLevel[A] = 2;
  world.trade.book.year[(B * nN + A) * world.dims.nGoods] = 1e6; world.trade.book.year[(A * nN + B) * world.dims.nGoods] = 1e6;
  world.diplo.rel[A * nN + B] = world.diplo.rel[B * nN + A] = 5;
  world.nations.treasury[A] = 25 * DIPLO.EMBASSY_COST * 1000;
  embassies(ctx, A); assert.equal(issued.length, 0, 'under 26 weeks of the cost: no embassy');
  world.nations.treasury[A] = 27 * DIPLO.EMBASSY_COST * 1000;
  embassies(ctx, A); assert.deepEqual(issued.map((c) => [c.kind, c.args.to]), [['improveRelations', 't5_b']]);
  world.diplo.embassy[A * nN + B] = 1; world.nations.treasury[A] = 1;
  embassies(ctx, A); assert.equal(issued.at(-1).kind, 'recallEmbassy');
});
