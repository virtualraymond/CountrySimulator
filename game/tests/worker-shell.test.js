import { economyFixture } from './economy-fixture.js';
// Worker shell: host protocol, main-thread fallback client, dev server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHistory, ROUTE_LAST } from '../worker/history.js';
import { createHost } from '../worker/host.js';
import { startSim } from '../worker/client.js';
import { IN, OUT, packRoutes, receiveRoutes } from '../worker/protocol.js';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { hashWorld } from '../core/state.js';

const FIX = new URL('./fixtures/', import.meta.url);
const SOURCES = [new URL('tables/', FIX).href, new URL('map/', FIX).href];

test('compact weekly routes survive transfer with exact prices, paths and blocked codes', () => {
  const row = { key: 'x', nation: 0, good: 3, src: -1, dst: 1, flow: 1 / 3, target: 4,
    order: 2, bought: 1, margin: -0.125, landed: 9 };
  const packed = packRoutes([{ ...row, modes: [0, 8], blocked: 'closed', sea: {}, tariff: .2, border: 3 },
    { ...row, key: 'y', avg: .1, freightUnit: 2 }], ['road']);
  const trade = structuredClone({ routes: packed }, { transfer: [packed.values.buffer, packed.modes.buffer] });
  receiveRoutes(trade);
  assert.deepEqual(trade.routes, [
    { ...row, modes: ['road', '?'], blocked: 'closed', sea: 1, tariffUnit: .2 * 3, shipped: 0, freight: 0 },
    { ...row, key: 'y', modes: [], blocked: null, sea: 0, tariffUnit: 0, shipped: .1, freight: 2 },
  ]);
  assert.equal(packRoutes([{ ...row, bought: undefined }], []), null);
});

test('trade history evicts in last-use order across repeated keys and weeks', () => {
  const h = createHistory({ dims: { nStates: 2, nGoods: 1, nNations: 1 } });
  const rec = id => ({ kind: 'trade', target: { id }, where: { from: 0, to: 1 } });
  const lookup = id => h.reasons({ ...rec(id), kinds: ['trade'] });
  h.push({ week: 1, arrays: {}, reasons: Array.from({ length: ROUTE_LAST }, (_, i) => rec(i)) });
  h.push({ week: 2, arrays: {}, reasons: [rec(0), rec(ROUTE_LAST), rec(2), rec(ROUTE_LAST + 1)] });
  assert.equal(lookup(0)[0].i, 0);
  assert.deepEqual(lookup(1), []);
  assert.equal(lookup(2)[0].i, 2);
  assert.deepEqual(lookup(3), []);
  assert.equal(lookup(4)[0].i, 4);
});

test('pausing an offer search cancels it before a replacement week can settle', async () => {
  const out = [];
  let scheduled, pending = 0, stopped = 0;
  const host = createHost({
    post: m => out.push(m), schedule: fn => (scheduled = fn), cancel() {},
    offerThreads: 2, offerWorker: () => ({
      postMessage() { pending++; }, terminate() { stopped++; },
    }),
  });
  const sources = [new URL('../maps/testmodel/', import.meta.url).href, economyFixture('chain').href];
  await host.handle({ type: IN.INIT, seed: '1', network: true, sources });
  await host.handle({ type: IN.STEP, weeks: 4 });
  await host.handle({ type: IN.RUN, speed: 5 });
  const search = scheduled();
  await host.handle({ type: IN.RUN, speed: 0 });
  await search;
  assert.ok(pending > 0);
  assert.equal(stopped, pending);
  assert.equal(host.sim.world.week, 4);
  await host.handle({ type: IN.STEP, weeks: 1 });
  assert.equal(host.sim.world.week, 5);
  assert.equal(out.filter(m => m.type === OUT.ERROR).length, 0);
});

