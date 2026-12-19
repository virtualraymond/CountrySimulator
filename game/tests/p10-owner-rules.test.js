// Owner rules of 16 Dec 2026 in the warm-up tool (specs/P10-employment.md, top owner block): rule 1 capacity step by
// the type's return in the nation (tools/warmup.js capacityStep) and rule 4 stage A budgets (tools/stagea.js); the
// owner's decisions (a)-(c) of the same day: (a) no plot dues (plotFloor), (b) stage A bonds and the 1836 start debt
// (bonds.init), (c) the AI's state building projects under rules 1-2 (ai/works.js, investment.placeHold / staffCap).
// The game side is in tests/p3-investment.test.js (rules 1-2), tests/p4-labour.test.js (rule 3) and the
// scenarios/p10_rule_*.json files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { labourParams } from '../core/labour/params.js';
import { capacityStep, WARM, stageTables, limitOf } from '../tools/warmup.js';
import { stageAFiscal, stageAStages, STAGE_A } from '../tools/stagea.js';
import { LINE, N_LINE } from '../core/fiscal/consts.js';
import { plotFloor } from '../core/labour/market.js';
import { stapleGood } from '../core/labour/params.js';
import { candidates, placeHold, staffCap, INVEST } from '../core/finance/investment.js';

const TEST5 = [new URL('../maps/testmodel/', import.meta.url), new URL('../maps/test5/', import.meta.url)];
const SRC = [new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)];
const load = async () => (await loadTables(TEST5)).tables;
const loadSeed = async () => stageTables((await loadTables(SRC)).tables, 1);

/**
 * three buildings of one unlimited type in one nation of the seed (stage A tables), each with a 13-week profit ring
 * giving return rets[i] at cost 100 a level and month mean run runs[i]; every other building stays still.
 */
function setUp(tables, rets, runs) {
  const sim = createSim({ tables, seed: 'rules', startYear: 1836, finance: false, pop: false });
  const world = sim.world, LP = labourParams(tables), B = world.buildings.length;
  const by = new Map();
  world.buildings.forEach((bd, b) => {
    if (bd.plot || !(bd.capacity > 0) || limitOf(tables, bd) !== Infinity) return;
    const k = `${world.states.nation[bd.state]}|${bd.type}`;
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(b);
  });
  const mills = [...by.values()].find((l) => l.length >= 3).slice(0, 3);
  const type = world.buildings[mills[0]].type;
  const bs = { n13: new Float64Array(B), ring13: Array.from({ length: B }, () => new Float64Array(WARM.PROFIT_WEEKS)),
    runM: new Float64Array(B), wkM: new Float64Array(B).fill(4) };
  mills.forEach((b, i) => {
    const bd = world.buildings[b];
    bs.n13[b] = WARM.PROFIT_WEEKS;
    bs.ring13[b].fill(rets[i] * bd.capacity * 100 / 52);   // 52 x mean ÷ (K x 100) = rets[i]
    bs.runM[b] = 4 * runs[i];
  });
  const room = new Float64Array(world.dims.nStates * LP.nP).fill(WARM.ROOM_CAP);
  const dec = new Map();
  const D = (t) => { if (!dec.has(t)) dec.set(t, { up: 0, down: 0, lines: 0, own: 0, moth: 0, room: 0, limit: 0 }); return dec.get(t); };
  const moves = (bd, b = world.buildings.indexOf(bd)) => mills.includes(b);
  return { world, LP, bs, room, mills, D, dec, moves, type, cap0: mills.map((b) => world.buildings[b].capacity) };
}

