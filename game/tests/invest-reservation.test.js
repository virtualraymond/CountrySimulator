// The government queue keeps its levels (design/buildings-construction.md "The player may always build", 17 Dec 2026):
// private owners may not start on the room a waiting state project needs (investment.plan, queuedLevels).
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim } from '../core/tick.js';
import { dateOf } from '../core/state.js';
import { HOLDER } from '../core/money.js';
import * as inv from '../core/finance/investment.js';
import { RAIL_TYPE } from '../core/trade/rail.js';

const SRC = [new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)];
const { tables: AUR, hash } = await loadTables(SRC);

function setup() {
  const sim = createSim({ tables: AUR, tablesHash: hash, seed: 'rs' }), w = sim.world;
  w.sites.length = 0;
  w.nations.ownersCash.fill(1e9);
  for (const b of w.buildings) b.hiredWk = w.week;   // every building hiring: V3's low-employment rule stays out of the way
  const ctx = { world: w, tables: AUR, scratch: {}, reason() {}, alert() {}, date: dateOf(0, 1836), rng: sim.rng };
  return { w, ctx };
}
const privateSites = (w, from = 0) => w.sites.slice(from).filter((x) => (x.ownerType ?? HOLDER.OWNERS) === HOLDER.OWNERS
  && !x.retool && x.type !== RAIL_TYPE && !(x.leg >= 0));

test('plan: owners leave the room a waiting state project needs; the same start goes ahead without it', () => {
  // without a queue: find a private start on a type with a level limit in its state
  const a = setup();
  inv.plan(a.ctx);
  const pick = privateSites(a.w).find((x) => Number.isFinite(inv.limitRoom(a.ctx, x.state, x.type) + x.size));
  assert.ok(pick, 'owners start a site on a limited type somewhere');
  // the same world with a waiting state project of that type taking all its room in that state
  const b = setup();
  const room = inv.limitRoom(b.ctx, pick.state, pick.type);
  assert.ok(room > 0 && Number.isFinite(room));
  b.w.fiscal.queue.push({ nation: b.w.states.nation[pick.state], state: pick.state, type: pick.type, size: room, week: b.w.week, priority: 0 });
  assert.equal(inv.queuedLevels(b.ctx, pick.state, pick.type), room);
  inv.plan(b.ctx);
  assert.equal(privateSites(b.w).filter((x) => x.state === pick.state && x.type === pick.type).length, 0,
    'no private level on the room the state project waits for');
});
