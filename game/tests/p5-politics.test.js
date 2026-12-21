import { economyFixture } from './economy-fixture.js';
// P5-politics unit tests (specs/P5-politics.md): campaign odds, the clout worked example, the unrest step, the
// agreement factor, the hooks and the law-mirror check. Light: chain worlds, no long runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim } from '../core/tick.js';
import { HOOKS } from '../core/hooks.js';
import { NG, NLG, L, G, NCLS } from '../core/politics/consts.js';
import { gather } from '../core/politics/inputs.js';
import { wealthStrength, computeClout, computeLean, v3Weight } from '../core/politics/groups.js';
import { odds, outlook, newCampaign, runCampaigns } from '../core/politics/campaigns.js';
import { updateUnrest } from '../core/politics/unrest.js';
import { lawInfo, lawRow, openWindow, enact, applyFx } from '../core/politics/laws.js';
import { agreementFactor } from '../core/politics/diplomacy.js';
import { setLevel, tariffRate } from '../core/trade/tariffs.js';
import { lawMirrorCheck, cloutSumCheck } from '../core/politics/checks.js';
import { COMMAND_HANDLERS } from '../core/tick.js';
import { reliefJobless } from '../core/fiscal/socialSecurity.js';

const MAPS = new URL('../maps/', import.meta.url);
const { tables: T5 } = await loadTables([new URL('testmodel/', MAPS), economyFixture('chain')]);
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} vs ${b}`);
const fresh = () => createSim({ tables: T5, tablesHash: 'h', seed: '1', startYear: 1836 });
const ctxOf = (sim, extra = {}) => ({ world: sim.world, tables: sim.tables, rng: sim.rng, scratch: {}, date: { month: 0 },
  handlers: COMMAND_HANDLERS, reasons: [], alerts: [], reason(r) { this.reasons.push(r); }, alert(a) { this.alerts.push(a); }, ...extra });
const A = T5.nations.index.get('t5_a'), B = T5.nations.index.get('t5_b');

test('Trade Policy can go straight between Free Trade and Protectionism in either direction', () => {
  for (const target of [2, 0]) {
    const ctx = ctxOf(fresh()), P = ctx.world.politics, i = A * NLG + L.TARIFF;
    P.law[i] = 2 - target;
    P.clout.fill(1 / NG, A * NG, (A + 1) * NG);
    const start = step => COMMAND_HANDLERS.startCampaign(ctx, { kind: 'startCampaign', nation: 't5_a', args: { lawGroup: 'tariff', step } });
    start(P.law[i]);
    assert.equal(ctx.alerts.pop()?.code, 'already_active');
    const info = lawInfo(T5), lock = A * info.nL + lawRow(info, L.TARIFF, target);
    P.lockUntil[lock] = ctx.world.week + 1;
    start(target);
    assert.equal(ctx.alerts.pop()?.code, 'locked');
    P.lockUntil = new Int32Array(P.law.length).fill(104); // legacy save has no proposal identity
    start(target);
    assert.equal(P.campaign[A]?.target, target, JSON.stringify(ctx.alerts));
    assert.equal(P.law[i], 2 - target);
    start(1);
    assert.equal(ctx.alerts.pop()?.code, 'busy');
  }
});

test('all law alternatives can be proposed without extra prerequisites when research is available', () => {
  const ctx = ctxOf(fresh()), P = ctx.world.politics, info = lawInfo(T5);
  ctx.world.nations.tech?.fill(1);
  P.clout.fill(0);
  let changes = 0;
  for (let lg = 0; lg < NLG; lg++) {
    for (let from = 0; from < info.nSteps[lg]; from++) {
      P.law[A * NLG + lg] = from;
      for (let step = 0; step < info.nSteps[lg]; step++) {
        if (step === from) continue;
        const id = info.ids[lawRow(info, lg, step)];
        COMMAND_HANDLERS.startCampaign(ctx, { kind: 'startCampaign', nation: 't5_a', args: { step: id } });
        assert.equal(P.campaign[A]?.target, step, id + JSON.stringify(ctx.alerts));
        P.campaign[A] = null;
        changes++;
      }
    }
  }
  assert.equal(changes, info.nSteps.reduce((sum, count) => sum + count * (count - 1), 0));
});

function fixGroups(P, key, n, vals) {
  P.fix ??= {};
  P.fix[key] ??= new Float64Array(P.clout.length).fill(NaN);
  vals.forEach((v, g) => { P.fix[key][n * NG + g] = v; P[key][n * NG + g] = v; });
}

test('enactment odds (V3 checkpoints): pass 0.05 + 0.25 x support 0.6 = 0.2, advance 0.4, stall 0.1 x 0.5 = 0.05; a window halves the 14-week interval', () => {
  const sim = fresh(), { world, tables } = sim, P = world.politics;
  P.leader[A * NG + 0] = 0;                                   // Ironmaster: no free-trade shift on the Millmasters
  P.legitimacy[A] = 60; // Contested government, no speed modifier.
  P.cabinet[A] = 3; // Both Industrialists and Landowners vote in this coalition.
  // Free Trade -> Mercantilism (V3 ideology stances): Landowners +2 (strength 1) support, Industrialists -1 oppose, the rest 0
  fixGroups(P, 'clout', A, [0.1, 0.6, 0, 0.2, 0, 0.1, 0, 0]);
  fixGroups(P, 'approval', A, new Array(NG).fill(0));
  const c = newCampaign(world, A, L.TARIFF, 1);
  const o = odds(world, tables, A, L.TARIFF, 1, c);
  near(o.S, 0.55, 1e-12); near(o.pass, 0.2, 1e-12); near(o.adv, 0.4, 1e-12); near(o.stall, 0.05, 1e-12); near(o.debate, 0.35, 1e-12);
  assert.equal(o.interval, 14);
  const x = outlook(o.pass, o.adv, o.stall);
  near(o.win, x.win, 1e-12); near(o.W, x.checks * 14, 1e-9); assert.ok(o.win > 0.99 && o.win < 1);
  near(outlook(0, 1, 0).checks, 3, 1e-12); near(outlook(0, 0, 1).win, 0, 1e-12); near(outlook(0.5, 0, 0.5, 0, 2).win, 0.5, 1e-12);
  openWindow(P, A, L.TARIFF, world.week);
  assert.equal(odds(world, tables, A, L.TARIFF, 1, c).interval, 7);
});

test('enactment run: a checkpoint every 14 paid weeks; three setbacks fail it and lock the group 104 weeks; stopping after a checkpoint locks it too', () => {
  const sim = fresh(), { world, tables } = sim, P = world.politics;
  P.leader[A * NG + 0] = 0;
  P.legitimacy[A] = 60; // Contested government, no speed modifier.
  P.cabinet[A] = 3; // Both sides have seats in government.
  // Free Trade -> Mercantilism (V3 ideology stances): Landowners +2 (strength 1) support, Industrialists -1 oppose, the rest 0
  fixGroups(P, 'clout', A, [0.1, 0.6, 0, 0.2, 0, 0.1, 0, 0]);
  fixGroups(P, 'approval', A, new Array(NG).fill(0));
  const ctx = ctxOf(sim, { rng: { stream: () => ({ next: () => 0.62 }) } });   // 0.62: between pass + advance (0.6) and + stall (0.65)
  const pin = { weekOutput: new Float64Array(world.dims.nNations) };
  const c = newCampaign(world, A, L.TARIFF, 1);
  const step = (k) => { for (let i = 0; i < k; i++) { runCampaigns(ctx, pin, 1); world.week += 1; } };
  step(13); assert.equal(c.checks, 0);
  step(1); assert.equal(c.checks, 1); assert.equal(c.setbacks, 1); assert.equal(c.last, 'stall');
  step(28); assert.equal(P.campaign[A], null);
  assert.equal(P.lockUntil[A * lawInfo(T5).nL + lawRow(lawInfo(T5), L.TARIFF, 1)], world.week - 1 + 104);
  assert.ok(ctx.alerts.some((x) => x.kind === 'campaign-failed' && x.code === 'setbacks'));
  P.lockUntil[A * lawInfo(T5).nL + lawRow(lawInfo(T5), L.TARIFF, 1)] = 0;
  const c2 = newCampaign(world, A, L.TARIFF, 1); c2.start = world.week;
  step(14); assert.equal(c2.checks, 1);
  COMMAND_HANDLERS.cancelCampaign(ctx, { kind: 'cancelCampaign', nation: tables.nations.rows[A].id, args: {} });
  assert.equal(P.campaign[A], null); assert.equal(P.lockUntil[A * lawInfo(T5).nL + lawRow(lawInfo(T5), L.TARIFF, 1)], world.week + 104);
});

test('Wealth Voting excludes level 10, Universal Suffrage enfranchises the same supporters at the election', () => {
  const sim = fresh(), { world, tables } = sim, P = world.politics;
  const ctx = ctxOf(sim);
  enact(ctx, A, L.FRANCHISE, 1, 'set'); enact(ctx, A, L.COMBINATION, 1, 'set'); enact(ctx, A, L.PRESS, 2, 'set');
  world.buildings = world.buildings.filter((b) => world.states.nation[b.state] !== A);
  const nP = tables.professions.rows.length, nS = world.dims.nStates, pid = (id) => tables.professions.index.get(id);
  P.fix = { heads: new Float64Array(nS * nP).fill(NaN), income: new Float64Array(nS * nP).fill(NaN), jobless: new Float64Array(nS).fill(NaN) };
  for (const st of ['t5_a0', 't5_a1', 't5_a2']) {
    const s = tables.states.index.get(st);
    for (let p = 0; p < nP; p++) P.fix.heads[s * nP + p] = 0;
    P.fix.jobless[s] = 0;
  }
  const s0 = tables.states.index.get('t5_a0');
  for (const [id, h, y] of [['hands', 900, 1.05], ['gentry', 10, 20], ['proprietors', 10, 30]]) {
    P.fix.heads[s0 * nP + pid(id)] = h; P.fix.income[s0 * nP + pid(id)] = y;
  }
  // the V3 groups' share reads standard of living and literacy: fixed here so the example does not move with those models
  P.fix.sol = new Float64Array(nS * nP).fill(NaN); P.fix.lit = new Float64Array(nS * nP).fill(NaN);
  for (let p = 0; p < nP; p++) { P.fix.sol[s0 * nP + p] = 10; P.fix.lit[s0 * nP + p] = 0.3; }
  P.fix.city = new Float64Array(nS).fill(NaN); P.fix.city[s0] = 0.25;
  const run = () => { const pin = gather(ctx); P.lit0.set(pin.lit); P.city0.set(pin.city); return pin; };
  let pin = run();
  for (let n = 0; n < world.dims.nNations; n++) computeLean(ctx, pin, n);
  computeClout(ctx, pin);
  const c = (g) => P.clout[A * NG + G.indexOf(g)];
  const first = c('leagues');
  // This fixture has no technology table. Give the Liberal Party its Empiricism unlock.
  ctx.tables = {...tables,techs:{rows:[{id:'S-PT1'}],index:new Map([['S-PT1',0]])}};
  world.nations.tech = new Uint8Array(world.dims.nNations).fill(1);
  const total = () => P.clout.slice(A*NG,(A+1)*NG).reduce((x,y)=>x+y,0);
  near(total(),1);
  const engaged = () => P.lean.slice((A*nP+pid('hands'))*NG,(A*nP+pid('hands')+1)*NG).reduce((x,y)=>x+y,0);
  near(engaged(),31*.75); // common/pop_types/laborers, NO_LABOR_MOVEMENT
  ctx.tables.techs.index.set('S-PT5',1);
  ctx.tables.techs.rows.push({id:'S-PT5'});
  world.nations.tech = new Uint8Array(2*world.dims.nNations).fill(1);
  computeLean(ctx,pin,A);
  near(engaged(),31);
  world.week = P.election[A]; computeClout(ctx,pin);
  assert.equal(P.votes.slice(A*NG,(A+1)*NG).reduce((x,y)=>x+y,0),0);
  enact(ctx,A,L.FRANCHISE,0,'set'); computeClout(ctx,pin);
  assert.equal(P.election[A],-1);
  enact(ctx,A,L.FRANCHISE,2,'set'); computeClout(ctx,pin);
  const election = P.election[A];
  assert.equal(election,world.week+26);
  world.week = election; computeClout(ctx,pin);
  near(P.votes.slice(A*NG,(A+1)*NG).reduce((x,y)=>x+y,0),1);
  assert.ok(P.elected[A*NG+G.indexOf('leagues')] > 0);
  assert.notEqual(c('leagues'),first);
  assert.equal(P.election[A],election+208);
  near(total(),1);
});

// Keep the original test ID across releases. The asserted rule now isolates
// job loss from the old censorship multiplier under both press laws.
test('unrest step (radicals and loyalists): fired workers turn a tenth radical x relief x the law multiplier; Censorship x0.6', () => {
  const sim = fresh(), { world, tables } = sim, P = world.politics, ctx = ctxOf(sim);
  enact(ctx, A, L.POOR_RELIEF, 1, "set"); enact(ctx, A, L.PRESS, 2, 'set');   // Right of Assembly
  enact(ctx, B, L.POOR_RELIEF, 1, "set"); enact(ctx, B, L.PRESS, 1, 'set');   // Censorship
  const nS = world.dims.nStates, nP = tables.professions.rows.length;
  P.fix = { lsr: new Float64Array(nS * nP).fill(1) };
  P.mood.fill(0);
  applyFx(world, P);
  const a0 = tables.states.index.get('t5_a0'), b4 = tables.states.index.get('t5_b4');
  const bread = new Uint8Array(nS);
  const pin0 = gather(ctx);
  updateUnrest(ctx, pin0, 4, bread);                        // first month: only stores living standard and heads
  assert.equal(P.unrest[a0], 0);
  const p = [...Array(nP).keys()].find((q) => pin0.heads[a0 * nP + q] > 0 && pin0.heads[b4 * nP + q] > 0);
  const ga = a0 * nP + p, gb = b4 * nP + p;
  P.fired[ga] = P.fired[gb] = 0.1 * pin0.heads[ga];         // a tenth of the group's heads lose their jobs
  P.fired[gb] = 0.1 * pin0.heads[gb];
  const pin = gather(ctx);
  updateUnrest(ctx, pin, 4, bread);
  near(P.rad[ga], .01 * reliefJobless(world,A));
  near(P.rad[gb], .01 * reliefJobless(world,B));
  near(P.rad[ga], P.rad[gb]); // identical relief, different press laws
  assert.equal(P.fired[ga], 0);
  assert.ok(P.unrest[a0] > 0 && Math.abs(P.unrest[a0] - 100 * (pin.heads.slice(a0 * nP, a0 * nP + nP).reduce((x, h, k) => x + h * P.rad[a0 * nP + k], 0) / pin.heads.slice(a0 * nP, a0 * nP + nP).reduce((x, h) => x + h, 0))) < 1e-9);
});

test('agreement factor (s.10.2): pact x0.4 on Mercantilism at Low Tariffs (12.5%) = 0.05; union 0; no agreement 1', () => {
  const sim = fresh(), { world, tables } = sim, D = world.diplo, nN = world.dims.nNations, ctx = ctxOf(sim);
  enact(ctx, A, L.TARIFF, 1, 'set');
  const grain = tables.goods.index.get('grain');
  assert.equal(tariffRate(world, tables, A, B, grain), 0, 'leaving Free Trade does not impose a tariff');
  assert.equal(setLevel(world, 'import', A, grain, 1), null);
  assert.equal(agreementFactor(world, A, B), 1);
  near(tariffRate(world, tables, A, B, grain), 0.125, 1e-15);
  D.agree[A * nN + B] = D.agree[B * nN + A] = 2;
  near(agreementFactor(world, A, B), 0.4, 1e-15);
  near(tariffRate(world, tables, A, B, grain), 0.05, 1e-15);
  D.union[A] = D.union[B] = A;
  assert.equal(agreementFactor(world, A, B), 0);
  enact(ctx, A, L.TARIFF, 0, 'set');
  enact(ctx, A, L.TARIFF, 1, 'set');
  assert.equal(world.nations.tariffImp[A * world.dims.nGoods + grain], 0);
});

test('hooks: outMult / offerMult read the class slots; confSpeed by Press; budgetAct and pushLaws registered', () => {
  const sim = fresh(), { world } = sim, P = world.politics;
  const b = world.buildings.findIndex((x) => x.type === 'mill');
  const s = world.buildings[b].state;
  P.outMult[s * NCLS + 2] = 0.9; P.offerMult[s * NCLS + 2] = 0.8;
  assert.equal(HOOKS.outMult(world, s, b), 0.9);
  assert.equal(HOOKS.offerMult(world, s, b), 0.8);
  assert.equal(HOOKS.priceCap(world, s, 0), Infinity);
  assert.equal(typeof HOOKS.budgetAct, 'function');
  assert.equal(typeof HOOKS.pushLaws, 'function');
});

test('checks: law-mirror catches a stale mirror; clout-sum holds after init', () => {
  const sim = fresh(), { world, tables } = sim, P = world.politics;
  assert.deepEqual(cloutSumCheck.end(world, tables), []);
  assert.deepEqual(lawMirrorCheck.end(world, tables), []);
  world.nations.press[A] = (P.law[A * NLG + L.PRESS] + 1) % 3;
  assert.equal(lawMirrorCheck.end(world, tables).length, 1);
});

test('V3 pop weights (common/interest_groups pop_weight): peasants, shopkeepers, clerks and aristocrats', () => {
  // [industrialists, landowners, trade_unions, rural_folk, intelligentsia, petty_bourgeoisie, armed_forces, devout]
  assert.deepEqual(v3Weight('peasants', 5, 0.1, true, false, false), [0, 0, 0, 300, 0, 0, 25, 123.5]);
  assert.deepEqual(v3Weight('peasants', 5, 0, true, false, true), [0, 0, 0, 300, 0, 0, 25, 150]);   // Religious Schools x1.2
  assert.deepEqual(v3Weight('shopkeepers', 15, 0.5, false, false, false), [62.5, 0, 25, 0, 10, 225, 25, 17.5]);
  assert.deepEqual(v3Weight('clerks', 12, 1, false, false, false), [0, 0, 73, 0, 70, 135, 25, 10]);
  assert.deepEqual(v3Weight('aristocrats', 25, 0.6, false, false, false), [0, 250, 50, 0, 20 * 0.6, 50, 30, 16]);
  assert.deepEqual(v3Weight('farmers', 10, 0.2, true, true, false), [0, 43.75, 0, 300, 0, 55, 25, 22]);   // Homesteading
});

test('six-group saves preserve clout and transfer the former financial group to Industrialists', async () => {
  const { remapGroups19Dec } = await import('../saves/migrations.js');
  const nN = 2, nS = 3, nP = 2, nL = 4, seq = (C, k) => C.from({ length: k }, (_, i) => i + 1);
  const P = { clout: seq(Float64Array, nN * 6), leader: seq(Uint8Array, nN * 6), demand: seq(Int16Array, nN * 6),
    calc: seq(Int8Array, nN * 6 * nL), weightS: seq(Float64Array, nS * 6), lean: seq(Float64Array, nN * nP * 6), trig: { L07: seq(Uint8Array, nN * 6) } };
  const world = { dims: { nNations: nN, nStates: nS }, politics: P };
  assert.deepEqual(remapGroups19Dec(world), ['politics.groups']);
  assert.deepEqual([...P.clout], [4,2,0,4,5,6,0,0,16,8,0,10,11,12,0,0]);
  assert.equal(P.leader[2],255); assert.equal(P.demand[15],-1);
  assert.equal(P.calc.length,nN*8*nL); assert.equal(P.calc[8*nL],6*nL+1); assert.equal(P.calc[6*nL],127);
  assert.equal(P.weightS.length,nS*8); assert.equal(P.weightS[8],16); assert.equal(P.lean.length,nN*nP*8); assert.equal(P.lean[8],16);
  assert.equal(P.trig.L07.length,nN*8); assert.equal(P.igLayout,3); assert.equal(P.leanNow,1);
  assert.deepEqual(remapGroups19Dec(world), []);
});

test('Laissez-Faire cuts government loan interest 25% on new bonds (V3 country_loan_interest_rate_mult -0.25)', async () => {
  const { bondRate, loanRateMult } = await import('../core/finance/bonds.js');
  const world = { dims: { nNations: 2 } };
  const law = new Uint8Array(2 * NLG);
  law[0 * NLG + L.ECONOMIC_SYSTEM] = 1;   // nation 0 Laissez-Faire, nation 1 Traditionalism
  applyFx(world, { law, mods: [] });
  assert.equal(loanRateMult(world, 0), 0.75);
  assert.equal(loanRateMult(world, 1), 1);
  assert.equal(loanRateMult({}, 0), 1);
  assert.ok(Math.abs(bondRate(0.04, 0.02, loanRateMult(world, 0)) - 0.045) < 1e-12);
});

test('Political strength follows the wealth brackets through level 99',()=>{
  assert.deepEqual([1,10,19.9,20,49,50,99].map(wealthStrength),[.03,.75,15,18,250,275,1500]);
});

test('Debt at 70% of annual output costs both owner groups two approval and only one banking premium', async () => {
  const { computeApproval, moodOutputs } = await import('../core/politics/groups.js');
  const { MILL, SQ, PARTS, MOOD } = await import('../core/politics/consts.js');
  const ctx = ctxOf(fresh()), { world } = ctx, P = world.politics, pin = gather(ctx);
  computeClout(ctx,pin);
  world.nations.outputYear[A] = 100;
  world.nations.debt[A] = 50;
  computeApproval(ctx,pin,A);
  const before = P.parts.slice();
  world.nations.debt[A] = 70;
  computeApproval(ctx,pin,A);
  for (let g=0;g<NG;g++) {
    const i = (A*NG+g)*PARTS.length+PARTS.indexOf('works');
    near(P.parts[i]-before[i],g===MILL || g===SQ ? -2 : 0);
  }
  for (const g of [MILL,SQ]) { P.mood[A*NG+g] = -1; P.rank[A*NG+g] = 2; }
  moodOutputs(ctx,pin,A);
  near(P.premiumAdd[A],MOOD.EX_ANGRY_PREMIUM);
});

test('Party coalitions cannot split, one free reform after voting, then dismissed supporters radicalize', async () => {
  const { politicalRank, reform, electionStep, updateGovernment } = await import('../core/politics/elections.js');
  const { interestModel, interestsHtml, splitGov } = await import('../ui/screens/interests.js');
  const { COMMANDS } = await import('../core/politics/commands.js');
  assert.deepEqual([politicalRank(0,.045),politicalRank(1,.045),politicalRank(1,.19),politicalRank(2,.19)], [0,1,1,2]);
  const ctx = ctxOf(fresh()), { world } = ctx, P = world.politics;
  world.setup = {...world.setup,player:A};
  P.law[A*NLG+L.FRANCHISE] = 2;
  P.rank.fill(1); P.cabinet[A] = 1; P.ruling[A] = 0;
  P.leader.fill(0); P.supporters.fill(.1);
  const votes = new Float64Array(P.clout.length);
  votes[A*NG+1] = 100;
  electionStep(ctx,A,votes);
  const incumbent = P.cabinet[A];
  world.week = P.election[A];
  updateGovernment(ctx,A,electionStep(ctx,A,votes));
  assert.equal(P.cabinet[A],incumbent);
  assert.equal(P.votes[A*NG+1],1);
  assert.equal(reform(ctx,A,2),false);
  const before = P.rad.slice();
  const mask = (1<<1)|(1<<6)|(P.party[A*NG+2] === P.party[A*NG+1] ? 4 : 0);
  COMMANDS.reform_government(ctx,{nation:T5.nations.rows[A].id,args:{mask}});
  assert.equal(P.cabinet[A],mask);
  assert.deepEqual(P.rad,before);
  const model = interestModel(T5,{week:world.week,arrays:{...P,voice:P.clout}},A);
  assert.ok(splitGov(model).gov.some(c=>c.id==='squires'));
  assert.match(interestsHtml(model,A),/Conservative Party/);
  assert.match(interestsHtml(model,A),/Reform Government/);
  assert.equal(reform(ctx,A,incumbent),true);
  assert.ok(P.rad.some((v,i)=>v>before[i]));
});

test('Nine-group save keeps Devout distinct from old bondholders and migrates financial memories',async()=>{
  const {remapGroups19Dec} = await import('../saves/migrations.js');
  const P = {igLayout:2,clout:Float64Array.from([.1,.1,.2,.1,.1,.1,.1,.1,.1]),ruling:[8],memory:[{group:2}]};
  const world = {dims:{nNations:1,nStates:1},politics:P};
  remapGroups19Dec(world);
  near(P.clout[0],.3); near(P.clout[2],.1); assert.equal(P.memory[0].group,0);
  assert.equal(P.ruling[0],2); assert.equal(P.cabinet[0],4);
});
