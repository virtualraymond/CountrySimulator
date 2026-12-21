import { economyFixture } from './economy-fixture.js';
// Reviewer tests (REVIEW-P0.md): the holes found in the Phase 0 review stay closed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek, STAGES } from '../core/tick.js';
import { createLedger, LedgerError } from '../core/ledger.js';
import { hashWorld } from '../core/state.js';
import { hashValue } from '../core/hash.js';
import { createHost } from '../worker/host.js';
import { makeEnvelope, serialiseSave, openEnvelope } from '../saves/envelope.js';

const MAPS = new URL('../maps/', import.meta.url);
const sources = [new URL('testmodel/', MAPS), economyFixture('network')];
const load = () => loadTables(sources);
const withStage = (id, run) => STAGES.map((s) => (s.id === id ? { ...s, run } : s));

test('hash: NaN, Infinity, -Infinity and null all hash differently; finite data unchanged', () => {
  const h = [NaN, Infinity, -Infinity].map((x) => hashValue(new Float64Array([x])));
  assert.equal(new Set([...h, hashValue([null])]).size, 4);
  assert.notEqual(hashValue({ a: NaN }), hashValue({ a: null }));
  assert.equal(hashValue(new Float64Array([1.5, 2])), hashValue([1.5, 2]));
});

test('ledger: a NaN price or treasury breaks the week it appears, naming the holder', async () => {
  const { tables, hash } = await load();
  for (const [stage, set, holder] of [
    ['clearing', (w) => { w.markets.price[5] = NaN; }, /^markets\.price state:\S+ good:\S+$/],
    ['finance', (w) => { w.nations.treasury[1] = Infinity; }, /^nations\.treasury nation:\S+$/],
  ]) {
    const sim = createSim({ tables, tablesHash: hash, seed: 1 });
    const stages = withStage(stage, (ctx) => { if (ctx.world.week === 3) set(ctx.world); });
    const ledger = createLedger();
    for (let i = 0; i < 3; i++) runWeek(sim, { stages, ledger });
    assert.throws(() => runWeek(sim, { stages, ledger }), (e) => {
      assert.ok(e instanceof LedgerError);
      assert.equal(e.breaks[0].check, 'finite');
      assert.equal(e.breaks[0].week, 3);
      assert.match(e.breaks[0].holder, holder);
      return true;
    });
  }
});

test('host and direct runs hash the same even when alerts were drained into snapshots', async () => {
  const { tables, hash } = await load();
  const host = createHost({ post: () => {}, schedule: () => 0, cancel: () => {} });
  await host.handle({ type: 'init', seed: 's', sources: sources.map(String) });
  await host.handle({ type: 'command', cmd: { kind: 'no_such_command', nation: null, args: {} } });
  await host.handle({ type: 'step', weeks: 10 });
  const sim = createSim({ tables, tablesHash: hash, seed: 's' });
  sim.inbox.push({ kind: 'no_such_command', nation: null, args: {}, seq: 0 });
  for (let i = 0; i < 10; i++) runWeek(sim, { ledger: createLedger() });
  assert.equal(host.sim.world.alerts.length, 0);
  assert.equal(sim.world.alerts.filter((a) => a.kind === 'command-unknown').length, 1); // Phase 3 adds bank alerts
  assert.equal(hashWorld(host.sim.world), hashWorld(sim.world));
});

test('saves: a short, missing or unreadable array is refused as damaged, never half-loaded', async () => {
  const { tables, hash } = await load();
  const sim = createSim({ tables, tablesHash: hash, seed: 1 });
  const text = serialiseSave(makeEnvelope(sim));
  const cases = [
    (e) => { e.state.markets.price.b64 = Buffer.from(new Float64Array(8).buffer).toString('base64'); },
    (e) => { delete e.state.stocks; },
    (e) => { e.state.markets.price = { $ta: 'Int32Array', b64: e.state.markets.price.b64 }; },
    (e) => { e.state.markets.price.b64 = '!!!not base64'; },
  ];
  for (const damage of cases) {
    const env = JSON.parse(text);
    damage(env);
    assert.throws(() => openEnvelope(env, { tables, tablesHash: hash }), (e) => e.name === 'SaveError' && e.code === 'damaged');
  }
  assert.ok(openEnvelope(JSON.parse(text), { tables, tablesHash: hash }).sim);
});

test('core uses no engine-dependent maths (Math.log/exp/pow/sin/cos/... differ between Node and Chrome)', async () => {
  const { readdir, readFile } = await import('node:fs/promises');
  const banned = /Math\.(log|exp|pow|sin|cos|tan|atan2?|asin|acos|sinh|cosh|tanh|asinh|acosh|atanh|cbrt|hypot|expm1|log1p|log2|log10|random)\b/;
  const dirs = ['../core/', '../harness/lib/'];
  const bad = [];
  const walk = async (url) => {
    for (const e of await readdir(url, { withFileTypes: true })) {
      if (e.isDirectory()) await walk(new URL(`${e.name}/`, url));
      else if (e.name.endsWith('.js') && e.name !== 'dmath.js' && e.name !== 'metrics.js') {
        const lines = (await readFile(new URL(e.name, url), 'utf8')).split('\n');
        lines.forEach((l, i) => { if (banned.test(l.replace(/\/\/.*$/, ''))) bad.push(`${e.name}:${i + 1}: ${l.trim()}`); });
      }
    }
  };
  for (const d of dirs) await walk(new URL(d, import.meta.url));
  assert.deepEqual(bad, [], 'use core/dmath.js instead');
});

test('dmath: log, exp, cos, sin, pow close to Math (few ulps), special values right', async () => {
  const D = await import('../core/dmath.js');
  const { createRng } = await import('../core/rng.js');
  const r = createRng('dmath').stream('t');
  for (let i = 0; i < 20000; i++) {
    const x = r.range(-50, 50), p = D.exp(r.range(-300, 300));
    assert.ok(Math.abs(D.log(p) - Math.log(p)) <= 1e-15 * Math.max(1, Math.abs(Math.log(p))));
    assert.ok(Math.abs(D.exp(x) - Math.exp(x)) <= 2e-15 * Math.exp(x));
    assert.ok(Math.abs(D.cos(x) - Math.cos(x)) <= 1e-14);
    assert.ok(Math.abs(D.sin(x) - Math.sin(x)) <= 1e-14);
    assert.ok(Math.abs(D.pow(p, 0.37) - Math.pow(p, 0.37)) <= 1e-14 * Math.pow(p, 0.37));
  }
  assert.equal(D.log(1), 0); assert.equal(D.exp(0), 1); assert.equal(D.cos(0), 1);
  assert.equal(D.log(0), -Infinity); assert.ok(Number.isNaN(D.log(-1)));
  assert.equal(D.exp(1000), Infinity); assert.equal(D.exp(-1000), 0); assert.equal(D.pow(-2, 3), -8);
});
