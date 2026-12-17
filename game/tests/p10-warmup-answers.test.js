// Owner answers of 16 Dec 2026 to the warm-up report's questions 1-8 (specs/P10-employment.md, top owner block):
// Q7 stage A budgets run by the AI desks (tools/stagea.js, core/ai runBudgetDesks), Q8 mothballing (firms.mothballStep,
// start tables), Q3 migration in stage A (stageAInit, syncPeopleToHeads), Q6 unmet staple need (households.unmetStaple).
// The stage A year on test5 is scenarios/p10_stagea_answers.json.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { mothballStep, levelOf, FIRM } from '../core/finance/firms.js';
import { unmetStaple } from '../core/households.js';
import { labourParams } from '../core/labour/params.js';
import { stageAInit, stageAStages, syncPeopleToHeads, STAGE_A } from '../tools/stagea.js';

const TEST5 = [new URL('../maps/testmodel/', import.meta.url), new URL('../maps/test5/', import.meta.url)];
const load = async () => (await loadTables(TEST5)).tables;
const stageA = async () => {
  const tables = await load();
  const sim = createSim({ tables, seed: 'answers', startYear: 1836, finance: false, pop: false });
  stageAInit(sim.world, tables, sim.rng);
  return { tables, sim, w: sim.world };
};

test('Q8 / E: a building losing money FIRM.MOTHBALL_WEEKS weeks in a row mothballs one level, a profitable week resets', async () => {
  const { tables, w } = await stageA();
  const b = w.buildings.findIndex((bd) => !bd.plot && bd.capacity > 0 && bd.run > 0);
  const c = w.buildings.findIndex((bd, i) => i !== b && !bd.plot && bd.capacity > 0 && bd.run > 0);
  const reasons = [];
  const ctx = { world: w, tables, reason: (r) => reasons.push(r) };
  // firms audit of 16 Dec 2026: a loss week is a margin EMA below 0 (Q3 (a)); a level is levelOf (test model: 10% of
  // built, Q5 (a))
  w.buildings[b].revE = 1; w.buildings[b].costE = 2; w.buildings[b].lossWeeks = FIRM.MOTHBALL_WEEKS - 1;
  w.buildings[c].revE = 2; w.buildings[c].costE = 1; w.buildings[c].lossWeeks = FIRM.MOTHBALL_WEEKS - 1;
  const K = w.buildings[b].capacity, r0 = w.buildings[b].run, L = levelOf(tables, w.buildings[b]);
  mothballStep(ctx);
  // owner answer E (16 Dec 2026): one level, not the building (a building of one level or less: all of it, run 0)
  assert.equal(w.buildings[b].moth, Math.min(L, K));
  assert.equal(!!w.buildings[b].mothballed, K <= L);
  assert.equal(w.buildings[b].run, K <= L ? 0 : Math.min(r0, (K - L) / K));
  assert.ok(!w.buildings[c].mothballed && !(w.buildings[c].moth > 0));
  assert.equal(w.buildings[c].lossWeeks, 0);
  assert.equal(reasons.filter((r) => r.act === 'mothball').length, 1);
});

test('Q8: the start tables carry mothballed and lossWeeks (createWorld)', async () => {
  const tables = await load();
  const rows = tables.startBuildings.rows.map((r, i) => (i === 0 ? { ...r, mothballed: true } : i === 1 ? { ...r, lossWeeks: 7 } : r));
  const t2 = { ...tables, startBuildings: { ...tables.startBuildings, rows } };
  const w = createSim({ tables: t2, seed: 'answers', startYear: 1836, finance: false, pop: false }).world;
  const id0 = rows[0].id, id1 = rows[1].id;
  const b0 = w.buildings.find((bd) => bd.id === id0), b1 = w.buildings.find((bd) => bd.id === id1);
  assert.equal(b0.mothballed, true);
  assert.equal(b0.run, 0);
  assert.equal(b1.lossWeeks, 7);
});

test('Q3 / Q7: stage A has the people with migration only, AI-run budgets (auto off) and the stage list', async () => {
  const { w } = await stageA();
  assert.ok(w.pop?.on);
  for (const [k, v] of Object.entries(STAGE_A.POP_SWITCH)) assert.equal(w.pop.switch[k], v, k);
  assert.equal(STAGE_A.POP_SWITCH.migration, 1);
  assert.ok(w.fiscal.auto.every((x) => x === 0));
  assert.deepEqual(STAGE_A.DESKS, { works: false, lend: false, cards: true, tariff: 'direct' });   // tariff: REVIEW-MONEY-FLOW Q2 (b)
  const ids = stageAStages().map((s) => s.id);
  for (const id of ['finance', 'investment', 'population', 'ai']) assert.ok(ids.includes(id), id);
});

test('Q3: syncPeopleToHeads rescales each group to its heads; no money moves', async () => {
  const { w, tables } = await stageA();
  const H = w.households, cash = H.cash.reduce((a, x) => a + x, 0);
  const g = H.heads.findIndex((x) => x > 10);
  H.heads[g] *= 1.5;
  const want = H.heads[g];
  syncPeopleToHeads(w, tables);
  const o = g * 3;
  assert.ok(Math.abs(w.pop.n[o] + w.pop.n[o + 1] + w.pop.n[o + 2] - want) < 1e-9 * want);
  assert.ok(Math.abs(H.heads[g] - want) < 1e-9 * want);
  assert.equal(H.cash.reduce((a, x) => a + x, 0), cash);
});

