// The player's auto-build (set_auto_build, 18 Dec 2026): while on, the AI works desk queues the player's government
// construction on the AI's cadence (every 4 weeks) by the AI's rules, without investment nudges; off, it issues nothing.
// The flag array is made on first use, so a game that never turns it on keeps its world unchanged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { COMMANDS } from '../core/fiscal/index.js';
import { CONSTRUCTION } from '../core/finance/construction.js';
import * as stateBuild from '../core/fiscal/statebuild.js';

const G = (p) => new URL(`../${p}`, import.meta.url);

test('set_auto_build: off before any on leaves the world alone; on makes the flags; off clears one nation', () => {
  const ctx = { world: { fiscal: {}, ai: {}, dims: { nNations: 3 } }, tables: { nations: { index: new Map([['a', 0], ['b', 1], ['c', 2]]) } }, alert() {} };
  COMMANDS.set_auto_build(ctx, { kind: 'set_auto_build', nation: 'b', args: { on: false } });
  assert.equal(ctx.world.ai.autoBuild, undefined);
  COMMANDS.set_auto_build(ctx, { kind: 'set_auto_build', nation: 'b', args: { on: true } });
  assert.deepEqual([...ctx.world.ai.autoBuild], [0, 1, 0]);
  COMMANDS.set_auto_build(ctx, { kind: 'set_auto_build', nation: 'b', args: { on: false } });
  assert.deepEqual([...ctx.world.ai.autoBuild], [0, 0, 0]);
});

test('auto-build on: the works desk queues the player\'s construction like an AI nation\'s; off: nothing for the player', async () => {
  const { tables, hash } = await loadTables([G('data/tables/'), G('data/aurelith/')]);
  const sim = createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 });
  runWeek(sim);
  const w = sim.world;
  const p = tables.nations.rows.findIndex((r) => r.playable !== false);
  w.setup = { ...(w.setup ?? {}), player: p };
  const pid = tables.nations.rows[p].id;
  // the player's sector far under what the nation wants, so the desk's V3 construction rule has work to do
  for (const b of w.buildings) if (b.type === CONSTRUCTION && w.states.nation[b.state] === p) b.capacity = Math.min(b.capacity, 0.01);
  // and none of its state works under way (a settled start carries the run's sites), so V3's cap on government constructions has room
  w.sites = w.sites.filter((x) => !(stateBuild.isStateSite(x) && w.states.nation[x.state] === p));
  // the AI's orders wait in sim.inbox after each week (applied at stage 0 of the next)
  const fourWeeks = () => {
    const out = [];
    for (let k = 0; k < 4; k++) { runWeek(sim); out.push(...sim.inbox); }
    return out.filter((c) => c.nation === pid);
  };
  assert.equal(fourWeeks().filter((c) => c.src === 'ai').length, 0, 'off: the player gets no AI orders');
  // cash above the Treasury desk's SHORT band, which the works desk obeys (V3 Bureaucrats' wages lift the start spending, 19 Dec 2026)
  w.nations.treasury[p] += 100000;
  COMMANDS.set_auto_build({ world: w, tables, alert() {} }, { kind: 'set_auto_build', nation: pid, args: { on: true } });
  const mine = fourWeeks();
  assert.ok(mine.some((c) => c.kind === 'state_build' && c.src === 'ai'), `on: a state_build for the player (${mine.map((c) => c.kind)})`);
  assert.ok(mine.filter((c) => c.src === 'ai').every((c) => c.kind === 'state_build'), 'no nudges, no other desks');
});