test('owner rule 1 (warm-up): growth by the type\'s return in the nation, placed where the state\'s own return clears h_A; nothing shrinks', async () => {
  const tables = await loadSeed();
  const hA = 0.1;
  // a0 +0.3, a1 -0.2, a2 +0.3 -> nation ret > hA: a0 and a2 grow, a1 (its state's own return -0.2) keeps its size
  // (investment audit answer of 16 Dec 2026: the state's own return replaced the sells gate; the run is not read)
  const X = setUp(tables, [0.3, -0.2, 0.3], [1, 0.5, 1]);
  const K = X.cap0, tot = K[0] + K[1] + K[2];
  const retN = (0.3 * K[0] - 0.2 * K[1] + 0.3 * K[2]) / tot;
  const ret = capacityStep(X.world, tables, X.LP, X.bs, X.room, () => 100, hA, X.moves, X.D);
  const n = X.world.states.nation[X.world.buildings[X.mills[0]].state];
  assert.ok(Math.abs(ret.get(`${n}|${X.type}`) - retN) < 1e-12);
  const g = Math.min(WARM.GROW_MAX, WARM.GROW_K * (retN - hA));
  const share = Math.min(WARM.ROOM_CAP, g * tot / (K[0] + K[2]));
  const cap = X.mills.map((b) => X.world.buildings[b].capacity);
  assert.ok(Math.abs(cap[0] - K[0] * (1 + share)) < 1e-9, `a0 ${cap[0]}`);
  assert.equal(cap[1], K[1]);                                    // the mill losing where it stands holds its size
  assert.ok(Math.abs(cap[2] - K[2] * (1 + share)) < 1e-9, `a2 ${cap[2]}`);
  assert.equal(X.dec.get(X.type).down, 0);
  assert.ok(X.dec.get(X.type).own > 0);                           // a1's share held back by its state's own return
  // nation return under the hurdle: no building moves, the profitable one included (no shrink by the step)
  const Y = setUp(tables, [0.15, -0.3, -0.3], [1, 1, 1]);
  capacityStep(Y.world, tables, Y.LP, Y.bs, Y.room, () => 100, hA, Y.moves, Y.D);
  assert.deepEqual(Y.mills.map((b) => Y.world.buildings[b].capacity), Y.cap0);
});

test('owner rule 4 (warm-up): stage A runs the budgets (fiscal on, works off), the other money stages off', async () => {
  const tables = await load();
  const sim = createSim({ tables, seed: 'rules', startYear: 1836, finance: false, pop: false });
  const w = sim.world;
  stageAFiscal(w, tables);
  // the AI desks run the budget (Q7: auto off); the works programme off by its line level
  assert.ok(w.fiscal && w.fiscal.works.every((x) => x === 0) && w.fiscal.auto.every((x) => x === 0));   // owner Q7: AI-run budgets (auto off)
  for (let n = 0; n < w.dims.nNations; n++) assert.equal(w.fiscal.level[n * N_LINE + LINE.WORKS], 0);
  assert.equal(w.households.adults[0], w.households.pop[0]);       // head tax base: the people.js stand-in
  const stages = stageAStages();
  for (const id of STAGE_A.NO_STAGES) assert.ok(stages.find((s) => s.id === id), id);
  for (let k = 0; k < 4; k++) runWeek(sim, { stages });
  let tax = 0;
  for (let i = 0; i < w.fiscal.revTotal.length; i++) tax += w.fiscal.revTotal[i];
  assert.ok(tax > 0);
  assert.ok(!w.fin);
});

test('owner decision (b): stage A borrows with bonds (real bond rules, owners\' pool buys, no banks); 1836 start debt loads', async () => {
  const tables = await load();
  const sim = createSim({ tables, seed: 'rules', startYear: 1836, finance: false, pop: false });
  const w = sim.world, nat = w.nations;
  stageAFiscal(w, tables);
  // a deficit: the treasury 1000 under 0 before the finance stage; the owners' pool buys up to 15% of its cash
  nat.ownersCash[0] = 100000; nat.treasury[0] = -1000;
  const own0 = nat.ownersCash[0];
  runWeek(sim, { stages: stageAStages() });
  assert.ok(nat.debt[0] >= 1000, `debt ${nat.debt[0]}`);
  assert.ok(nat.treasury[0] >= -1e-9, `treasury ${nat.treasury[0]}`);
  const b = w.credit.bonds.find((x) => x.issuer === 0);
  assert.ok(b && b.holderType === 'owners' && b.kind === '10y' && b.purpose === 'deficit' && b.rate > 0);
  assert.ok(nat.ownersCash[0] < own0);                             // paid by the owners (money: scenario p10_rule_fiscal_warmup's ledger)
  // the start debt: one owners-held 10-year bond from the startNations row (bonds.init)
  const t2 = { ...tables, startNations: { rows: [{ id: tables.nations.rows[1].id, debt: 5000, debtRate: 0.06, debtWeeks: 100 }] } };
  const w2 = createSim({ tables: t2, seed: 'rules', startYear: 1836 }).world;
  assert.equal(w2.nations.debt[1], 5000);
  const sb = w2.credit.bonds.filter((x) => x.issuer === 1);
  assert.equal(sb.length, 1);
  assert.deepEqual([sb[0].face, sb[0].rate, sb[0].holderType, sb[0].start + sb[0].term], [5000, 0.06, 'owners', w2.week + 100]);
});

