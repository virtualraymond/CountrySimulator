// Saves: envelope, codec, validation, migrations, storage, export/import and the Phase 0 round-trip check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadTables } from '../data/load.js';
import { hashWorld, at } from '../core/state.js';
import { STAGES, createSim, runWeek } from '../core/tick.js';
import { createLedger } from '../core/ledger.js';
import { encodeValue, decodeValue } from '../saves/codec.js';
import { makeEnvelope, serialiseSave, parseSave, openEnvelope, SaveError, SAVE_VERSION } from '../saves/envelope.js';
import { migrate, MIGRATIONS } from '../saves/migrations.js';
import { saveToSlot, loadFromSlot, autosave, exportSave, importSave, manualSlot, packSave } from '../saves/storage.js';
import { createFileStorage, exportToFile, importFromFile } from '../saves/file-storage.js';

const FIX = new URL('./fixtures/', import.meta.url);
const { tables, hash } = await loadTables([new URL('tables/', FIX), new URL('map/', FIX)]);

// Skeleton tick with stages that draw from several seeded streams, book goods properly,
// run monthly, and apply a queued command, so a broken rng or world restore changes the hash.
const HANDLERS = {
  stockpile: (ctx, cmd) => { ctx.world.nations.treasury[0] -= cmd.args.cost; },
};
const stages = STAGES.map((s) => {
  if (s.id === 'production') return { ...s, run(ctx) {
    const r = ctx.rng.stream('harvest');
    const { nStates, nGoods } = ctx.world.dims;
    for (let st = 0; st < nStates; st++) for (let g = 0; g < nGoods; g++) {
      const q = r.range(1, 10), i = at(ctx.world, st, g);
      ctx.world.flows.made[i] += q;
      ctx.world.stocks.qty[i] += q;
    }
  } };
  if (s.id === 'clearing') return { ...s, run(ctx) {
    const r = ctx.rng.stream('traders');
    const p = ctx.world.markets.price;
    for (let i = 0; i < p.length; i++) p[i] *= 1 + 0.01 * r.normal();
  } };
  if (s.id === 'population') return { ...s, run(ctx) {
    ctx.world.nations.treasury[1] += ctx.rng.stream('population').int(100);
  } };
  return s;
});

function newSim(seed = 'round-trip') { return createSim({ tables, tablesHash: hash, seed }); }
test('older saves discard disease data without shifting migration or midweek orders', () => {
  const sim = newSim(), w = sim.world, p = w.pop;
  w.dayOfWeek = w.institutionDays = 1;
  const keys = ['pressure', 'trafficAcc', 'portAcc', 'cholera', 'immune', 'cholSrc', 'cholDead', 'pressHigh', 'regionChol'];
  for (const key of keys) p[key] = Float64Array.of(1);
  p.switch.epidemics = 1;
  p.pin = { traffic: {}, pressure: {}, housed: { '*': 100 } };
  w.nations.quarantine = Uint8Array.of(1);
  w.alerts.push({ kind: 'cholera' }, { kind: 'famine' }, { kind: 'disease-pressure' });
  sim.inbox.push({ kind: 'quarantine' }, { kind: 'stockpile', seq: 1 }, { kind: 'stockpile', seq: 2 }, { kind: 'quarantine' });
  sim.openingCount = 2;
  const reports = world => [world.pop.month, world.pop.year, world.pop.lastYear, world.flows.pop];
  for (const a of reports(w)) a.set([10, 11, 12, 13, 14, 15, 16, 17]);
  const roundTrip = s => openEnvelope(serialiseSave(makeEnvelope(s)), { tables }).sim;
  const loaded = roundTrip(roundTrip(sim)), pop = loaded.world.pop;
  for (const key of keys) assert.equal(Object.hasOwn(pop, key), false);
  assert.equal(pop.switch.epidemics, undefined);
  assert.deepEqual(pop.pin.housed['*'], 100);
  assert.equal(pop.pin.traffic, undefined);
  assert.equal(pop.pin.pressure, undefined);
  assert.equal(loaded.world.nations.quarantine, undefined);
  assert.deepEqual(loaded.world.alerts.map(a => a.kind), ['famine']);
  assert.deepEqual(loaded.inbox.map(cmd => cmd.seq), [1, 2]);
  assert.equal(loaded.openingCount, 1);
  for (const a of reports(loaded.world)) assert.deepEqual([...a.slice(0, 8)], [10, 11, 0, 13, 14, 15, 16, 17]);
});

