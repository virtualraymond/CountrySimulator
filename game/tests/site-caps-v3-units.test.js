// Victoria 3's site caps in our units (Raymond, 18 Dec 2026; ownership-investment.md, buildings-construction.md):
// V3 opens 1 + 0.05 x construction a week of production (and of government) constructions, and 0.05 = 1 / 20, the most one
// V3 project may take a week at the start (base 10 + urbanization 10): the open projects can use every point. Here a site
// takes at most SITE_RATE = 20 V3 construction a week in our points, so both caps are 1 + points / SITE_RATE.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { INVEST, buildWeeks, crewPerUnit, repaceSites, sitePlan } from '../core/finance/investment.js';
import { SECTOR } from '../core/ai/gaps.js';

const G = (p) => new URL(`../${p}`, import.meta.url);

test('both caps let the open sites use what the sector makes, as in Victoria 3', () => {
  assert.equal(INVEST.SITES_BASE, 1);
  assert.ok(Math.abs(INVEST.SITES_PER_CP * INVEST.SITE_RATE - 1) < 1e-12,
    'points the capped sites take a week = points made, as V3 0.05 x 20 = 1');
  assert.equal(SECTOR.GOV_BASE, 1);
  assert.equal(SECTOR.GOV_PER_CP, INVEST.SITES_PER_CP, 'the government cap uses the same units');
  // 30 points support one additional whole project.
  assert.equal(Math.floor(INVEST.SITES_BASE + INVEST.SITES_PER_CP * 30), 2);
  assert.ok(Math.abs(INVEST.SITE_RATE - 20) < 1e-12, 'a site takes at most 20 V3 construction a week');
});

test('SITE_RATE is the most a site of every building type takes a week, and what a build of 10 weeks or more takes', async () => {
  const { tables } = await loadTables([G('data/tables/'), G('data/aurelith/')]);
  const tiers = { very_low: 100, low: 200, medium: 400, high: 600, very_high: 800, construction_sector: 25 };
  for (const row of tables.buildings.rows) {
    const cw = crewPerUnit(row);
    if (!(cw > 0)) continue;
    if (row.build.v3) assert.equal(cw, tiers[row.build.v3.split(' ')[1]], row.id);
    else assert.ok(Object.values(tiers).includes(cw), row.id);
    const rate = cw / buildWeeks(cw);
    assert.ok(rate <= INVEST.SITE_RATE * 1.01, `${row.id}: ${rate.toFixed(2)} points a week, over V3's cap`);
    if (buildWeeks(cw) >= 10) assert.ok(rate >= INVEST.SITE_RATE * 0.9, `${row.id}: ${rate.toFixed(2)} points a week`);
  }
});

test('sites under way in a loaded save take the current pace; finished, abandoned and method-switch sites are left alone', async () => {
  const { tables } = await loadTables([G('data/tables/'), G('data/aurelith/')]);
  const world = { sites: [
    { type: 'toolworks', workDone: 26.15, crewWeeks: 104.6, size: 2, weeks: 87 },                       // two toolworks levels started at the old pace
    { crewWeeks: 52.3, size: 1, weeks: 87, done: true },
    { crewWeeks: 52.3, size: 1, weeks: 87, abandoned: true },
    { crewWeeks: 0, size: 1, weeks: 1, retool: { b: 0 } },
  ] };
  repaceSites(world, tables);
  assert.equal(world.sites[0].workDone, 300);
  assert.equal(world.sites[0].crewWeeks, 1200);
  assert.deepEqual(world.sites.map((x) => x.weeks), [60, 87, 87, 1]);
  assert.equal(buildWeeks(600), 30, 'a toolworks level (V3 tooling workshop, 600) takes 30 weeks');
});

test('a construction sector takes 20 then 5 points', () => {
  const site = { crewWeeks: 25, workDone: 0 };
  assert.equal(sitePlan({}, {}, site), 20);
  site.workDone = 20;
  assert.equal(sitePlan({}, {}, site), 5);
});

test('Victoria 3 sector outputs and the four increases to weekly project progress', async () => {
  const { tables } = await loadTables([G('data/tables/'), G('data/aurelith/')]);
  const methods = tables.methods.rows.filter(row => row.building === 'construction');
  assert.deepEqual(methods.map(row => row.outputs[0].qty * 12 / 52), [2, 5, 10, 15]);
  const tech = new Uint8Array(tables.techs.rows.length);
  const world = { nations: { tech }, states: { nation: [0] } };
  const site = { state: 0, crewWeeks: 800, workDone: 0 };
  let rate = 20;
  for (const id of ['S-AD8', 'S-HE5', 'P-14', 'T-12']) {
    tech[tables.techs.index.get(id)] = 1;
    rate += 5;
    assert.equal(sitePlan(world, tables, site), rate);
    assert.equal(sitePlan(world, tables, { ...site, matFill: 0 }), rate / 2);
  }
});

test('under a construction penalty a site still finishes: its last order covers what is left after the penalty', () => {
  // V3 state_construction_mult scales the weekly progress; an order of only what is left left a sliver every week (0 points, 1 week, for ever)
  const world = { states: { nation: [0] }, politics: { buildMult: [0.5] } };
  const site = { state: 0, crewWeeks: 25, workDone: 24 };
  assert.equal(sitePlan(world, {}, site), 2, 'one point left at half speed orders two');
  assert.equal(sitePlan(world, {}, { ...site, workDone: 0 }), 20, 'the weekly rate still caps the order');
});
