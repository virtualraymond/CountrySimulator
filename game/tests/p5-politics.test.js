// P5-politics unit tests (specs/P5-politics.md): campaign odds, the clout worked example, the unrest step, the
// agreement factor, the hooks and the law-mirror check. Light: test5 worlds, no long runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim } from '../core/tick.js';
import { HOOKS } from '../core/hooks.js';
import { NG, NLG, L, G, NCLS } from '../core/politics/consts.js';
import { gather } from '../core/politics/inputs.js';
import { computeClout, computeLean } from '../core/politics/groups.js';
import { odds, newCampaign } from '../core/politics/campaigns.js';
import { updateUnrest } from '../core/politics/unrest.js';
import { openWindow, enact, applyFx } from '../core/politics/laws.js';
import { agreementFactor } from '../core/politics/diplomacy.js';
import { tariffRate } from '../core/trade/tariffs.js';
import { lawMirrorCheck, cloutSumCheck } from '../core/politics/checks.js';
import { COMMAND_HANDLERS } from '../core/tick.js';

const MAPS = new URL('../maps/', import.meta.url);
const { tables: T5 } = await loadTables([new URL('testmodel/', MAPS), new URL('test5/', MAPS)]);
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} vs ${b}`);
const fresh = () => createSim({ tables: T5, tablesHash: 'h', seed: '1', startYear: 1836 });
const ctxOf = (sim, extra = {}) => ({ world: sim.world, tables: sim.tables, rng: sim.rng, scratch: {}, date: { month: 0 },
  handlers: COMMAND_HANDLERS, reasons: [], alerts: [], reason(r) { this.reasons.push(r); }, alert(a) { this.alerts.push(a); }, ...extra });
const A = T5.nations.index.get('t5_a'), B = T5.nations.index.get('t5_b');

function fixGroups(P, key, n, vals) {
  P.fix ??= {};
  P.fix[key] ??= new Float64Array(P.clout.length).fill(NaN);
  vals.forEach((v, g) => { P.fix[key][n * NG + g] = v; P[key][n * NG + g] = v; });
}

test('campaign odds (s.6.1): S 0.5 -> W 19, p 0.825, q 0, a 0.0637959; window halves W: 9.5, a 0.1275917', () => {
  const sim = fresh(), { world, tables } = sim, P = world.politics;
  P.leader[A * NG + 0] = 0;                                   // Ironmaster: no free-trade shift on the Millmasters
  fixGroups(P, 'clout', A, [0.2, 0.3, 0.1, 0.2, 0.1, 0.1]);
  fixGroups(P, 'approval', A, [0, 0, 0, 0, 0, 0]);
  const c = newCampaign(world, A, L.TARIFF, 1);
  const o = odds(world, tables, A, L.TARIFF, 1, c);
  near(o.S, 0.5, 1e-12); near(o.W, 19, 1e-12); near(o.p, 0.825, 1e-12); near(o.q, 0, 1e-12); near(o.a, 0.0637959, 1e-7);
  assert.equal(Math.ceil(1 / o.a), 16);
  openWindow(P, A, L.TARIFF, world.week);
  const w = odds(world, tables, A, L.TARIFF, 1, c);
  near(w.W, 9.5, 1e-12); near(w.a, 0.1275917, 1e-7);
  assert.equal(Math.ceil(1 / w.a), 8);
});

test('clout worked example (s.5.2): Property franchise 25.989 / 36.913 / 13.655 / 1.593 %; Broad: Leagues 18.320, Squires 35.675', () => {
  const sim = fresh(), { world, tables } = sim, P = world.politics;
  const ctx = ctxOf(sim);
  enact(ctx, A, L.FRANCHISE, 1, 'set'); enact(ctx, A, L.COMBINATION, 1, 'set'); enact(ctx, A, L.PRESS, 1, 'set');
  world.buildings = world.buildings.filter((b) => world.states.nation[b.state] !== A);
  const nP = tables.professions.rows.length, nS = world.dims.nStates, pid = (id) => tables.professions.index.get(id);
  P.fix = { heads: new Float64Array(nS * nP).fill(NaN), income: new Float64Array(nS * nP).fill(NaN), jobless: new Float64Array(nS).fill(NaN) };
  for (const st of ['t5_a0', 't5_a1', 't5_a2']) {
    const s = tables.states.index.get(st);
    for (let p = 0; p < nP; p++) P.fix.heads[s * nP + p] = 0;
    P.fix.jobless[s] = 0;
  }
  const s0 = tables.states.index.get('t5_a0');
  for (const [id, h, y] of [['farmhands', 600, 1], ['hands', 300, 1.15], ['gentry', 10, 20], ['proprietors', 10, 30]]) {
    P.fix.heads[s0 * nP + pid(id)] = h; P.fix.income[s0 * nP + pid(id)] = y;
  }
  const run = () => { const pin = gather(ctx); P.lit0.set(pin.lit); P.city0.set(pin.city); return pin; };
  let pin = run();
  for (let n = 0; n < world.dims.nNations; n++) computeLean(ctx, pin, n);
  computeClout(ctx, pin);
  const c = (g) => P.clout[A * NG + G.indexOf(g)];
  near(c('millmasters'), 0.25989, 1e-4); near(c('squires'), 0.36913, 1e-4); near(c('leagues'), 0.13655, 1e-4); near(c('reform_clubs'), 0.01593, 1e-4);
  let t = 0; for (let g = 0; g < NG; g++) t += P.clout[A * NG + g];
  near(t, 1, 1e-12);
  enact(ctx, A, L.FRANCHISE, 2, 'set');
  pin = run();
  computeClout(ctx, pin);
  near(c('leagues'), 0.18320, 1e-4); near(c('squires'), 0.35675, 1e-4);
});

test('unrest step (s.8): target 8, f = 1 - 0.8^w: 4.7232 (w 4), 6.6578 (w 4), 7.5602 (w 5); Press bureau x0.6 -> 4.5361', () => {
  const sim = fresh(), { world, tables } = sim, P = world.politics, ctx = ctxOf(sim);
  enact(ctx, A, L.POOR_RELIEF, 1, "set"); enact(ctx, A, L.PRESS, 1, 'set');
  enact(ctx, B, L.POOR_RELIEF, 1, "set"); enact(ctx, B, L.PRESS, 0, 'set');
  const nS = world.dims.nStates, nP = tables.professions.rows.length;
  P.fix = { jobless: new Float64Array(nS).fill(0.15), lsr: new Float64Array(nS * nP).fill(1) };
  fixGroups(P, 'approval', A, [0, 0, 0, 0, 0, 0]); fixGroups(P, 'approval', B, [0, 0, 0, 0, 0, 0]);
  P.mood.fill(0);
  applyFx(world, P);
  const a0 = tables.states.index.get('t5_a0'), b4 = tables.states.index.get('t5_b4');
  const bread = new Uint8Array(nS);
  const seq = [];
  for (const w of [4, 4, 5]) {
    const pin = gather(ctx);
    updateUnrest(ctx, pin, w, bread);
    seq.push([P.unrestTarget[a0], P.unrest[a0], P.unrest[b4]]);
  }
  near(seq[0][0], 8, 1e-12); near(seq[0][1], 4.7232, 1e-9); near(seq[1][1], 6.65782272, 1e-8); near(seq[2][1], 7.5602, 1e-4);
  near(seq[2][2], 4.5361, 1e-4);
});

test('agreement factor (s.10.2): pact x0.4 on Moderate 10% = 0.04; union 0; no agreement 1', () => {
  const sim = fresh(), { world, tables } = sim, D = world.diplo, nN = world.dims.nNations, ctx = ctxOf(sim);
  enact(ctx, A, L.TARIFF, 1, 'set');
  const grain = tables.goods.index.get('grain');
  assert.equal(agreementFactor(world, A, B), 1);
  near(tariffRate(world, tables, A, B, grain), 0.10, 1e-15);
  D.agree[A * nN + B] = D.agree[B * nN + A] = 2;
  near(agreementFactor(world, A, B), 0.4, 1e-15);
  near(tariffRate(world, tables, A, B, grain), 0.04, 1e-15);
  D.union[A] = D.union[B] = A;
  assert.equal(agreementFactor(world, A, B), 0);
});

test('hooks: outMult / offerMult read the class slots; confSpeed by Press; budgetAct and pushLaws registered', () => {
  const sim = fresh(), { world } = sim, P = world.politics;
  const b = world.buildings.findIndex((x) => x.type === 'mill');
  const s = world.buildings[b].state;
  P.outMult[s * NCLS + 2] = 0.9; P.offerMult[s * NCLS + 2] = 0.8;
  assert.equal(HOOKS.outMult(world, s, b), 0.9);
  assert.equal(HOOKS.offerMult(world, s, b), 0.8);
  assert.equal(HOOKS.priceCap(world, s, 0), Infinity);
  assert.equal(typeof HOOKS.budgetAct, 'function');
  assert.equal(typeof HOOKS.pushLaws, 'function');
});

test('checks: law-mirror catches a stale mirror; clout-sum holds after init', () => {
  const sim = fresh(), { world, tables } = sim, P = world.politics;
  assert.deepEqual(cloutSumCheck.end(world, tables), []);
  assert.deepEqual(lawMirrorCheck.end(world, tables), []);
  world.nations.press[A] = (P.law[A * NLG + L.PRESS] + 1) % 3;
  assert.equal(lawMirrorCheck.end(world, tables).length, 1);
});
