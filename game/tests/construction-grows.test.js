// The construction sector grows with the shortfall (Raymond, 18 Dec 2026; buildings-construction.md): an AI nation whose
// sites want more points than its sector makes keeps ordering sector levels, even while its levels are short of materials
// and another sector level is being built; the orders are priority items (first among government projects, inside the
// state share) and the levels on the way stay within what the state share of last week's points builds at full rate.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { worksConstruction } from '../core/ai/gaps.js';
import { CONSTRUCTION, serviceOf } from '../core/finance/construction.js';
import { crewPerUnit, buildWeeks } from '../core/finance/investment.js';

const G = (p) => new URL(`../${p}`, import.meta.url);

test('AI sector orders follow the points gap: short materials and a level in flight do not stop them; the state share paces them', async () => {
  const { tables, hash } = await loadTables([G('data/tables/'), G('data/aurelith/')]);
  const sim = createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 });
  runWeek(sim);
  const w = sim.world, sv = w.services, k = serviceOf(tables), nK = sv.band.length / w.dims.nStates;
  const n = w.ai.isAI.findIndex((x) => x);
  w.ai.band[n] = 0;
  w.fiscal.queue = w.fiscal.queue.filter((q) => q.nation !== n);
  for (const x of w.sites) if (x.nation === n && x.type === CONSTRUCTION) x.abandoned = true;
  const own = []; for (let s = 0; s < w.dims.nStates; s++) if (w.states.nation[s] === n) own.push(s);
  const mrow = tables.methods.rows.find((r) => r.building === CONSTRUCTION), perLevel = mrow.outputs[0].qty * 12 / 52;
  w.buildings.find((b) => b.type === CONSTRUCTION && !b.closed && w.states.nation[b.state] === n).capacity += 40;   // a sector big enough to pace several sites
  let levels = 0;
  for (const b of w.buildings) if (b.type === CONSTRUCTION && !b.closed && w.states.nation[b.state] === n) levels += b.capacity - (b.moth ?? 0);
  assert.ok(levels > 0, 'the nation has sector levels');
  const row = tables.buildings.rows[tables.buildings.index.get(CONSTRUCTION)], rate = crewPerUnit(row) / buildWeeks(crewPerUnit(row));
  // the sector makes half its full output (short of materials); sites want 200 points more than it sells
  const sold = 0.5 * levels * perLevel;
  for (const s of own) { const i = s * nK + k; sv.demand[i] = sold + 200; if (sv.sold) sv.sold[i] = sold; else sv.supply[i] = sold; }
  w.lawFx ??= {}; w.lawFx.stateBuild ??= {}; w.lawFx.stateBuild[n] = 1;
  // one sector level already queued
  w.fiscal.queue.push({ nation: n, state: own[0], type: CONSTRUCTION, size: 1, week: w.week, priority: 1, ai: 1 });
  const cmds = [];
  const ctx = { world: w, tables, rng: sim.rng, handlers: { state_build: () => {} }, issue: (c) => cmds.push(c), reason() {}, alert() {} };
  assert.equal(worksConstruction(ctx, n), true, 'ordered while short of materials and with a level on the way');
  const c = cmds.at(-1);
  assert.equal(c.args.type, CONSTRUCTION);
  assert.equal(c.args.priority, true, 'first among government projects');
  const pace = Math.max(1, Math.floor(sold / rate));
  assert.equal(c.args.size, Math.min(Math.ceil(200 / (perLevel * 0.5)), pace) - 1, 'the gap at half output, within the pace, less the level on the way');
  // a smaller state share: the levels on the way already fill what it builds at full rate, so no order
  w.lawFx.stateBuild[n] = 0.0001;
  cmds.length = 0;
  assert.equal(worksConstruction(ctx, n), false, 'no order past the share\'s pace');
  // no gap: no order
  w.lawFx.stateBuild[n] = 1;
  for (const s of own) sv.demand[s * nK + k] = sold;
  assert.equal(worksConstruction(ctx, n), false, 'no order without a gap');
});
