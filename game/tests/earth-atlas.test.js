import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { wrap, height } from '../ui/map/earth-paint.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { check } from '../tables/check.js';
import { createSim } from '../core/tick.js';
import { buildSnapshot } from '../worker/snapshot.js';
import { makeEnvelope, serialiseSave, parseSave, openEnvelope } from '../saves/envelope.js';
import { MAPS } from '../ui/session.js';

async function load(id) {
  const m = MAPS.find((x) => x.id === id);
  return loadTables(
    [m.tables, m.map].map((p) => new URL('../' + p, import.meta.url)),
    { check },
  );
}
function totals(t) {
  const out = {};
  function add(k, v) {
    out[k] = (out[k] || 0) + v;
  }
  for (const s of t.states.rows) {
    add(s.nation + ' people', Math.round(s.pop * 1000));
    add(s.nation + ' cash', Math.round(s.hhCash * 2000));
    for (const [k, v] of Object.entries(s.slots)) add(s.nation + k, v);
    for (const d of s.deposits) add(s.nation + d.good, d.reserve);
  }
  for (const b of t.startBuildings.rows) {
    const s = t.states.rows[t.states.index.get(b.state)];
    add(s.nation + ' ' + b.type, b.levels);
    add(s.nation + ' industry', b.cash);
    if (['port', 'fishery'].includes(b.type)) assert.ok(s.harbour);
  }
  return out;
}
test('Expanded Earth conserves national endowments, loads and round trips', async () => {
  const { tables: t, hash } = await load('earth1836');
  // Pre-expansion national totals, independent of subdivision and row order.
  const endowments = JSON.stringify(Object.entries(totals(t)).sort());
  assert.equal(createHash('sha256').update(endowments).digest('hex'),
    '5a3858e14da4c373e2dab6d8f92f60be78f7a692741efbae92f20c28e6f684a9');
  assert.equal(t.nations.rows.length, 130);
  for (const n of t.nations.rows) {
    const own = t.states.rows.filter((s) => s.nation === n.id);
    assert.deepEqual(
      own.filter((s) => s.capital).map((s) => s.id),
      [n.capital],
    );
    assert.equal(n.stateCount, own.length);
  }
  assert.ok(t.states.rows.length >= 700 && t.states.rows.length <= 900);
  for (const name of ['Indiana', 'Kentucky', 'Iowa', 'Ohio'])
    assert.ok(t.states.rows.some((s) => s.name === name && s.nation === 'usa'));
  for (const s of t.states.rows) {
    assert.ok(s.pop > 0 && s.rings.length);
    assert.ok(!s.harbour || s.dock?.every(Number.isFinite), s.id);
    assert.ok(
      s.rings.every((r) => r.length >= 4 && r.every((p) => p.every(Number.isFinite))),
      s.id,
    );
    assert.ok(s.harbour || t.legs.rows.some((l) => l.from === s.id || l.to === s.id), s.id);
  }
  const sim = createSim({ tables: t, tablesHash: hash, seed: '1836' });
  const snap = buildSnapshot(sim);
  assert.equal(snap.arrays.landscape.length, 7 * t.states.rows.length);
  assert.ok(snap.arrays.landscape.every(Number.isFinite));
  assert.equal(Math.round(sim.world.households.heads.reduce((a, b) => a + b, 0) * 1000), 1190906448);
  const env = parseSave(serialiseSave(makeEnvelope(sim, { nation: 'usa' })));
  assert.deepEqual(openEnvelope(env, { tables: t, tablesHash: hash }).sim.world.dims, sim.world.dims);
  const farm = sim.world.buildings.find((b) => !b.plot && b.type === 'farm' && b.state > 255);
  const field = 7 * farm.state + 1;
  farm.levels++;
  sim.world.legs.railLevels[260] = 1;
  const changed = buildSnapshot(sim);
  assert.equal(changed.arrays.landscape[field], snap.arrays.landscape[field] + 1);
  assert.equal(changed.arrays.atlasRails[260], 1);
  assert.equal(snap.arrays.atlasRails[260], 0);
});
test('Geographic wrapping and relief samples are continuous across the antimeridian', () => {
  assert.equal(wrap(181), -179);
  assert.equal(wrap(-181), 179);
  const heights = new Uint8Array(4096 * 4 * 2);
  heights[0] = 255;
  assert.equal(height({ heights }, 180, -85), height({ heights }, -180, -85));
  assert.equal(height({ heights }, 0, -85), 0);
});

test('Real Earth relief sheets cover the world and interpolate across page edges', () => {
  for (let i = 0; i < 16; i++)
    for (let j = 0; j < 8; j++) {
      const png = readFileSync(new URL(`../data/earth1836/heights/${i}-${j}.png`, import.meta.url));
      assert.equal(png.readUInt32BE(16), 1024);
      assert.equal(png.readUInt32BE(20), 967);
    }
  const dark = { samples: new Uint8Array(967 * 1024) };
  const light = { samples: new Uint8Array(967 * 1024).fill(255) };
  const world = {
    pages: new Map([
      [15, dark],
      [0, light],
      [1, dark],
      [16, dark],
    ]),
  };
  assert.equal(height(world, -180, -85), 1);
  assert.equal(height(world, 180, -85), 1);
  assert.equal(height(world, 180 - 180 / 16384, -85), 0.25);
  assert.equal(height(world, -157.5 - 180 / 16384, -85), 0.25);
  assert.ok(Math.abs(height(world, -180, -85 + (966.5 * 170) / 7735) - 0.25) < 1e-9);
  assert.equal(height(world, 0, 0), 0);
});

test('Indianapolis street is a self-contained glTF mesh pair with shared atlas UVs', () => {
  const file = readFileSync(new URL('../data/earth1836/indy.glb', import.meta.url));
  assert.equal(file.toString('ascii', 0, 4), 'glTF');
  assert.equal(file.readUInt32LE(4), 2);
  assert.equal(file.readUInt32LE(8), file.length);
  const end = 20 + file.readUInt32LE(12);
  const gltf = JSON.parse(file.toString('utf8', 20, end));
  assert.equal(gltf.buffers.length, 1);
  assert.equal(gltf.buffers[0].uri, undefined);
  assert.ok(gltf.buffers[0].byteLength <= file.length - end - 8);
  const meshes = new Map(gltf.meshes.map((m) => [m.name, m.primitives[0]]));
  for (const name of ['Masonry', 'Joinery', 'Foliage', 'Surfaces']) {
    const { attributes, indices } = meshes.get(name);
    const pos = gltf.accessors[attributes.POSITION];
    assert.ok(pos.count > 100);
    assert.equal(gltf.accessors[attributes.NORMAL].count, pos.count);
    assert.equal(gltf.accessors[attributes.COLOR_0].count, pos.count);
    if (name !== 'Joinery') assert.equal(gltf.accessors[attributes.TEXCOORD_0].count, pos.count);
    assert.ok(gltf.accessors[indices].count % 3 === 0);
    // The hard surfaces occupy a 48 m frontage. Branches extend beyond the kerb.
    const limit = name === 'Masonry' ? 24 : 28;
    assert.ok(pos.min[0] >= -limit && pos.max[0] <= limit && pos.min[1] >= -1 && pos.max[1] < 20);
  }
});