test('browser clock: six light days, one settlement, matching weekly history and monthly results', async () => {
  const { host, out } = makeHost(), weekly = makeHost();
  const init = { type: IN.INIT, seed: '7', sources: SOURCES };
  await host.handle(init);
  await weekly.host.handle(init);
  for (let week = 0; week < 13; week++) {
    for (let day = 1; day < 7; day++) {
      await host.handle({ type: IN.DAY });
      const { sizes, ...clock } = out.at(-1);
      assert.deepEqual(clock, { type: OUT.DAY, week, dayOfWeek: day });
      assert.equal(sizes.schools, host.sim.world.schools?.size[0]);
    }
    await host.handle({ type: IN.DAY });
    await weekly.host.handle({ type: IN.STEP, weeks: 1 });
    assert.equal(out.at(-1).type, OUT.SNAPSHOT);
    assert.equal(out.at(-1).week, week + 1);
    assert.equal(hashWorld(host.sim.world), hashWorld(weekly.host.sim.world));
  }
  assert.deepEqual(out.filter(m => m.type === OUT.SNAPSHOT && m.month).map(m => m.week), [4,8,13]);
});

test('midweek saves resume the clock, keep pending orders and reject invalid days', async () => {
  const { host, out } = makeHost();
  await host.handle({ type: IN.INIT, seed: '7', sources: SOURCES });
  for (let i = 0; i < 3; i++) await host.handle({ type: IN.DAY });
  const order = { kind: 'noSuchCommand', nation: 'nation_a', args: {} };
  await host.handle({ type: IN.COMMAND, cmd: order });
  await host.handle({ type: IN.SAVE });
  const envelope = out.at(-1).envelope;
  assert.equal(envelope.date.dayOfWeek, 3);
  assert.equal(envelope.state.dayOfWeek, 3);
  await host.handle({ type: IN.DAY });
  await host.handle({ type: IN.LOAD, envelope });
  assert.equal(out.at(-1).full.date.dayOfWeek, 3);
  await host.handle({ type: IN.COMMAND, cmd: order });
  assert.deepEqual(host.sim.inbox.map(cmd => cmd.seq), [0, 1]);
  for (let i = 0; i < 4; i++) await host.handle({ type: IN.DAY });
  assert.equal(host.sim.world.week, 1);
  assert.equal(host.sim.world.dayOfWeek, undefined);
  envelope.state.dayOfWeek = 7;
  await host.handle({ type: IN.LOAD, envelope });
  assert.equal(out.at(-1).type, OUT.ERROR);
});

test('save each partial month-end day and resume with late orders exactly once', async () => {
  const { host, out } = makeHost();
  const init = { type: IN.INIT, seed: '7', sources: SOURCES };
  await host.handle(init);
  await host.handle({ type: IN.STEP, weeks: 3 });
  await host.handle({ type: IN.COMMAND, cmd: { kind: 'opening' } });
  const saves = [];
  for (let day = 1; day <= 6; day++) {
    await host.handle({ type: IN.DAY });
    if (day === 1) await host.handle({ type: IN.COMMAND, cmd: { kind: 'late' } });
    await host.handle({ type: IN.SAVE });
    const env = out.at(-1).envelope;
    assert.equal(env.date.dayOfWeek, day);
    assert.equal(env.openingCount, 1);
    saves.push(JSON.parse(JSON.stringify(env)));
  }
  await host.handle({ type: IN.DAY });
  const expected = hashWorld(host.sim.world), rng = host.sim.rng.getState();
  assert.equal(host.sim.inbox.at(-1).kind, 'late');
  for (const envelope of saves) {
    const resumed = makeHost();
    await resumed.host.handle({ ...init, envelope });
    await resumed.host.handle({ type: IN.STEP, weeks: 1 });
    assert.equal(resumed.out.at(-1).type, OUT.SNAPSHOT);
    assert.equal(hashWorld(resumed.host.sim.world), expected);
    assert.deepEqual(resumed.host.sim.rng.getState(), rng);
    assert.deepEqual(resumed.host.sim.inbox, host.sim.inbox);
  }
  saves[0].openingCount = 999;
  await host.handle({ type: IN.LOAD, envelope: saves[0] });
  assert.equal(out.at(-1).type, OUT.ERROR);
});

