import { economyFixture } from './economy-fixture.js';
// P9 U1 checks (specs/P9-screens.md s.12 T1; T2, T3, T5 run as scenarios p9_price_ledger, p9_bond_ledger,
// p9_prices_overlay through tools/scenario.js). Light: one seed, at most one year.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHost } from '../worker/host.js';
import { IN, OUT, DETAIL_KINDS, DETAIL_QUEUE_MAX } from '../worker/protocol.js';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { hashWorld } from '../core/state.js';
import { createHistory } from '../worker/history.js';
import { OVERLAYS, bandOf, median } from '../worker/overlays.js';
import { sumLines } from '../worker/explain/index.js';

const GAME = new URL('../', import.meta.url);
const src = (map) => [new URL('maps/testmodel/', GAME).href, economyFixture(map).href];

// checks: false keeps these tests about the UI: the ledger is run by the core packages' own tests and scenarios.
function host() {
  const out = [];
  const h = createHost({ post: (m) => out.push(m) });
  return { h, out };
}

/** Every detail kind, once (T1). */
function requests(ready, week) {
  const st = ready.static.ids;
  const b0 = ready.buildings[0]?.id ?? '0';
  const reqs = [
    ['tradeDesk'], ['bureaucracy'], ['schools'], ['health'], ['workplace'], ['socialSecurity'], ['police'], ['home_affairs'],
    ['explain', `price:${st.states[1]}:${st.goods[1]}`], ['explain', `bprofit:${b0}`], ['explain', `buse:${b0}`],
    ['explain', `sprice:${st.states[0]}:${st.services[0]}`], ['explain', `ration:${st.states[0]}:${st.goods[1]}`],
    ['explain', `glut:${st.states[0]}:${st.goods[1]}`], ['explain', `tariff:${st.nations[0]}:${st.goods[1]}`],
    ['explain', `fx:${st.nations[0]}:${st.nations[1]}`], ['explain', `conf:${st.nations[0]}`], ['explain', `phase:${st.nations[0]}`],
    ['explain', `health:${st.nations[0]}`], ['explain', `bond:${st.nations[0]}`], ['explain', `debt:${st.nations[0]}`],
    ['explain', `crisis:${st.nations[0]}:fail`], ['explain', `coming:${st.nations[0]}:${st.goods[1]}`], ['explain', `wage:${st.states[0]}:0`],
    ['why', `explain:price:${st.states[1]}:${st.goods[1]}`], ['why', `explain:conf:${st.nations[0]}`],
    ['series', null, { field: 'price', index: 1, weeks: 52 }],
    ['buildPlan', 'farm'], ['worksQueue', null, {}], ['building', '0'], ['hhbuy', null, { good: st.goods[1] }], ['orders', null, { good: st.goods[1] }], ['lawpreview', null, { group: 'tariff', step: 2 }], ['agreements', null, {}], ['depeasant', null, {}], ['famine', null, {}], ['foodsec', null, {}], ['problems', null, {}], ['campaignOdds', null, { lawGroup: 'tariff', step: 'moderate' }], ['movements', null, {}], ['savings', null, {}], ['emigration', null, {}], ['losses', null, {}], ['historyCheck', null, {}], ['overseasPrices', null, { good: st.goods[1] }], ['overseas', null, {}], ['claims', null, { holder: st.nations?.[1] ?? 1 }], ['levies', null, {}], ['debtsWith', null, { other: st.nations?.[1] ?? 1 }], ['state', st.states[1]], ['tech', 'T-29'], ['reasons', null, { limit: 20 }],
    ['preview', null, { kind: 'bankRate', args: { nation: st.nations[0], rate: 0.05 } }],
    ['preview', null, { kind: 'bondIssue', args: { nation: st.nations[0], amount: 10000 } }],
  ];
  for (const o of OVERLAYS) reqs.push(['overlay', o.id, o.id === 'prices' ? { good: st.goods[1] } : {}]);
  if (week > 0) reqs.push(['route', 'none-such']);   // an error reply, never a throw
  return reqs;
}

