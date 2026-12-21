import { economyFixture } from './economy-fixture.js';
// Temporary economy fixtures: load, cross-references, shape, and a world built from them.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadTables } from '../data/load.js';
import { createWorld } from '../core/state.js';
import { createSim, runWeek } from '../core/tick.js';
import { createLedger } from '../core/ledger.js';

const MAPS = new URL('../maps/', import.meta.url);
const sources = (map) => [new URL('testmodel/', MAPS), economyFixture(map)];
const EXPECT = { chain: { states: 5, nations: 2, legs: 4, flows: 6 }, network: { states: 12, nations: 3, legs: 13, flows: 28 } };

function checkMap(t) {
  const err = [];
  const has = (name, id) => t[name].index.has(id);
  const goods = t.goods.rows;
  const freight = goods.filter((g) => g.kind === 'freight').map((g) => g.id);
  if (freight.join() !== 'haulage,railfreight,shipping') err.push(`freight services: ${freight}`);
  goods.forEach((g, i) => {
    if (g.kind === 'good' && i < freight.length) err.push(`good ${g.id} before the freight services`);
    if (g.kind === 'good' && !['bulk', 'general', 'fine'].includes(g.bulkClass)) err.push(`good ${g.id} bulkClass ${g.bulkClass}`);
    if (!(g.basePrice > 0)) err.push(`good ${g.id} basePrice`);
    if (g.carrier && !has('buildings', g.carrier)) err.push(`good ${g.id} carrier ${g.carrier}`);
  });
  for (const b of t.buildings.rows) {
    if (b.public) {                                   // public rows (P6-paths s.4.1): no output, jobs per level
      if (!(b.jobsPerLevel > 0) || !['education', 'health', 'administration'].includes(b.line)) err.push(`public building ${b.id}`);
      continue;
    }
    if (!has('goods', b.output)) err.push(`building ${b.id} output ${b.output}`);
    if (!has('professions', b.staffProf)) err.push(`building ${b.id} staffProf ${b.staffProf}`);
    for (const i of Object.keys(b.inputsPerUnit)) if (!has('goods', i)) err.push(`building ${b.id} input ${i}`);
  }
  for (const n of t.nations.rows) {
    const cap = t.states.rows[t.states.index.get(n.capital)];
    if (!cap || cap.nation !== n.id) err.push(`nation ${n.id} capital ${n.capital}`);
  }
  if (t.nations.rows.filter((n) => n.goldMiner).length !== 1) err.push('exactly one gold-mining nation');
  for (const s of t.states.rows) {
    if (!has('nations', s.nation)) err.push(`state ${s.id} nation ${s.nation}`);
    if (!(s.pop > 0 && s.farmYield > 0 && s.wageWeek > 0 && s.hhCash > 0)) err.push(`state ${s.id} numbers`);
    for (const b of s.allowed) if (!t.buildings.rows[t.buildings.index.get(b)]?.restricted) err.push(`state ${s.id} allows ${b}`);
    for (const [g, q] of Object.entries(s.stocks)) if (!has('goods', g) || q < 0) err.push(`state ${s.id} stock ${g}`);
  }
  const legKey = new Set();
  const adj = new Map(t.states.rows.map((s) => [s.id, []]));
  for (const l of t.legs.rows) {
    if (!has('states', l.from) || !has('states', l.to) || l.from === l.to) { err.push(`leg ${l.id} ends`); continue; }
    const key = [l.from, l.to].sort().join('|');
    if (legKey.has(key)) err.push(`leg ${l.id} repeated`);
    legKey.add(key);
    adj.get(l.from).push(l.to); adj.get(l.to).push(l.from);
    const nf = t.states.rows[t.states.index.get(l.from)].nation, nt = t.states.rows[t.states.index.get(l.to)].nation;
    if (l.border !== (nf !== nt)) err.push(`leg ${l.id} border flag`);
  }
  const seen = new Set([t.states.rows[0].id]), queue = [t.states.rows[0].id];
  while (queue.length) for (const x of adj.get(queue.shift())) if (!seen.has(x)) { seen.add(x); queue.push(x); }
  if (seen.size !== t.states.rows.length) err.push(`map not connected: ${seen.size} of ${t.states.rows.length}`);
  for (const b of t.startBuildings.rows) {
    const s = t.states.rows[t.states.index.get(b.state)], bt = t.buildings.rows[t.buildings.index.get(b.type)];
    if (!s || !bt || !(b.jobs > 0)) { err.push(`startBuilding ${b.id}`); continue; }
    if (bt.restricted && !s.allowed.includes(b.type)) err.push(`startBuilding ${b.id} not allowed in state`);
  }
  for (const f of t.startFlows.rows) {
    if (!legKey.has([f.from, f.to].sort().join('|'))) err.push(`startFlow ${f.id} not on a leg`);
    if (t.goods.rows[t.goods.index.get(f.good)]?.kind !== 'good' || !(f.qtyWeek > 0)) err.push(`startFlow ${f.id} good`);
  }
  return err;
}