test('an unavailable save worker retries the same checkpoint locally and leaves autosave on', async () => {
  const writes = [];
  let attempts = 0;
  const host = createHost({ post() {}, saveWorker() { attempts++; throw new Error('unavailable'); },
    writeAuto: env => writes.push(env.week) });
  await host.handle({ type: IN.INIT, sources: SOURCES });
  for (let i = 0; i < 2; i++) {
    await host.handle({ type: IN.STEP, weeks: 13 });
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.equal(attempts, 1);
  assert.deepEqual(writes, [13, 26]);
});

test('background autosave preserves capture order, fallback and midweek replay', async () => {
  const { encodeSnapshot, makeEnvelope } = await import('../saves/envelope.js');
  const out = [], writes = [];
  let pending;
  const worker = { postMessage(data) { pending = structuredClone(data); }, terminate() {} };
  const host = createHost({ post: msg => out.push(msg), saveWorker: () => worker,
    writeAuto: (env, map) => writes.push({ env, map }) });
  const init = { type: IN.INIT, sources: SOURCES, seed: '7' };
  await host.handle(init);
  const step = weeks => host.handle({ type: IN.STEP, weeks });
  await step(13);
  const { snapshot, map } = pending;
  const expected = makeEnvelope(host.sim, { gameVersion: snapshot.gameVersion, nation: snapshot.nation });
  await step(1);
  assert.deepEqual(encodeSnapshot(snapshot), expected);
  assert.equal(map, 'map');
  // Pause while the write is still running.
  await host.handle({ type: IN.DAY });
  await host.handle({ type: IN.COMMAND, cmd: { kind: 'late' } });
  await host.handle({ type: IN.SAVE });
  const envelope = out.at(-1).envelope;
  const resumed = makeHost();
  await resumed.host.handle({ ...init, envelope });
  await resumed.host.handle({ type: IN.STEP, weeks: 1 });
  await step(1);
  assert.equal(hashWorld(resumed.host.sim.world), hashWorld(host.sim.world));
  assert.deepEqual(resumed.host.sim.inbox, host.sim.inbox);
  assert.equal(host.sim.inbox.at(-1).kind, 'late');
  await step(11);
  await step(13);
  assert.equal(pending.snapshot.week, 13);
  assert.equal(writes.length, 0);
  await host.handle(init);
  worker.onmessage({ data: { ok: true } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(pending.snapshot.week, 26);
  worker.onerror({ message: 'unavailable' });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(writes.map(w => w.env.week), [26, 39]);
  assert.equal(writes[0].map, map);
  assert.deepEqual(writes[0].env, encodeSnapshot(pending.snapshot));
  await host.handle({ type: IN.DAY });
  await host.handle({ type: IN.SAVE });
  assert.equal(out.at(-1).envelope.week, 0);
});

test('daily speed III yields seven times per week, pauses and resumes midweek', async () => {
  let next, delay, time = 0;
  const host = createHost({ post() {}, now: () => time, schedule(fn, ms) { next = fn; delay = ms; return 1; },
    cancel() { next = null; } });
  await host.handle({ type: IN.INIT, seed: '7', sources: SOURCES });
  await host.handle({ type: IN.RUN, speed: 5, daily: true });
  await next();
  assert.ok(Math.abs(delay - 200 / 7) < 1e-6);
  await host.handle({ type: IN.RUN, speed: 0 });
  assert.equal(next, null);
  assert.equal(host.sim.world.dayOfWeek, 1);
  await host.handle({ type: IN.RUN, speed: 'max', daily: true });
  for (let i = 0; i < 6; i++) { await next(); assert.equal(delay, 0); }
  assert.equal(host.sim.world.week, 1);
  await host.handle({ type: IN.RUN, speed: 0 });
});

test('daily playback reports actual settlement stages and only publishes complete weeks', async () => {
  let next;
  const out = [];
  const host = createHost({ post: m => out.push(m), schedule(fn) { next = fn; return 1; }, cancel() {} });
  await host.handle({ type: IN.INIT, seed: '7', sources: SOURCES });
  await host.handle({ type: IN.RUN, speed: 'max', daily: true });
  for (let week = 0; week < 4; week++) {
    out.length = 0;
    for (let d = 0; d < 7; d++) await next();
    const stages = out.filter(m => m.type === OUT.SETTLING);
    assert.equal(stages.every(m => m.week === week && m.monthEnd === (week === 3)), true);
    assert.deepEqual(stages.map(m => m.stage), ['production','labour','freight','clearing','households',
      'finance','investment', ...(week === 3 ? ['population','politics'] : []), 'ai']);
    assert.equal(out.at(-1).type, OUT.SNAPSHOT);
    assert.equal(out.filter(m => m.type === OUT.SNAPSHOT).length, 1);
  }
  await host.handle({ type: IN.RUN, speed: 0 });
});

function makeHost() {
  const out = [];
  const host = createHost({ post: (m) => out.push(m) });
  return { host, out };
}

test('host: init posts ready with dims, ids and a full snapshot', async () => {
  const { host, out } = makeHost();
  await host.handle({ type: IN.INIT, seed: '7', sources: SOURCES });
  assert.equal(out.length, 1);
  const r = out[0];
  assert.equal(r.type, OUT.READY);
  assert.deepEqual(r.dims, { nStates: 3, nNations: 2, nGoods: 3 });
  assert.equal(r.week, 0);
  assert.match(r.tablesHash, /^[0-9a-f]{16}$/);
  assert.ok(r.full.arrays.price instanceof Float64Array);
  assert.deepEqual(r.ids.goods, ['grain', 'coal', 'iron']);
});

test('host: step N posts N snapshots with week timing and month timing at month ends', async () => {
  const { host, out } = makeHost();
  await host.handle({ type: IN.INIT, seed: '7', sources: SOURCES });
  await host.handle({ type: IN.STEP, weeks: 13 });
  const snaps = out.filter((m) => m.type === OUT.SNAPSHOT);
  assert.equal(snaps.length, 13);
  assert.deepEqual(snaps.map((s) => s.week), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
  for (const s of snaps) assert.ok(s.timing.msWeek >= 0);
  // 4-4-5 months: month ends after weeks 3, 7, 12 (0-based) -> snapshots for weeks 4, 8, 13
  assert.deepEqual(snaps.filter((s) => 'msMonth' in s.timing).map((s) => s.week), [4, 8, 13]);
  assert.equal(host.state().running, false);
});

test('host: same world as running the core directly (worker adds nothing)', async () => {
  const { host } = makeHost();
  await host.handle({ type: IN.INIT, seed: '7', sources: SOURCES });
  await host.handle({ type: IN.STEP, weeks: 20 });
  const { tables, hash } = await loadTables(SOURCES.map((s) => new URL(s)));
  const sim = createSim({ tables, tablesHash: hash, seed: '7' });
  for (let i = 0; i < 20; i++) runWeek(sim);
  host.sim.world.alerts.length = 0; sim.world.alerts.length = 0;
  assert.equal(hashWorld(host.sim.world), hashWorld(sim.world));
});

test('host: week and snapshot time count toward the selected speed, with no catch-up bursts', async () => {
  let clock = 0, work = 250, next, delay;
  const host = createHost({
    now: () => clock,
    post: m => { if (m.type === OUT.SNAPSHOT) clock += work; },
    schedule: (fn, ms) => { next = fn; delay = ms; return 1; },
    cancel: () => { next = null; },
  });
  await host.handle({ type: IN.INIT, sources: SOURCES });
  await host.handle({ type: IN.RUN, speed: 2 });
  next();
  assert.equal(delay, 250);
  work = 800;
  next();
  assert.equal(delay, 0);
  work = 25;
  next();
  assert.equal(delay, 475);
  await host.handle({ type: IN.RUN, speed: 0 });
  assert.equal(next, null);
});

test('host: run then pause; commands get seq; unknown messages give errors; save answers with an envelope', async () => {
  const { host, out } = makeHost();
  await host.handle({ type: IN.INIT, sources: SOURCES });
  await host.handle({ type: IN.COMMAND, cmd: { kind: 'noSuchCommand', nation: 'nation_a', args: {} } });
  assert.equal(host.sim.inbox[0].seq, 0);
  await host.handle({ type: IN.RUN, speed: 'max' });
  assert.equal(host.state().running, true);
  await new Promise((r) => setTimeout(r, 60));
  await host.handle({ type: IN.RUN, speed: 0 });
  const n = out.filter((m) => m.type === OUT.SNAPSHOT).length;
  assert.ok(n > 1, `ran ${n} weeks`);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(out.filter((m) => m.type === OUT.SNAPSHOT).length, n, 'no weeks after pause');
  // the unknown command became an alert in the first snapshot
  const first = out.find((m) => m.type === OUT.SNAPSHOT);
  assert.equal(first.alerts[0].kind, 'command-unknown');
  await host.handle({ type: 'bogus' });
  await host.handle({ type: IN.SAVE, reqId: 1 });
  const errs = out.filter((m) => m.type === OUT.ERROR);
  assert.equal(errs.length, 1);
  // P9 U13: SAVE -> SAVED { reqId, envelope }; LOAD { envelope } -> READY at the saved week, same world
  const saved = out.find((m) => m.type === OUT.SAVED);
  assert.equal(saved.reqId, 1);
  assert.equal(saved.envelope.format, 'lon-save');
  assert.equal(saved.envelope.week, host.sim.world.week);
  const h0 = hashWorld(host.sim.world);
  await host.handle({ type: IN.LOAD, envelope: saved.envelope });
  const ready = out.filter((m) => m.type === OUT.READY).at(-1);
  assert.equal(ready.week, saved.envelope.week);
  host.sim.world.alerts.length = 0;
  assert.equal(hashWorld(host.sim.world), h0);
});

test('host: bad table source gives an error message, not a throw', async () => {
  const { host, out } = makeHost();
  await host.handle({ type: IN.INIT, sources: [new URL('nope/', FIX).href] });
  assert.equal(out[0].type, OUT.ERROR);
  assert.equal(out[0].where, 'init');
});

test('client: falls back to the main thread when Worker is missing, same API', async () => {
  assert.equal(typeof Worker, 'undefined');
  const sim = await startSim({ seed: '7', sources: SOURCES });
  assert.equal(sim.mode, 'main');
  assert.match(sim.fallbackWhy, /not available/);
  const got = [];
  const done = new Promise((res) => sim.on('snapshot', (s) => { got.push(s.week); if (got.length === 5) res(); }));
  sim.step(5);
  await done;
  assert.deepEqual(got, [1, 2, 3, 4, 5]);
  sim.terminate();
  await assert.rejects(startSim({ sources: SOURCES, mode: 'worker' }), /not available/);
});

test('client: init error rejects startSim', async () => {
  await assert.rejects(startSim({ sources: [new URL('nope/', FIX).href], mode: 'main' }));
});

test('tools/serve.js serves the page, modules as JavaScript, and refuses paths outside the folder', async () => {
  const port = 18790 + Math.floor(Math.random() * 1000);
  const proc = spawn(process.execPath, [fileURLToPath(new URL('../tools/serve.js', import.meta.url)), String(port)], { stdio: 'pipe' });
  try {
    await new Promise((res, rej) => {
      proc.stdout.on('data', (d) => /dev server/.test(String(d)) && res());
      proc.on('exit', (c) => rej(new Error(`server exited ${c}`)));
    });
    const base = `http://127.0.0.1:${port}/`;
    const page = await fetch(base);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type'), /text\/html/);
    const js = await fetch(base + 'worker/worker.js');
    assert.match(js.headers.get('content-type'), /text\/javascript/);
    const json = await fetch(base + 'tests/fixtures/map/manifest.json');
    assert.match(json.headers.get('content-type'), /application\/json/);
    assert.equal((await fetch(base + 'nope.js')).status, 404);
    assert.notEqual((await fetch(base + '..%2F..%2Findex.html')).status, 200);
  } finally {
    proc.kill();
  }
});
