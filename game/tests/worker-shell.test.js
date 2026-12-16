// Worker shell: host protocol, main-thread fallback client, dev server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHost } from '../worker/host.js';
import { startSim } from '../worker/client.js';
import { IN, OUT } from '../worker/protocol.js';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { hashWorld } from '../core/state.js';

const FIX = new URL('./fixtures/', import.meta.url);
const SOURCES = [new URL('tables/', FIX).href, new URL('map/', FIX).href];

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
