// Victoria 3's site caps in our units (Raymond, 18 Dec 2026; ownership-investment.md, buildings-construction.md):
// V3 opens 1 + 0.05 x construction a week of production (and of government) constructions, and 0.05 = 1 / 20, the most one
// V3 project may take a week at the start (base 10 + urbanization 10): the open projects can use every point. Here a site
// takes at most SITE_RATE = 20 V3 construction a week in our points, so both caps are 1 + points / SITE_RATE.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { INVEST, buildWeeks, crewPerUnit, repaceSites } from '../core/finance/investment.js';
import { SECTOR } from '../core/ai/gaps.js';

const G = (p) => new URL(`../${p}`, import.meta.url);

test('both caps let the open sites use what the sector makes, as in Victoria 3', () => {
  assert.equal(INVEST.SITES_BASE, 1);
  assert.ok(Math.abs(INVEST.SITES_PER_CP * INVEST.SITE_RATE - INVEST.V3_PER_CP * INVEST.V3_PROJECT_MAX) < 1e-12,
    'points the capped sites take a week = points made, as V3 0.05 x 20 = 1');
  assert.equal(SECTOR.GOV_BASE, 1);
  assert.equal(SECTOR.GOV_PER_CP, INVEST.SITES_PER_CP, 'the government cap uses the same units');
  // 30 points a week = 344 V3 construction: V3 opens 1 + 0.05 x 344 = 18 projects; here 18 sites
  assert.equal(Math.floor(INVEST.SITES_BASE + INVEST.SITES_PER_CP * 30), 18);
  assert.ok(Math.abs(INVEST.SITE_RATE - INVEST.V3_PROJECT_MAX * INVEST.V3_POINT) < 1e-12, 'a site takes at most 20 V3 construction a week');
});

test('SITE_RATE is the most a site of every building type takes a week, and what a build of 10 weeks or more takes', async () => {
  const { tables } = await loadTables([G('data/tables/'), G('data/aurelith/')]);
  for (const row of tables.buildings.rows) {
    const cw = crewPerUnit(row);
    if (!(cw > 0)) continue;
    const rate = cw / buildWeeks(cw);
    assert.ok(rate <= INVEST.SITE_RATE * 1.01, `${row.id}: ${rate.toFixed(2)} points a week, over V3's cap`);
    if (buildWeeks(cw) >= 10) assert.ok(rate >= INVEST.SITE_RATE * 0.9, `${row.id}: ${rate.toFixed(2)} points a week`);
  }
});

test('sites under way in a loaded save take the current pace; finished, abandoned and method-switch sites are left alone', () => {
  const world = { sites: [
    { crewWeeks: 104.6, size: 2, weeks: 87 },                       // two toolworks levels started at the old pace
    { crewWeeks: 52.3, size: 1, weeks: 87, done: true },
    { crewWeeks: 52.3, size: 1, weeks: 87, abandoned: true },
    { crewWeeks: 0, size: 1, weeks: 1, retool: { b: 0 } },
  ] };
  repaceSites(world);
  assert.deepEqual(world.sites.map((x) => x.weeks), [buildWeeks(52.3), 87, 87, 1]);
  assert.equal(buildWeeks(52.3), 30, 'a toolworks level (V3 tooling workshop, 600) takes 30 weeks');
});