test('older saves retain unresolved defaults and clear recovered ones on load', () => {
  const sim = newSim(), nat = sim.world.nations;
  nat.lastDefault = new Int32Array(sim.world.dims.nNations);
  nat.debt.fill(100);
  nat.revenueYear.fill(100);
  nat.serviceYear.set([50, 20]);
  delete nat.serviceBreach;
  const { sim: loaded, notes } = openEnvelope(makeEnvelope(sim), { tables });
  assert.deepEqual([...loaded.world.nations.serviceBreach.slice(0, 2)], [1, 0]);
  assert.equal(loaded.world.nations.lastDefault, undefined);
  assert.ok(!notes.some(note => note.paths?.includes('nations.serviceBreach')));
});

function run(sim, weeks, ledger = createLedger()) {
  for (let w = 0; w < weeks; w++) {
    if (sim.world.week % 7 === 3) sim.inbox.push({ kind: 'stockpile', nation: 'nation_a', args: { cost: 5 }, seq: sim.world.week });
    runWeek(sim, { stages, handlers: HANDLERS, ledger });
  }
  return sim;
}

let dir;
test.before(async () => { dir = await mkdtemp(join(tmpdir(), 'lon-saves-')); });
test.after(async () => { await rm(dir, { recursive: true, force: true }); });

test('sparse saves preserve block edges, partial words and unaligned views', () => {
  for (const offset of [0, 1]) {
    const bytes = new Uint8Array(4 * 1024 * 1024 + 3 + offset).subarray(offset);
    bytes[4095] = 1;
    bytes[4096] = 2;
    bytes[bytes.length - 1] = 3;
    const encoded = encodeValue(bytes);
    assert.deepEqual(encoded.blocks.map(([start]) => start), [0, 4096, 4 * 1024 * 1024]);
    assert.deepEqual(decodeValue(encoded), bytes);
  }
});

test('codec: typed arrays come back bit for bit', () => {
  const v = { a: Float64Array.from([0.1, -0, NaN, Infinity, 1e-310, Math.PI]), b: Int32Array.from([-1, 2 ** 31 - 1]), c: [1, 'x', null] };
  const back = decodeValue(JSON.parse(JSON.stringify(encodeValue(v))));
  assert.ok(back.a instanceof Float64Array && back.b instanceof Int32Array);
  assert.ok(Object.is(back.a[1], -0) && Number.isNaN(back.a[2]));
  assert.deepEqual(new Uint8Array(back.a.buffer), new Uint8Array(v.a.buffer));
  assert.deepEqual(back.c, v.c);
  assert.throws(() => encodeValue({ m: new Map() }), /m is a Map/);
  assert.throws(() => encodeValue({ x: NaN }), /x is NaN/);
});

