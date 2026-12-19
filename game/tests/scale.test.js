// Economy of scale (V3, core/scale.js): +1% throughput a level past the first, goods in and out, never staff; national level cap 20,
// +10 Mechanized Workshops (P-45), +20 Shift Work (P-51), +10 Trade League Transport 3; only V3's economy-of-scale building groups.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim } from '../core/tick.js';
import { EOS, eosCap, eosMult, eosMarginal, eosView, hasEos } from '../core/scale.js';
import { recipeOf } from '../core/production.js';
import { expectedWeek } from '../core/labour/market.js';
import { EXPLAIN } from '../worker/explain/production.js';

const GAME = new URL('../', import.meta.url);
const { tables, hash } = await loadTables([new URL('data/tables/', GAME), new URL('data/aurelith/', GAME)]);
const sim = createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 });
const w = sim.world;
const T = tables.techs.rows.length, ti = (id) => tables.techs.rows.findIndex((r) => r.id === id);
const setTech = (n, id, v) => { w.nations.tech[n * T + ti(id)] = v; };
const big = w.buildings.filter((b) => b.type === 'farm' && !b.plot).sort((a, b) => b.levels - a.levels)[0];
const n = w.states.nation[big.state];

test('which buildings get economy of scale: V3 groups only', () => {
  for (const t of ['farm', 'timbercamp', 'coalmine', 'toolworks', 'shipyard', 'tenements', 'university', 'government_offices']) assert.ok(hasEos(tables, t), t);
  for (const t of ['railway', 'port', 'wagonyard', 'construction', 'trade_centre', 'school']) assert.ok(!hasEos(tables, t), t);
});

test('a big farm gets +1% a level past the first, up to the national cap, raised by techs and Transport 3', () => {
  const saved = [ti('P-45'), ti('P-51')].map((i) => w.nations.tech[n * T + i]);
  const D = w.diplo, savedD = { blocs: D.blocs, union: D.union };
  try {
    setTech(n, 'P-45', 0); setTech(n, 'P-51', 0);
    assert.ok(big.levels > 60, `start farm has ${big.levels} levels`);
    assert.equal(eosCap(w, tables, n), EOS.BASE_CAP);
    assert.ok(Math.abs(eosMult(w, tables, big) - 1.19) < 1e-9);
    setTech(n, 'P-45', 1);
    assert.equal(eosCap(w, tables, n), 30);
    setTech(n, 'P-51', 1);
    assert.equal(eosCap(w, tables, n), 50);
    D.blocs = [{ leader: n, principles: { transport: 3 } }]; D.union = new Int32Array(w.nations.ids?.length ?? 16).fill(-1); D.union[n] = n;
    assert.equal(eosCap(w, tables, n), 60);
    assert.ok(Math.abs(eosMult(w, tables, big) - 1.59) < 1e-9);
    const v = eosView(w, tables, big);
    assert.equal(v.capLines.reduce((a, c) => a + c.add, 0), 60, 'cap lines add up to the cap');
    D.blocs = [{ leader: n, principles: { transport: 2 } }];
    assert.equal(eosCap(w, tables, n), 50, 'Transport 2 does not raise the cap');
  } finally {
    w.nations.tech[n * T + ti('P-45')] = saved[0]; w.nations.tech[n * T + ti('P-51')] = saved[1];
    D.blocs = savedD.blocs; D.union = savedD.union;
  }
});

test('one level gets none; a level more adds its own throughput and 1% on each level under the cap', () => {
  const one = { ...big, levels: 1 }, ten = { ...big, levels: 10 };
  assert.equal(eosMult(w, tables, one), 1);
  assert.ok(Math.abs(eosMarginal(w, tables, ten) - (11 * 1.10 - 10 * 1.09)) < 1e-9);
  const over = { ...big, levels: 200 };
  assert.ok(Math.abs(eosMarginal(w, tables, over) - eosMult(w, tables, over)) < 1e-9, 'past the cap a level adds the capped throughput only');
});

test('economy of scale raises goods per worker, not staff: profit per week of a big farm rises', () => {
  const lines = recipeOf(tables, big).staff.map((x) => ({ ...x, lad: 1 }));   // wage bw x lad 1 a head
  const small = { ...big, levels: 1 };
  const a = expectedWeek(w, tables, big, lines, 1), b = expectedWeek(w, tables, small, lines, 1);
  const k = eosMult(w, tables, big);
  assert.ok(Math.abs(a.rev / b.rev - k) < 1e-9, 'revenue scales by the throughput');
  const a0 = expectedWeek(w, tables, big, lines, 0), b0 = expectedWeek(w, tables, small, lines, 0);   // wage 0: goods costs only
  if (b0.cost > 0) assert.ok(Math.abs(a0.cost / b0.cost - k) < 1e-9, 'goods costs scale by the throughput');
  assert.ok(Math.abs((a.cost - a0.cost) - (b.cost - b0.cost)) < 1e-6, 'wages do not (same capacity, same staff)');
});

test('the throughput hover names the bonus and its cap', () => {
  const b = w.buildings.indexOf(big);
  const e = EXPLAIN.buse({ sim }, [String(b)], `buse:${b}`);
  const l = e.lines.find((x) => x.key === 'eos');
  assert.ok(l && Math.abs(l.value - (eosMult(w, tables, big) - 1)) < 1e-9, 'economy of scale line');
  assert.ok(e.lines.some((x) => x.key.startsWith('eos_cap_')));
});
