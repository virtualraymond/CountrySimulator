// The player's auto-build (set_auto_build, 18 Dec 2026): while on, the AI works desk queues the player's government
// sector and freight orders every four weeks. Weekly fills use the points left after existing work.
// The flag array is made on first use, so a game that never turns it on keeps its world unchanged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { COMMANDS } from '../core/fiscal/index.js';
import { CONSTRUCTION } from '../core/finance/construction.js';
import { fillGovernment } from '../core/ai/works.js';
import { siteLimit, sitePlan, INVEST } from '../core/finance/investment.js';
import { worksQueue } from '../worker/works-queue.js';
import * as stateBuild from '../core/fiscal/statebuild.js';

const G = (p) => new URL(`../${p}`, import.meta.url);

test('weekly auto-build fills the staffed sector after private and manual work, including under input shortages', async () => {
  const { tables, hash } = await loadTables([G('data/tables/'), G('data/aurelith/')]);
  const sim = createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 });
  const w = sim.world, ctx = { world: w, tables, reason() {} };
  runWeek(sim);
  const n = tables.nations.rows.findIndex(r => r.playable !== false);
  w.setup = { ...w.setup, player: n };
  const nation = tables.nations.rows[n].id;
  COMMANDS.set_auto_build(ctx, { nation, args: { on: true } });
  // Leave a known gap even when the settled start carries more work than this week's capacity.
  w.sites = w.sites.filter(x => w.states.nation[x.state] !== n);
  const before = w.sites.length;
  w.nations.treasury[n] = 0;
  fillGovernment(ctx, n);
  assert.equal(w.sites.length, before, 'treasury buffer');
  w.nations.treasury[n] = 1e8;
  w.fiscal.worksPaused[n] = 1;
  fillGovernment(ctx, n);
  assert.equal(w.sites.length, before, 'pause');
  w.fiscal.worksPaused[n] = 0;
  runWeek(sim);
  assert.ok(w.sites.slice(before).filter(x => x.owner === n && stateBuild.isStateSite(x)).length > 1);
  assert.equal(stateBuild.governmentGap(ctx, n), 0);
  const full = w.sites.length;
  fillGovernment(ctx, n);
  assert.equal(w.sites.length, full, 'no further orders at capacity');
  runWeek(sim);
  const { used, made } = worksQueue(sim, n).eff;
  assert.ok(made > 0 && used >= made - 1e-6, 'points actually bought: ' + used + ' / ' + made);
});

test('law protects private demand and releases the rest, counting only unfinished government work', async () => {
  const { tables, hash } = await loadTables([G('data/tables/'), G('data/aurelith/')]);
  const { world } = createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 });
  const ctx = { world, tables }, n = tables.nations.rows.findIndex(r => r.playable !== false);
  const state = world.states.nation.indexOf(n), points = siteLimit(ctx, n).staffed;
  assert.ok(points > 0);
  const privateSites = Array.from({ length: Math.ceil(points / INVEST.SITE_RATE) }, () =>
    ({ state, crewWeeks: 200, weeks: 10, workDone: 0, cash: 1e9, credit: 0 }));
  world.sites = [...privateSites];
  stateBuild.startOrder({ ...ctx, reason() {} }, n, { state, type: CONSTRUCTION, size: 1 }, 1);
  const manual = world.sites.at(-1);
  manual.workDone = manual.crewWeeks - 0.25;
  for (const share of [0.25, 0.5, 0.75, 0.9]) {
    world.lawFx.stateBuild[n] = share;
    assert.ok(Math.abs(stateBuild.governmentGap(ctx, n) - (points * share - 0.25)) < 1e-7);
  }
  for (const site of privateSites) site.workDone = site.crewWeeks;
  privateSites[0].workDone -= 1;
  assert.ok(Math.abs(stateBuild.governmentGap(ctx, n) - (points - 1.25)) < 1e-7);
});

test('508 staffed points: every playable nation fills its law share plus unused private points within one level', async () => {
  const { tables, hash } = await loadTables([G('data/tables/'), G('data/aurelith/')]);
  const sim = createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 });
  runWeek(sim);
  const w = sim.world, ctx = { world: w, tables, reason() {} };
  // A capacity test needs enough buyers for all 508 points of investment.
  w.markets.localWanted.fill(1e6);
  w.markets.localWait.fill(1e6);
  for (const [n, row] of tables.nations.rows.entries()) {
    if (row.playable === false) continue;
    w.setup = { ...w.setup, player: n };
    COMMANDS.set_auto_build(ctx, { nation: row.id, args: { on: true } });
    w.nations.treasury[n] = 1e8;
    const scale = 508 / siteLimit(ctx, n).staffed;
    for (const b of w.buildings) if (b.type === CONSTRUCTION && w.states.nation[b.state] === n) b.capacity *= scale;
    const gap = stateBuild.governmentGap(ctx, n), start = w.sites.length;
    fillGovernment(ctx, n);
    const added = w.sites.slice(start).reduce((sum, x) => sum + sitePlan(w, tables, x), 0);
    assert.ok(gap > 0 && added >= gap - 1e-7 && added < gap + INVEST.SITE_RATE + 1e-7, row.id + ' ' + added + ' / ' + gap);
  }
});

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