test('round trip: save, load, run 52 weeks == run 52 weeks without saving', async () => {
  // Reference: never saved.
  const straight = run(newSim(), 26 + 52);

  // Save at week 26, through JSON text, gzip and a file slot; then load and run 52 more.
  const a = run(newSim(), 26);
  const store = createFileStorage(join(dir, 'slots'));
  const env = makeEnvelope(a, { gameVersion: 'test', nation: 'nation_a' });
  assert.equal(env.saveVersion, SAVE_VERSION);
  assert.equal(env.tablesHash, hash);
  assert.ok(env.rng.streams.harvest && env.rng.streams.traders && env.rng.streams.population);
  const meta = await saveToSlot(store, manualSlot(1), env, { savedAt: 1 });
  assert.equal(meta.week, 26);
  const { sim: b, notes } = openEnvelope(await loadFromSlot(store, manualSlot(1)), { tables, tablesHash: hash });
  assert.deepEqual(notes, []);
  assert.equal(hashWorld(b.world), hashWorld(a.world), 'loaded world equals saved world');

  // The saved sim keeps running untouched by the save; the loaded one must match it and the straight run.
  run(a, 52);
  run(b, 52);
  assert.equal(b.world.week, 78);
  assert.equal(hashWorld(b.world), hashWorld(straight.world));
  assert.equal(hashWorld(a.world), hashWorld(straight.world));
  assert.deepEqual(b.rng.getState(), straight.rng.getState());

  // A pending command in the inbox is saved and applied after loading.
  const c = run(newSim(), 3);
  c.inbox.push({ kind: 'stockpile', nation: 'nation_a', args: { cost: 99 }, seq: 1 });
  const d = openEnvelope(parseSave(serialiseSave(makeEnvelope(c))), { tables, tablesHash: hash }).sim;
  run(c, 52); run(d, 52);
  assert.equal(hashWorld(d.world), hashWorld(c.world));
});

test('validation: v1, newer, damaged and foreign files are refused with clear messages', async () => {
  const env = makeEnvelope(run(newSim(), 2));
  const refuse = (obj, code, re) => assert.throws(() => openEnvelope(obj, { tables, tablesHash: hash }),
    (e) => e instanceof SaveError && e.code === code && re.test(e.message));
  refuse({ fv: 2, week: 10, N: [] }, 'v1', /made with version 1; start a new game/);
  refuse({ hello: 1 }, 'not-a-save', /not a Ledger of Nations save/);
  refuse({ ...env, saveVersion: SAVE_VERSION + 1 }, 'too-new', /newer version/);
  refuse({ ...env, rng: { ...env.rng, seed: 'other' } }, 'damaged', /random streams/);
  refuse({ ...env, week: 99 }, 'damaged', /week does not match/);
  refuse({ ...env, ids: { ...env.ids, goods: ['grain'] } }, 'damaged', /sizes do not match/);
  assert.throws(() => parseSave('{not json'), (e) => e.code === 'not-json');
  await assert.rejects(importSave(new Uint8Array([0x1f, 0x8b, 1, 2, 3])), (e) => e instanceof SaveError && e.code === 'damaged');
  // A refused load never changes the envelope it was given.
  const text = serialiseSave(env);
  openEnvelope(env, { tables, tablesHash: hash });
  assert.equal(serialiseSave(env), text);
});

test('migrations: chain is empty now; a fake v0 -> v1 migration runs on load', () => {
  assert.equal(MIGRATIONS.length, SAVE_VERSION - 1);
  const sim = run(newSim(), 5);
  const v1 = JSON.parse(serialiseSave(makeEnvelope(sim)));

  // Pretend version 0 had no stocks.inTransit and kept the treasury under a different name.
  const v0 = structuredClone(v1);
  v0.saveVersion = 0;
  delete v0.state.stocks.inTransit;
  v0.state.nations.cash = v0.state.nations.treasury;
  delete v0.state.nations.treasury;

  const fake = [(env, tbl) => {
    const { nStates } = env.state.dims;
    env.state.stocks.inTransit = new Float64Array(nStates * tbl.goods.rows.length); // new field: zero everywhere
    env.state.nations.treasury = env.state.nations.cash;                            // renamed field
    delete env.state.nations.cash;
    return env;
  }];
  // Without the migration the default (empty) chain refuses it, never half-loads.
  assert.throws(() => openEnvelope(v0, { tables }), (e) => e.code === 'no-migration');

  const { sim: loaded, notes } = openEnvelope(v0, { tables, tablesHash: hash, migrations: fake, target: 1 });
  assert.deepEqual(notes.map((n) => [n.kind, n.from, n.to]), [['save-migrated', 0, 1]]);
  assert.equal(hashWorld(loaded.world), hashWorld(sim.world));
  run(loaded, 52); run(sim, 52);
  assert.equal(hashWorld(loaded.world), hashWorld(sim.world));

  // Chain rules: newer than target refused; gaps refused.
  assert.throws(() => migrate({ saveVersion: 3 }, tables, { migrations: [], target: 2 }), (e) => e.code === 'too-new');
  assert.throws(() => migrate({ saveVersion: 0 }, tables, { migrations: [(e) => e], target: 2 }), (e) => e.code === 'no-migration');
});

