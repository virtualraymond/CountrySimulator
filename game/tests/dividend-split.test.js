import { economyFixture } from './economy-fixture.js';
// Two money rules Raymond approved on 19 Dec 2026 (design/money-credit.md minting, design/ownership-investment.md
// "Where profit goes"): minting is treasury income without metal, and a private dividend splits as in Victoria 3
// (the owning profession's contribution to the investment pool, the rest to its households as income).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim } from '../core/tick.js';
import { dateOf } from '../core/state.js';
import { mintWeekly, mintingWeek } from '../core/fiscal/index.js';
import { labourParams } from '../core/labour/params.js';
import * as production from '../core/production.js';
import { split, gentryShare, contribution, payGovDividend, payDividend } from '../core/finance/dividends.js';
import { capitalistGrowth, capitalistJobs } from '../core/pop/professions.js';
import { HOLDER } from '../core/money.js';

test('founding workshops pay staff and only private expansions hire capitalists', async () => {
  const {tables} = await loadTables(['tables','aurelith'].map(d=>new URL('../data/'+d+'/',import.meta.url)));
  const w = createSim({tables,seed:'owners',startYear:1836}).world;
  const p = tables.professions.index.get('operatives'), q = tables.professions.index.get('hands');
  const n = w.states.nation[0], share = {type:HOLDER.OWNERS,id:n,lv:2};
  const b = {type:'toolworks',state:0,levels:2,foundingLevels:2,empP:[p,q],emp:[3,1],shares:[share]};
  w.buildings = [b];
  const dividend = () => split(w,tables,b.type,0,n,b);
  const jobs = () => capitalistJobs(w,tables)[0];
  close(jobs(),0,'no district');
  close(dividend().pool,.075,'machinists contribute 10% of their share');
  close(dividend().parts.find(([g])=>g===q)[1],.25,'laborers receive their share');
  b.levels++; share.lv++;
  close(jobs(),.05,'50 jobs in one new level');
  const {pool,parts,lost} = dividend();
  close(pool+lost+parts.reduce((sum,[,x])=>sum+x,0),1,'whole dividend');
  share.lv--; b.shares.push({type:HOLDER.TREASURY,id:n,lv:1});
  close(jobs(),0,'public expansion');
  share.lv++; b.shares.pop(); share.heldBy=n;
  close(jobs(),0,'bank collateral');
  assert.equal(capitalistGrowth(10,1,true),-2);
  assert.equal(capitalistGrowth(20,.5,false),3);
  assert.equal(capitalistGrowth(20,.5,true),15);
});

const ctxOf = (sim) => ({ world: sim.world, tables: sim.tables, rng: sim.rng, scratch: {}, date: dateOf(sim.world.week, sim.world.startYear),
  reason() {}, alert() {} });
const close = (a, b, msg) => assert.ok(Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(b)), `${msg}: ${a} vs ${b}`);

test('minting: the treasury gets its minting, but no vault gold, world gold stock or mined gold is made', async () => {
  const { tables, hash } = await loadTables([new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)]);
  const sim = createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 }), w = sim.world, nN = w.dims.nNations;
  assert.ok(w.fin?.on && w.continent?.bullion, 'banks on in the real start');
  const bu = w.continent.bullion, gold0 = Float64Array.from(w.banks.gold), stock0 = bu.goldStock, mined0 = bu.minedWeek;
  const tr0 = Float64Array.from(w.nations.treasury), dep0 = Float64Array.from(w.banks.deposits), made0 = w.flows.metalMade[0];
  const k = new Float64Array(nN);
  for (const n of w.states.nation) if (n >= 0) k[n]++;
  w.flows.mintWeek = new Float64Array(nN);
  mintWeekly(ctxOf(sim));
  assert.deepEqual(Array.from(w.banks.gold), Array.from(gold0), 'vault gold unchanged');
  assert.equal(bu.goldStock, stock0, 'world gold stock unchanged');
  assert.equal(bu.minedWeek, mined0, 'mined gold unchanged');
  assert.equal(w.flows.metalMade[0], made0, 'no metal made');
  for (let n = 0; n < nN; n++) {
    const v = mintingWeek(w, n, k[n]);
    close(w.nations.treasury[n] - tr0[n], v, `${tables.nations.rows[n].id}: treasury income`);
    close(w.banks.deposits[n] - dep0[n], v, `${tables.nations.rows[n].id}: a new deposit`);
    close(w.flows.mintWeek[n], v, 'booked for the budget screens');
  }
});

