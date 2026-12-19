// Victoria 3's site caps in our units (Raymond, 18 Dec 2026; ownership-investment.md, buildings-construction.md):
// V3 opens 1 + 0.05 x construction a week of production (and of government) constructions, and 0.05 = 1 / 20, the most one
// V3 project may take a week at the start (base 10 + urbanization 10): the open projects can use every point. Here a site
// takes about SITE_RATE points a week, so both caps are 1 + points / SITE_RATE.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { INVEST, buildWeeks, crewPerUnit } from '../core/finance/investment.js';
import { SECTOR } from '../core/ai/gaps.js';

const G = (p) => new URL(`../${p}`, import.meta.url);

test('both caps let the open sites use what the sector makes, as in Victoria 3', () => {
  assert.equal(INVEST.SITES_BASE, 1);
  assert.ok(Math.abs(INVEST.SITES_PER_CP * INVEST.SITE_RATE - INVEST.V3_PER_CP * INVEST.V3_PROJECT_MAX) < 1e-12,
    'points the capped sites take a week = points made, as V3 0.05 x 20 = 1');
  assert.equal(SECTOR.GOV_BASE, 1);
  assert.equal(SECTOR.GOV_PER_CP, INVEST.SITES_PER_CP, 'the government cap uses the same units');
  // 30 points a week: V3 would open 1 + 0.05 x 30 x (20 / 0.6) project-equivalents; here 51 sites
  assert.equal(Math.floor(INVEST.SITES_BASE + INVEST.SITES_PER_CP * 30), 51);
});

test('SITE_RATE is what a site of every building type takes a week', async () => {
  const { tables } = await loadTables([G('data/tables/'), G('data/aurelith/')]);
  for (const row of tables.buildings.rows) {
    const cw = crewPerUnit(row);
    if (!(cw > 0)) continue;
    const rate = cw / buildWeeks(cw);
    assert.ok(Math.abs(rate - INVEST.SITE_RATE) <= 0.15, `${row.id}: ${rate.toFixed(2)} points a week`);
  }
});