test('tables changed: save still loads, values follow their ids, removed ids dropped with a note', () => {
  // New tables: goods reordered, "coal" removed, "cloth" added.
  const rows = [{ id: 'iron', basePrice: 40 }, { id: 'cloth', basePrice: 25 }, { id: 'grain', basePrice: 20 }];
  const t2 = { ...tables, goods: { ...tables.goods, rows, index: new Map(rows.map((r, i) => [r.id, i])) } };
  // Phase 3 finance sections have no remapper yet: refused cleanly, never half-loaded.
  assert.throws(() => openEnvelope(makeEnvelope(run(newSim(), 2)), { tables: t2, tablesHash: 'changed' }), (e) => e.code === 'cannot-remap');
  const sim = run(createSim({ tables, tablesHash: hash, seed: 'round-trip', finance: false }), 10);
  const env = makeEnvelope(sim);
  const { sim: s2, notes } = openEnvelope(env, { tables: t2, tablesHash: 'changed' });
  assert.deepEqual(notes.map((n) => n.kind), ['tables-changed', 'ids-removed', 'ids-added']);
  assert.deepEqual(notes[1].ids, ['coal']);
  const w1 = sim.world, w2 = s2.world;
  assert.equal(w2.dims.nGoods, 3);
  for (let s = 0; s < w1.dims.nStates; s++) {
    assert.equal(w2.stocks.qty[s * 3 + 0], w1.stocks.qty[s * 3 + 2]); // iron
    assert.equal(w2.stocks.qty[s * 3 + 2], w1.stocks.qty[s * 3 + 0]); // grain
    assert.equal(w2.stocks.qty[s * 3 + 1], 0);                        // cloth: new
    assert.equal(w2.markets.price[s * 3 + 1], 25);                    // new good starts at base price
  }
  runWeek(s2, { stages, handlers: HANDLERS, ledger: createLedger() }); // and it runs
});

test('storage: rolling autosaves, export and import to a file', async () => {
  const store = createFileStorage(join(dir, 'auto'));
  const sim = newSim();
  const slots = [];
  for (let i = 0; i < 7; i++) { run(sim, 1); slots.push((await autosave(store, makeEnvelope(sim), { savedAt: 100 + i })).slot); }
  assert.deepEqual(slots, ['auto-1', 'auto-2', 'auto-3', 'auto-4', 'auto-5', 'auto-1', 'auto-2']);
  const list = await store.list();
  assert.equal(list.length, 5);
  assert.equal((await loadFromSlot(store, 'auto-2')).week, 7);
  await store.remove('auto-2');
  await assert.rejects(loadFromSlot(store, 'auto-2'), (e) => e.code === 'empty-slot');

  const env = makeEnvelope(sim, { nation: 'nation_a' });
  const file = await exportSave(env);
  assert.match(file.name, /^ledger-nation_a-1836-w07\.lonsave$/);
  assert.equal(file.bytes[0], 0x1f); // gzip
  const path = join(dir, file.name);
  await exportToFile(path, env);
  const back = await importFromFile(path);
  assert.equal(hashWorld(openEnvelope(back, { tables, tablesHash: hash }).sim.world), hashWorld(sim.world));
  // Plain JSON files import too.
  await writeFile(join(dir, 'plain.json'), serialiseSave(env));
  assert.equal((await importFromFile(join(dir, 'plain.json'))).week, env.week);
  const packed = await packSave(env);
  console.log(`# save size: ${serialiseSave(env).length} chars JSON, ${packed.length} bytes gzip (fixture map)`);
});