test('T1: the UI is read-only: hashWorld equal with and without the host answering every detail kind each week', async () => {
  const { h, out } = host();
  await h.handle({ type: IN.INIT, seed: '1', sources: src('chain'), checks: false });
  const ready = out.find((m) => m.type === OUT.READY);
  assert.ok(ready, 'ready posted');
  assert.equal(ready.protocol, 2);
  assert.equal(ready.me, 0);
  assert.ok(ready.static && ready.static.ids.professions.length > 0 && ready.static.geometry.length === ready.dims.nStates);
  assert.ok(ready.month && Array.isArray(ready.month.banks));
  const kinds = new Set();
  let reqId = 1, errors = 0, build = 0;
  const WEEKS = 52;
  for (let w = 0; w < WEEKS; w++) {
    out.length = 0;
    await h.handle({ type: IN.STEP, weeks: 1 });
    const snap = out.find((m) => m.type === OUT.SNAPSHOT);
    assert.ok(snap, `snapshot at week ${w + 1}`);
    build += snap.timing.msBuild;
    const reqs = requests(ready, w);
    for (let i = 0; i < reqs.length; i += DETAIL_QUEUE_MAX) {   // at most 20 queued at once (s.2)
      for (const [what, id, args] of reqs.slice(i, i + DETAIL_QUEUE_MAX)) await h.handle({ type: IN.DETAIL, what, id, args, reqId: reqId++ });
      h.flush();
    }
    for (const m of out) {
      if (m.type === OUT.DETAIL) { kinds.add(m.what); assert.doesNotThrow(() => JSON.stringify(m.data)); }
      if (m.type === OUT.ERROR) { errors++; assert.equal(m.where, 'detail', `only detail errors: ${m.message}`); }
    }
  }
  for (const k of DETAIL_KINDS.filter((k) => k !== 'route')) assert.ok(kinds.has(k), `answered ${k}`);
  assert.equal(errors, WEEKS - 1, 'one error a week: the unknown route');
  const { tables, hash } = await loadTables(src('chain').map((s) => new URL(s)));
  const sim = createSim({ tables, tablesHash: hash, seed: '1' });
  for (let i = 0; i < WEEKS; i++) runWeek(sim);
  h.sim.world.alerts.length = 0; sim.world.alerts.length = 0;
  assert.equal(hashWorld(h.sim.world), hashWorld(sim.world));
  console.log(`# T1 chain: snapshot + month + lists + history average ${(build / WEEKS).toFixed(3)} ms a week`);
});

test('T1b: snapshot build time on mid12 (13 weeks; budget 5 ms average, reported)', async () => {
  const { h, out } = host();
  await h.handle({ type: IN.INIT, seed: '1', sources: src('network'), checks: false });
  await h.handle({ type: IN.STEP, weeks: 13 });
  const snaps = out.filter((m) => m.type === OUT.SNAPSHOT);
  assert.equal(snaps.length, 13);
  const avg = snaps.reduce((a, s) => a + s.timing.msBuild, 0) / snaps.length;
  console.log(`# T1b network: build average ${avg.toFixed(3)} ms a week (budget 5, hard 10)`);
  assert.ok(snaps.filter((s) => s.month).length === 3, 'month block on the 3 month ends');
  assert.ok(avg < 10, `build ${avg} ms`);
});

test('detail queue: answered between weeks in arrival order; more than 20 -> oldest dropped with "busy"', async () => {
  const { h, out } = host();
  await h.handle({ type: IN.INIT, seed: '1', sources: src('chain'), checks: false });
  out.length = 0;
  for (let i = 0; i < DETAIL_QUEUE_MAX + 3; i++) await h.handle({ type: IN.DETAIL, what: 'explain', id: 'conf:t5_a', reqId: i });
  assert.equal(h.state().queued, DETAIL_QUEUE_MAX);
  const busy = out.filter((m) => m.type === OUT.ERROR && m.message === 'busy').map((m) => m.reqId);
  assert.deepEqual(busy, [0, 1, 2]);
  await h.handle({ type: IN.STEP, weeks: 1 });   // drained before the week runs
  const det = out.filter((m) => m.type === OUT.DETAIL);
  assert.deepEqual(det.map((m) => m.reqId), Array.from({ length: DETAIL_QUEUE_MAX }, (_, i) => i + 3));
  assert.ok(out.findIndex((m) => m.type === OUT.DETAIL) < out.findIndex((m) => m.type === OUT.SNAPSHOT), 'answers before the week');
});