for (const [map, id] of [['chain', 'test5'], ['network', 'mid12']]) {
  test(`${id}: loads, passes the map check, matches the test model's size`, async () => {
    const { tables, hash } = await loadTables(sources(map), { check: checkMap });
    assert.match(hash, /^[0-9a-f]{16}$/);
    const e = EXPECT[map];
    assert.equal(tables.states.rows.length, e.states);
    assert.equal(tables.nations.rows.length, e.nations);
    assert.equal(tables.legs.rows.length, e.legs);
    assert.equal(tables.startFlows.rows.length, e.flows);
    assert.deepEqual(tables.goods.rows.map((g) => g.id), ['haulage', 'railfreight', 'shipping', 'cotton', 'grain', 'iron', 'cloth']);
    assert.equal((await loadTables(sources(map))).hash, hash);
  });

  test(`${id}: a world builds and runs 8 weeks with the ledger on`, async () => {
    const { tables, hash } = await loadTables(sources(map));
    const w = createWorld(tables);
    assert.deepEqual(w.dims, { nStates: EXPECT[map].states, nNations: EXPECT[map].nations, nGoods: 7 });
    const sim = createSim({ tables, tablesHash: hash, seed: 1 });
    const ledger = createLedger();
    for (let i = 0; i < 8; i++) assert.deepEqual(runWeek(sim, { ledger }).breaks ?? [], []);
  });
}

test('test5 numbers match model3.py (spot checks, monthly -> weekly)', async () => {
  const { tables } = await loadTables(sources('chain'));
  const st = (id) => tables.states.rows[tables.states.index.get(id)];
  assert.equal(st('t5_a0').farmYield, 1.4);
  assert.equal(st('t5_a2').pop, 700);
  assert.ok(Math.abs(st('t5_a0').wageWeek * 52 / 12 - 30) < 1e-9);
  assert.equal(tables.nations.rows[tables.nations.index.get('t5_b')].capital, 't5_b4');
  const flow = tables.startFlows.rows[tables.startFlows.index.get('t5_b3>t5_b4:cotton')];
  assert.ok(Math.abs(flow.qtyWeek * 52 / 12 - 1900) < 1e-9);
  assert.equal(tables.startBuildings.rows[tables.startBuildings.index.get('t5_a1:mill')].jobs, 620);
  const farm = tables.buildings.rows[tables.buildings.index.get('farm')];
  assert.ok(Math.abs(farm.outPerJobWeek * 52 / 12 - 4) < 1e-9);
  const grain = tables.goods.rows[tables.goods.index.get('grain')];
  assert.ok(Math.abs((1 - Math.pow(1 - grain.spoilWeek, 52 / 12)) - 0.08) < 1e-12);
});

test('maps are exactly what tools/make-test-maps.js writes (re-runnable, no hand edits)', async () => {
  // The generator still checks shared tables. Pin the other outputs to its last
  // committed JSON, ignoring formatting differences in the temporary fixtures.
  for (const [kind, digest] of [
    ['chain', '8b9da43d15ef5d7f8b7765b424c3a4d21b07664378929b63c029f3462f4cbf17'],
    ['network', 'ece2ca34011bd22392101bd3f1684101692e2d413eb63d236a1bdf766915cb19'],
  ]) {
    const dir = economyFixture(kind);
    const hash = createHash('sha256');
    for (const name of ['manifest', 'nations', 'states', 'legs', 'startBuildings', 'startFlows']) {
      hash.update(JSON.stringify(JSON.parse(readFileSync(new URL(name + '.json', dir), 'utf8'))));
    }
    assert.equal(hash.digest('hex'), digest, kind);
  }
  execFileSync(process.execPath, [fileURLToPath(new URL('../tools/make-test-maps.js', import.meta.url)), '--check']);
});