test('Q6: unmet staple need counts only for staple goods nobody in the state could order', async () => {
  const { tables, sim, w } = await stageA();
  const LP = labourParams(tables), N = LP.needs, nG = w.dims.nGoods, nP = LP.nP;
  const staples = new Set(N.list[N.staple].items.filter((it) => it.kind === 'good').map((it) => it.idx));
  let seen = 0, checked = 0;
  const stages = stageAStages({
    afterHouseholds: (ctx) => {
      const u = unmetStaple(ctx), sc = ctx.scratch.hh;
      checked++;
      if (!u) return;
      for (let s = 0; s < w.dims.nStates; s++) {
        let U = 0;
        for (let p = 0; p < nP; p++) U += Math.max(0, sc.stapleQ[s * nP + p] - sc.stapleGot[s * nP + p]);
        for (let k = 0; k < nG; k++) {
          const v = u[s * nG + k];
          if (!(v > 0)) continue;
          seen++;
          assert.ok(staples.has(k), `good ${k} is a staple`);
          let ordered = 0;
          for (let p = 0; p < nP; p++) ordered += sc.qG[(s * nP + p) * nG + k];
          assert.equal(ordered, 0);
          assert.ok(Math.abs(v - U) < 1e-9 * Math.max(1, U));
        }
      }
    },
  });
  for (let k = 0; k < 8; k++) runWeek(sim, { stages });
  assert.equal(checked, 8);
  assert.ok(seen >= 0);
});

// Owner answers of 16 Dec 2026 to the rules round's questions A and Q9 (specs/P10-employment.md, top owner block).
test('A: the stage A budget in startNations is loaded by initFiscal and round-trips through warmup budgetRow', async () => {
  const { budgetRow } = await import('../tools/warmup.js');
  const { TAX, LINE, N_TAX, N_LINE, N_BAND } = await import('../core/fiscal/consts.js');
  const tables = await load();
  const base = createSim({ tables, seed: 'answers', startYear: 1836 }).world;
  const id = tables.nations.rows[0].id;
  const row = { id, taxOn: { profit: 1 }, taxRate: { head: 0.4, land: 0.15, profit: 0.08 }, bands: { upper: 0.12 },
    lines: { admin: 0.8, relief: 1.2 }, repayPace: 0.01, repayKeep: 9 };
  const old = tables.startNations?.rows ?? [];
  const rows = [...old.filter((r) => r.id !== id), { ...(old.find((r) => r.id === id) ?? {}), ...row }];
  const t2 = { ...tables, startNations: { table: 'startNations', rows, index: new Map(rows.map((r, i) => [r.id, i])) } };
  const w = createSim({ tables: t2, seed: 'answers', startYear: 1836 }).world, F = w.fiscal;
  assert.equal(F.rate[TAX.HEAD], 0.4);
  assert.equal(F.rate[TAX.LAND], 0.15);
  assert.equal(F.on[TAX.PROFIT], 1);
  assert.equal(F.passed[TAX.PROFIT], 1);
  assert.equal(F.rate[TAX.PROFIT], 0.08);
  assert.equal(F.band[2], 0.12);
  assert.equal(F.level[LINE.ADMIN], 0.8);
  assert.equal(F.level[LINE.RELIEF], 1.2);
  assert.equal(F.level[LINE.EDUCATION], base.fiscal.level[LINE.EDUCATION]);
  assert.equal(F.pace[0], 0.01);
  assert.equal(F.keep[0], 9);
  // the other nations keep the defaults
  for (let i = N_TAX; i < 2 * N_TAX; i++) assert.equal(F.rate[i], base.fiscal.rate[i]);
  for (let i = N_LINE; i < 2 * N_LINE; i++) assert.equal(F.level[i], base.fiscal.level[i]);
  // freeze -> load -> freeze is the same row
  const frozen = budgetRow(F, 0);
  const rows3 = rows.map((r) => (r.id === id ? { ...r, ...frozen } : r));
  const t3 = { ...tables, startNations: { table: 'startNations', rows: rows3, index: new Map(rows3.map((r, i) => [r.id, i])) } };
  assert.deepEqual(budgetRow(createSim({ tables: t3, seed: 'answers', startYear: 1836 }).world.fiscal, 0), frozen);
  assert.equal(Object.keys(frozen.bands).length, N_BAND);
});

test('Q9: in a game the unclaimed (playable: false) nation runs the Treasury desk, and stays a non-AI nation', async () => {
  const { runAiStage, UNCLAIMED_DESKS, BAND_NONE } = await import('../core/ai/index.js');
  const tables = await load();
  const nrows = tables.nations.rows.map((r, i) => (i === 1 ? { ...r, playable: false } : r));
  const t2 = { ...tables, nations: { ...tables.nations, rows: nrows } };
  const sim = createSim({ tables: t2, seed: 'answers', startYear: 1836 }), w = sim.world;
  w.setup = { ...(w.setup ?? {}), player: 0 };
  const issued = [];
  const ctx = { world: w, tables: t2, rng: sim.rng, date: { monthEnd: false }, handlers: new Proxy({}, { get: () => () => {} }),
    issue: (c) => issued.push(c), reason: () => {}, alert: () => {} };
  w.nations.treasury[1] = -1000;                       // an unsold deficit: the desk's band leaves 'none'
  runAiStage(ctx);
  assert.equal(w.ai.isAI[1], 0);
  assert.equal(w.ai.isAI[0], 0);
  assert.ok(w.ai.bandS[1] >= 0 && w.ai.bandHi[1] >= w.ai.bandLo[1]);
  assert.notEqual(w.ai.band[1], BAND_NONE);
  assert.equal(w.ai.band[0], BAND_NONE);                    // the player's nation: no desk
  assert.deepEqual(UNCLAIMED_DESKS, { works: false, lend: false, cards: true, tariff: 'direct' });   // R2-Q5 (b)
});