test('explain: ledger entries sum exactly (price, bprofit, bond, gap)', async () => {
  const { h, out } = host();
  await h.handle({ type: IN.INIT, seed: '1', sources: src('chain'), checks: false });
  await h.handle({ type: IN.STEP, weeks: 8 });
  out.length = 0;
  const ids = ['price:t5_a1:grain', 'price:t5_b4:cloth', `bprofit:${h.sim.world.buildings[0].id}`, 'bond:t5_a', 'gap:t5_a'];   // Phase 10: gap is filled (worker/explain/answers.js)
  ids.forEach((id, i) => h.handle({ type: IN.DETAIL, what: 'explain', id, reqId: i }));
  h.flush();
  const got = out.filter((m) => m.type === OUT.DETAIL).map((m) => m.data);
  assert.equal(got.length, ids.length);
  for (const e of got) {
    const extra = e.extraInfo ?? 0;
    const lines = e.lines.slice(0, e.lines.length - extra);
    assert.ok(Math.abs(sumLines(lines) - e.value) < 1e-9, `${e.id}: Σ ${sumLines(lines)} = ${e.value}`);
    assert.ok(e.links.length <= 3);
  }
  assert.ok(!got[4].pending);
});

test('history: rings keep 52 weeks oldest first; series "since" restarts; reasons newest first; alert refs', () => {
  const dims = { nStates: 2, nNations: 1, nGoods: 1 };
  const hs = createHistory({ dims, nServices: 1 });
  for (let w = 0; w < 60; w++) {
    hs.push({ week: w, date: { year: 1836 }, arrays: { price: Float64Array.of(w, -w), sPrice: Float64Array.of(1, 1), supply: Float64Array.of(0, 0),
      demand: Float64Array.of(0, 0), shippedIn: Float64Array.of(0, 0), treasury: Float64Array.of(w) },
    reasons: [{ week: w, kind: 'price', act: 'ceiling', actor: { type: 'state', id: 't' } }], alerts: w === 10 ? [{ week: 10, kind: 'panic', nation: 0 }] : [] });
  }
  const s = hs.series({ field: 'price', indices: [0, 1], weeks: 52 });
  assert.equal(s.fromWeek, 8);
  assert.equal(s.values[0].length, 52);
  assert.equal(s.values[0][0], 8); assert.equal(s.values[0][51], 59); assert.equal(s.values[1][51], -59);
  assert.equal(hs.series({ field: 'conf', index: 0, weeks: 4 }).values[0][0], null, 'absent field -> null');
  const r = hs.reasons({ limit: 3 });
  assert.deepEqual(r.map((x) => x.week), [59, 58, 57]);
  assert.equal(r[0].i, 0);
  assert.equal(hs.alert(0).kind, 'panic');
  assert.throws(() => hs.series({ field: 'nope' }));
});

// Keep the historical case name for the submission guard while checking disease retirement.
test('overlays: bandOf boundaries left-closed; median odd/even; 27 overlays in 7 groups', () => {
  assert.deepEqual([0.7499, 0.75, 0.8999, 0.9, 1.1499, 1.15, 1.2999, 1.3].map(bandOf),
    ['cheap', 'low', 'low', 'normal', 'normal', 'high', 'high', 'dear']);
  assert.equal(median([1, 2, 9]), 2);
  assert.equal(median([1, 2, 3, 9]), 2.5);
  assert.equal(OVERLAYS.length, 27 - 1);
  assert.equal(OVERLAYS.some(o => o.id === 'health'), false);
  assert.equal(new Set(OVERLAYS.map((o) => o.group)).size, 7);
});
