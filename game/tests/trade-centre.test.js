// Trade centres (markets-trade.md "Traders do the routing", Raymond 18 Dec 2026): one per state, never built or demolished,
// the owners', sized by the state's trade (cost only).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { HOLDER } from '../core/money.js';
import { COMMANDS } from '../core/commands/index.js';
import { check } from '../core/fiscal/statebuild.js';
import { makeEnvelope, openEnvelope } from '../saves/envelope.js';
import { TRADE_CENTRE, UNITS_PER_LEVEL, resized, stateTrade, tradeView, sizeCentres } from '../core/trade/centre.js';

const G = (p) => new URL(`../${p}`, import.meta.url);
const { tables, hash } = await loadTables([G('data/tables/'), G('data/aurelith/')]);
const mk = () => createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 });
const centres = (w) => w.buildings.filter((b) => b.type === TRADE_CENTRE && !b.closed);

test('every state has exactly one, held by its nation\'s owners', () => {
  const { world: w } = mk();
  const c = centres(w);
  assert.equal(c.length, w.dims.nStates);
  assert.equal(new Set(c.map((b) => b.state)).size, w.dims.nStates);
  for (const b of c) {
    assert.equal(b.ownerType, HOLDER.OWNERS);
    assert.equal(b.ownerNation, w.states.nation[b.state]);
  }
});

test('nobody builds or idles one', () => {
  const sim = mk(), w = sim.world, b = centres(w)[0], n = w.states.nation[b.state];
  assert.equal(check({ world: w, tables }, n, { state: b.state, type: TRADE_CENTRE, size: 1 }), 'fixed');
  const alerts = [];
  COMMANDS.set_idle({ world: w, tables, alert: (a) => alerts.push(a) }, { kind: 'set_idle', nation: tables.nations.rows[n].id, args: { building: b.id, op: 'idle' } });
  assert.equal(alerts[0]?.code, 'fixed');
  assert.ok(!b.mothballed && !b.hold);
});

test('size follows trade: up at once, down only past 10% spare', () => {
  assert.equal(resized(1, 2 * UNITS_PER_LEVEL), 2);
  assert.equal(resized(1, 0.95 * UNITS_PER_LEVEL), 1);                     // within the spare band: unchanged
  assert.ok(Math.abs(resized(1, 0.5 * UNITS_PER_LEVEL) - 0.5 / 0.9) < 1e-12); // shrinks to 10% spare
  const sim = mk(), w = sim.world;
  sizeCentres({ world: w, tables });
  const units = stateTrade(w);
  for (const b of centres(w)) {
    const need = units[b.state] / UNITS_PER_LEVEL;
    assert.ok(b.capacity >= need - 1e-9 && b.capacity <= need / 0.9 + 1e-9 || b.capacity === resized(b.capacity, units[b.state]));
  }
});

test('the trade view adds up to the state\'s trade', () => {
  const { world: w } = mk();
  const units = stateTrade(w);
  const s = units.indexOf(Math.max(...units));
  const v = tradeView(w, tables, s);
  assert.ok(Math.abs(v.units - units[s]) < 1e-6);
  const sumGoods = v.goods.reduce((a, g) => a + g.in + g.out, 0), sumPartners = v.partners.reduce((a, p) => a + p.in + p.out, 0);
  assert.ok(Math.abs(sumGoods - v.units) < 1e-6 && Math.abs(sumPartners - v.units) < 1e-6);
});

test('the owners pay its bill, and a save without centres gets them on load', () => {
  const sim = mk();
  runWeek(sim);
  const w = sim.world;
  for (const b of centres(w)) assert.ok(!(b.cash < -1e-9), b.id);   // covered weekly
  for (const b of centres(w)) { b.closed = true; b.capacity = 0; }      // an old save with none open (indices kept)
  const { sim: back, notes } = openEnvelope(makeEnvelope(sim), { tables, tablesHash: hash });
  assert.equal(centres(back.world).length, back.world.dims.nStates);
  assert.ok(notes.some((x) => x.kind === 'save-trade-centres'));
  runWeek(back);
});
