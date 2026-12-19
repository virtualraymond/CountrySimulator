// A method switch keeps a building's workers by profession (labour/market.js carryStaff), as Victoria 3 counts employees per
// profession and fires only the over-represented ones: each profession's staff fill its new lines up to full staff, the rest
// lose their job (politics.fired). Was: any change in the line count set the staff to 0 (BACKLOG, 19 Dec 2026).
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { labourParams } from '../core/labour/params.js';
import { ensureStaff, linesOf } from '../core/labour/market.js';

const SRC = [new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)];

test('method switch: staff carry over by profession, the surplus is fired, nobody vanishes', async () => {
  const { tables } = await loadTables(SRC);
  const sim = createSim({ tables, seed: 'ms', startYear: 1836 });
  const w = sim.world, LP = labourParams(tables), M = tables.methods;
  runWeek(sim);
  const profsOf = (bd) => linesOf(tables, LP, bd).map((x) => x.p);
  let found = 0;
  for (const bd of w.buildings) {
    if (bd.plot || !(bd.capacity > 0) || !bd.method || !Array.isArray(bd.emp)) continue;
    const before = bd.method, P0 = profsOf(bd);
    const staffed = bd.emp.reduce((a, x) => a + x, 0);
    if (!(staffed > 0)) continue;
    for (const r of M.rows) {
      if (r.building !== bd.type || r.id === before) continue;
      bd.method = r.id;
      const P1 = profsOf(bd);
      bd.method = before;
      if (P1.length === P0.length && P1.every((p, l) => p === P0[l])) continue;
      if (!P1.some((p) => P0.includes(p))) continue;
      // per profession: staff before, full staff after
      const had = new Map();
      bd.emp.forEach((x, l) => had.set(P0[l], (had.get(P0[l]) ?? 0) + x));
      const F = w.politics?.fired, s = bd.state;
      const fired0 = F ? Array.from(F.subarray(s * LP.nP, (s + 1) * LP.nP)) : null;
      bd.method = r.id;
      ensureStaff(w, tables, bd);
      const lines = linesOf(tables, LP, bd);
      assert.equal(bd.emp.length, lines.length);
      const now = new Map();
      bd.emp.forEach((x, l) => {
        assert.ok(x <= lines[l].perCap * bd.capacity + 1e-9, 'no line over its full staff');
        now.set(lines[l].p, (now.get(lines[l].p) ?? 0) + x);
      });
      for (const [p, x] of had) {
        const kept = now.get(p) ?? 0, full = lines.filter((y) => y.p === p).reduce((a, y) => a + y.perCap * bd.capacity, 0);
        assert.ok(Math.abs(kept - Math.min(x, full)) < 1e-9, `profession ${p} keeps min(staff, full)`);
        if (F) assert.ok(Math.abs(F[s * LP.nP + p] - fired0[p] - (x - kept)) < 1e-9, `profession ${p}: the surplus is fired`);
      }
      assert.ok(staffed > 0 && [...now.values()].reduce((a, x) => a + x, 0) > 0, 'a shared profession keeps staff');
      found++;
      break;
    }
    if (found >= 5) break;
  }
  assert.ok(found > 0, 'a staffed building with a method that changes its staff lines');
});

test('a mine expanding before a method switch counts its newly opened jobs', async () => {
  const { switchNow } = await import('../core/finance/firms.js');
  const { tables } = await loadTables(SRC);
  const { world } = createSim({ tables, seed: 'mine', startYear: 1836 });
  const LP = labourParams(tables), b = world.buildings.findIndex(x => x.type === 'ironmine');
  const bd = world.buildings[b];
  bd.method = 'ironmine.steam_pumps';
  bd.moth = 0;
  bd.capStaff = bd.capacity = 28;
  ensureStaff(world, tables, bd);
  bd.emp = linesOf(tables, LP, bd).map(line => line.perCap * bd.capacity);
  bd.capacity++;
  switchNow({ world, tables }, b, 'ironmine.condensing_pumps');
  assert.equal(bd.emp[0], 87);
  assert.equal(bd.capStaff, 29);
  assert.ok(linesOf(tables, LP, bd).every((line, i) => bd.emp[i] <= bd.capStaff * line.perCap));
});

test('a passenger service ending after hiring releases surplus staff immediately even with identical professions', async () => {
  const { switchNow } = await import('../core/finance/firms.js');
  const { tables } = await loadTables(SRC);
  const { world } = createSim({ tables, seed:'crew', startYear:1836 });
  const LP = labourParams(tables), b = world.buildings.findIndex(x=>x.type==='railway');
  const bd = world.buildings[b];
  bd.method = 'railway.iron_rails+railway.passenger_trains.wooden_passenger_carriages';
  ensureStaff(world,tables,bd);
  const full = () => linesOf(tables,LP,bd).map(x=>x.perCap*bd.capacity);
  bd.emp = full();
  const before = bd.emp.slice(), fired = bd.firedMonth ?? 0;
  switchNow({world,tables},b,'railway.iron_rails');
  const kept = full().map((x,i)=>Math.min(x,before[i]));
  const lost = before.reduce((a,x,i)=>a+x-kept[i],0);
  assert.ok(lost>0);
  assert.deepEqual(bd.emp,kept);
  ensureStaff(world,tables,bd);
  assert.ok(Math.abs(bd.firedMonth-fired-lost)<1e-9);
});