test('DEPEASANTING s.5: the plot floor is the yield net of dues at the local price (land reform steps)', async () => {
  const tables = await load();
  const w = createSim({ tables, seed: 'rules', startYear: 1836, finance: false, pop: false }).world;
  const LP = labourParams(tables), g = stapleGood(tables, LP), s = 0, nG = w.dims.nGoods;
  const want = w.labour.plotYield[s] * w.states.fertility[s] * w.mods.output[s * nG + g] * w.markets.price[s * nG + g];
  const dues = [0.25, 0.15, 0, 0];                                  // serfdom / tenant farmers / commercialized agriculture / homesteading
  for (const lt of [0, 1, 2, 3]) {
    w.nations.landReform[w.states.nation[s]] = lt;
    const x = want * (1 - dues[lt]);
    assert.ok(Math.abs(plotFloor(w, tables, s) - x) <= 1e-12 * Math.max(1, x), `land reform ${lt}`);
  }
});

test('owner decision (c): the AI\'s state building projects follow the private investment rules (full map, half a year)', async () => {
  const { tables, hash } = await loadTables(SRC);
  const sim = createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 });
  const ai = sim.world.ai;
  for (let n = 0; n < ai.isAI.length; n++) ai.isAI[n] = 1;
  // The run 5 start (WARMUP-REPORT, 16 Dec 2026) freezes the state works line at 0 in most nations, so the line is held
  // at least 1 here: the test checks that the AI's builds follow the private rules, not whether a budget funds them.
  const F = sim.world.fiscal;
  let built = 0;
  for (let w = 0; w < 26; w++) {
    for (let n = 0; n < ai.isAI.length; n++) F.level[n * N_LINE + LINE.STATE_WORKS] = Math.max(1, F.level[n * N_LINE + LINE.STATE_WORKS]);
    const wk = runWeek(sim, {});
    for (const c of sim.inbox) {                                    // AI commands issued this week (applied next week)
      if (c.kind !== 'state_build' || c.args.leg !== undefined || c.args.type === 'construction' || c.args.freight) continue;
      if (sim.world.ai.recent[tables.nations.index.get(c.nation)]?.some((r) => r.target?.id === c.args.type && r.target?.state === c.args.state && r.because?.some((b) => b.factor === 'bureaucracy_short'))) continue;   // a Government offices build for a Bureaucracy shortfall (gaps.js worksBureaucracy, V3 AI), not a private-rule project   // freight carriers for a shortfall too (gaps.worksFreight, 17 Dec 2026)   // the construction sector is the state's own (gaps.worksConstruction), not a private-rule project   // freight carriers for a shortfall too (gaps.worksFreight, 17 Dec 2026)   // the construction sector is the state's own (gaps.worksConstruction), not a private-rule project
      built++;
      const ctx = { world: sim.world, tables, rng: sim.rng, date: {}, scratch: wk.scratch, reason() {}, alert() {} };   // the week's hiring requests (staff count, 17 Dec 2026)
      const n = tables.nations.index.get(c.nation), s = tables.states.index.get(c.args.state);
      sim.world.week -= 1;                                            // the AI chose in stage 10, before the week counter moved on
      const cand = candidates(ctx, n).find((x) => x.state === s && x.type === c.args.type);
      sim.world.week += 1;
      assert.ok(cand, `${c.args.state} ${c.args.type}: a candidate`);
      assert.equal(placeHold(cand), null, `${c.args.state} ${c.args.type}: ${placeHold(cand)}`);
      assert.ok(c.args.size >= INVEST.MIN_SIZE && c.args.size <= staffCap(cand, Infinity) + 1e-9, `${c.args.type} size ${c.args.size}`);
    }
  }
  assert.ok(built > 0, 'the AI started state building projects');
});
