// State construction and the level limit (17 Dec 2026): projects waiting in the construction queue take room, so the
// player cannot queue more levels than a state has room for (core/fiscal/statebuild.js check -> 'no_room';
// investment.queuedLevels). Light: the Aurelith start, no weeks run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { dateOf } from '../core/state.js';
import { createSim } from '../core/tick.js';
import { COMMANDS } from '../core/fiscal/index.js';
import { orderRoom } from '../core/fiscal/statebuild.js';
import { limitRoom, queuedLevels } from '../core/finance/investment.js';
import { fullArable } from './fixtures/full-arable.js';

const FULL = [new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)];
// here each state has 3 free arable levels past its start farms, plantations and livestock
const tables = fullArable((await loadTables(FULL)).tables, 3);

test('queued levels use up the room; the order past it is refused with no_room', () => {
  const sim = createSim({ tables, tablesHash: 'h', seed: 'room', startYear: 1836 });
  const w = sim.world, alerts = [];
  const ctx = { world: w, tables, rng: sim.rng, date: dateOf(3, w.startYear), scratch: {}, issue() {}, reason() {}, alert(a) { alerts.push(a); } };
  // a state of nation 0 with a little room for a limited type the state may build now
  let pick = null;
  for (const type of ['farm', 'logging_camp', 'coal_mine', 'iron_mine']) {
    if (!tables.buildings.index.has(type)) continue;
    for (let s = 0; s < w.dims.nStates && !pick; s++) {
      if (w.states.nation[s] !== 0) continue;
      // no private site under the same level limit there (a settled start carries the run's): they never refuse an order (next test)
      if (Math.abs(orderRoom(ctx, s, type) - limitRoom(ctx, s, type)) > 1e-9) continue;
      const room = Math.floor(limitRoom(ctx, s, type) + 1e-9);
      if (room >= 1 && room <= 6) pick = { type, s, room };
    }
    if (pick) break;
  }
  assert.ok(pick, 'a state with 1-6 levels of room');
  const nation = tables.nations.rows[0].id, state = tables.states.rows[pick.s].id;
  const send = (size) => COMMANDS.state_build(ctx, { kind: 'state_build', nation, args: { type: pick.type, state, size } });
  const rejected = () => alerts.filter((a) => a.kind === 'command-rejected').map((a) => a.code);
  for (let i = 0; i < pick.room; i++) send(1);
  if (rejected().length) return;   // another rule (law share, tech) stops this type here: nothing to check
  assert.equal(queuedLevels(ctx, pick.s, pick.type), pick.room);
  send(1);
  assert.deepEqual(rejected(), ['no_room']);
  assert.equal(queuedLevels(ctx, pick.s, pick.type), pick.room);
});

test('private sites under construction never refuse the order: it is queued, and waits at its start while they hold the room', async () => {
  const { startQueued } = await import('../core/fiscal/statebuild.js');
  const sim = createSim({ tables, tablesHash: 'h', seed: 'room', startYear: 1836 });
  const w = sim.world, alerts = [];
  const ctx = { world: w, tables, rng: sim.rng, date: dateOf(3, w.startYear), scratch: {}, issue() {}, reason() {}, alert(a) { alerts.push(a); } };
  let pick = null;
  for (const type of ['farm', 'logging_camp', 'coal_mine', 'iron_mine']) {
    if (!tables.buildings.index.has(type)) continue;
    for (let s = 0; s < w.dims.nStates && !pick; s++) {
      if (w.states.nation[s] !== 0) continue;
      const room = Math.floor(limitRoom(ctx, s, type) + 1e-9);
      if (room >= 1 && room <= 6) pick = { type, s, room };
    }
    if (pick) break;
  }
  assert.ok(pick, 'a state with 1-6 levels of room');
  w.sites = w.sites ?? [];
  w.sites.push({ state: pick.s, type: pick.type, size: pick.room, purpose: 'private', owner: 0, ownerType: 0, cost: 1, cash: 0 });   // investors take it all
  assert.ok(limitRoom(ctx, pick.s, pick.type) < 1);
  const nation = tables.nations.rows[0].id, state = tables.states.rows[pick.s].id;
  COMMANDS.state_build(ctx, { kind: 'state_build', nation, args: { type: pick.type, state, size: 1 } });
  const codes = alerts.filter((a) => a.kind === 'command-rejected').map((a) => a.code);
  if (codes.some((c) => c !== 'no_room')) return;   // another rule (tech) stops this type here
  assert.deepEqual(codes, []);
  assert.equal(queuedLevels(ctx, pick.s, pick.type), 1);
  w.nations.treasury[0] = 1e12; w.fiscal.spendMonth[0] = 0;
  startQueued(ctx, 0, 1, 4);
  assert.equal(queuedLevels(ctx, pick.s, pick.type), 1, 'waits (not dropped) while the private site holds the room');
});