test('dividends: a Proprietors-owned building pays 30% into the owners\' pool and 70% to the Proprietors of its state; land splits by V3\'s ownership scores', async () => {
  const MAPS = new URL('../maps/', import.meta.url);
  const { tables: T5 } = await loadTables([new URL('testmodel/', MAPS), economyFixture('chain')]);
  const sim = createSim({ tables: T5, tablesHash: 'h', seed: '1', startYear: 1836 }), w = sim.world, H = w.households;
  const LP = labourParams(T5), nP = LP.nP;
  const b = w.buildings.findIndex((bd) => !bd.plot && bd.type === 'mill' && H.heads[bd.state * nP + LP.pr] > 0);
  assert.ok(b >= 0, 'a mill in a state with Proprietors');
  const bd = w.buildings[b], s = bd.state, n = w.states.nation[s], gP = s * nP + LP.pr;
  w.nations.econ[n] = 2;                          // Interventionism: V3 base contributions
  // only this building has anything to pay: every other building (plots too) has no cash and no sales this week
  for (const x of w.buildings) { x.cash = 0; Object.assign(x.acct, { revenue: 0, wages: 0, inputs: 0, revDues: 0 }); x.revE = 0; x.costE = 0; x.loanIds = []; }
  bd.cash = 1000;
  const pool0 = w.nations.ownersCash[n], cash0 = H.cash[gP], inc0 = H.incomeAcc[gP];
  production.settle(ctxOf(sim));
  assert.equal(bd.acct.dividend, 1000, 'the whole cash is paid out (no reserve wanted)');
  close(w.nations.ownersCash[n] - pool0, 300, 'pool: 30%');
  close(H.cash[gP] - cash0, 700, 'the state\'s Proprietors: 70%');
  close(H.incomeAcc[gP] - inc0, 700, 'booked as their income');
  close(w.flows.divHH[n], 700, 'income for the upper-band tax'); close(w.flows.divPool[n], 300, 'reinvested');
  // land (V3 manor houses vs financial districts): a farm is 2/3 Gentry, 1/3 Proprietors
  H.heads[s * nP + LP.ge] = Math.max(1, H.heads[s * nP + LP.ge]);   // Gentry live in the state
  const sp = split(w, T5, 'farm', s, n);
  close(sp.pool, (1 / 3) * 0.30 + (2 / 3) * 0.20, 'farm: pool share');
  const toGe = sp.parts.filter(([g]) => g % nP === LP.ge).reduce((t, [, x]) => t + x, 0);
  close(toGe, (2 / 3) * 0.80, 'farm: Gentry income');
  assert.equal(gentryShare('steelworks', 0), 0, 'works are the Proprietors\' under any law');
  close(contribution(false, 0), 0.15, 'Traditionalism halves the pool share (V3 efficiency -50%)');
  close(contribution(false, 1), 0.375, 'Laissez-Faire: Proprietors +25%');
});

test('government dividends and efficiency losses (V3; Raymond 19 Dec 2026): Interventionism reinvests half, the treasury gets a quarter, a quarter vanishes; Traditionalism loses half of a private contribution; Laissez-Faire creates a quarter more', async () => {
  const { tables, hash } = await loadTables([new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)]);
  const sim = createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 }), w = sim.world, ctx = ctxOf(sim);
  const b = w.buildings.findIndex((bd) => !bd.plot && !bd.closed && bd.type === 'steelworks') >= 0
    ? w.buildings.findIndex((bd) => !bd.plot && !bd.closed && bd.type === 'steelworks') : w.buildings.findIndex((bd) => !bd.plot && !bd.closed);
  const bd = w.buildings[b], n = w.states.nation[bd.state];
  bd.cash += 2000;
  const snap = () => ({ pool: w.nations.ownersCash[n], tr: w.nations.treasury[n], dep: w.banks.deposits[n], iss: w.banks.issued?.[n] ?? 0, cash: bd.cash });
  w.nations.econ[n] = 2;                                             // Interventionism
  let a = snap();
  payGovDividend(ctx, b, n, 1000);
  let z = snap();
  close(z.pool - a.pool, 500, 'reinvested 0.5'); close(z.tr - a.tr, 250, 'treasury: 0.5 x efficiency 0.5');
  close(a.dep - z.dep, 250, 'a quarter of the money is gone'); close(a.iss - z.iss, 250, 'and the base money behind it');
  w.nations.econ[n] = 1;                                             // Laissez-Faire: all reinvested
  a = snap(); payGovDividend(ctx, b, n, 1000); z = snap();
  close(z.pool - a.pool, 1000, 'Laissez-Faire reinvests it all');
  w.nations.econ[n] = 0;                                             // Traditionalism: a Proprietors' building
  bd.foundingLevels = 0;                                            // wholly funded by financial districts
  a = snap(); payDividend(ctx, b, n, 1000); z = snap();
  close(a.dep - z.dep, 150, 'half of the 30% contribution vanishes');
  close(z.pool - a.pool, 150, 'half reaches the pool');
  w.nations.econ[n] = 1;                                             // Laissez-Faire: +25% pool efficiency creates money
  a = snap(); payDividend(ctx, b, n, 1000); z = snap();
  close(z.pool - a.pool, 375, 'the pool gets 30% x 1.25');
  close(z.dep - a.dep, 75, 'the extra 7.5% is new money (private minting)'); close(z.iss - a.iss, 75, 'with its base money');
});
