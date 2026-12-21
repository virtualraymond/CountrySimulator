import { economyFixture } from './economy-fixture.js';
// Radicals and loyalists (core/politics/unrest.js, design/unrest-diplomacy.md): the monthly pushes on a tiny chain world.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, COMMAND_HANDLERS } from '../core/tick.js';
import { gather } from '../core/politics/inputs.js';
import { SRC_R, SRC_L, recordMood, updateUnrest, addUnrest, pushGroup, hungerRule, turmoilLevel } from '../core/politics/unrest.js';
import { turmoilPart } from '../core/politics/groups.js';
import { NG, UNREST } from '../core/politics/consts.js';

const MAPS = new URL('../maps/', import.meta.url);
const { tables: T5 } = await loadTables([new URL('testmodel/', MAPS), economyFixture('chain')]);
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} vs ${b}`);
const ctxOf = (sim) => ({ world: sim.world, tables: sim.tables, rng: sim.rng, scratch: {}, date: { month: 0 }, handlers: COMMAND_HANDLERS,
  reasons: [], alerts: [], reason(r) { this.reasons.push(r); }, alert(a) { this.alerts.push(a); } });

/** A world with one group's living standard pinned: sol = wl (fed), expectation = sol (lsr 1), 100 heads. */
function setup(prof = 'hands') {
  const sim = createSim({ tables: T5, tablesHash: 'h', seed: '1', startYear: 1836 }), { world, tables } = sim, P = world.politics;
  const nS = world.dims.nStates, nP = tables.professions.rows.length;
  const s = tables.states.index.get('t5_a0'), p = tables.professions.index.get(prof), g = s * nP + p;
  P.fix = { lsr: new Float64Array(nS * nP).fill(1), heads: new Float64Array(nS * nP).fill(NaN) };
  P.fix.heads[g] = 100;
  const n = world.states.nation[s];
  world.nations.poorRelief[n] = 0;   // No Social Security: every job loss counts
  const ctx = ctxOf(sim), H = world.households;
  H.fE.fill(1);
  const month = () => updateUnrest(ctx, gather(ctx), 4, new Uint8Array(nS));
  return { sim, world, P, H, g, s, p, nP, ctx, month, fix: P.fix };
}

test('a fall of 1 V3 point at low living standard radicalises 3% (peasants 1%); a rise first calms radicals, then wins loyalists', () => {
  for (const [prof, share] of [['hands', 0.03], ['cottagers', 0.01]]) {
    const t = setup(prof);
    t.H.wl[t.g] = 10; t.month();                       // first month only stores
    assert.equal(t.P.rad[t.g], 0);
    t.H.wl[t.g] = 9; t.month();                        // 1 V3 point (SCALE 1: the living standard is in V3 points)
    near(t.P.rad[t.g], share);
    assert.ok(t.P.gainR[t.s * SRC_R.length] > 0);                 // the month's gain is listed under 'sol_fall'
    t.H.wl[t.g] = 10; t.month();                       // back up 1 point: the radicals go first
    near(t.P.rad[t.g], 0); near(t.P.loy[t.g], 0);
    t.H.wl[t.g] = 15; t.month();                       // 5 V3 points up (sol 15: no damping)
    near(t.P.loy[t.g], 5 * (prof === 'hands' ? 0.03 : 0.01) * 1 * (1 / (1 + 9 * Math.max(0, (15 - 15) / 15))));
  }
  const d = setup();                                   // damping: from 15 V3 points up the push divides by 1 + 9 x (solV3 - 15) / 15
  d.H.wl[d.g] = 25; d.month(); d.H.wl[d.g] = 24; d.month();
  near(d.P.rad[d.g], 0.03 / (1 + 9 * ((24 - 15) / 15)));
});

test('food security affects radicals through starvation, without a second living-standard shock', () => {
  const t = setup('cottagers');
  t.H.wl[t.g] = 10;
  t.month();
  t.H.fE[t.g] = 0.8;
  t.month();
  near(t.P.rad[t.g], 0);
  t.H.fE[t.g] = 0.2;
  t.month();
  near(t.P.rad[t.g], hungerRule(0.2).rate);
  near(t.P.gainR[t.s * SRC_R.length], 0);
});

test('below expected stops at the cap 0.075 x gap', () => {
  const t = setup();
  t.H.wl[t.g] = 20;
  t.fix.lsr[t.g] = 0.8;                                // expected 25: gap 5 V3 points
  t.month();
  near(t.P.rad[t.g], 0.003 * 5);
  for (let i = 0; i < 40; i++) t.month();
  near(t.P.rad[t.g], 0.075 * 5);
});

test('hunger at a fed share of 0.3 adds 0.005 a month up to 0.325', () => {
  near(hungerRule(0.3).rate, 0.005); near(hungerRule(0.3).cap, 0.325);
  near(hungerRule(0.1).rate, 0.014); near(hungerRule(0.1).cap, 0.625);
  assert.equal(hungerRule(0.4), null);
  const t = setup();
  t.H.wl[t.g] = 60; t.H.fE[t.g] = 0.3;                 // sol = 60 - 35 = 25, steady
  t.month();
  near(t.P.rad[t.g], 0.005);
  t.month();
  near(t.P.rad[t.g], 0.010);
  for (let i = 0; i < 100; i++) t.month();
  near(t.P.rad[t.g], 0.325);
});

test('10 fired of 100 heads turn 1% radical, once; growth dilutes', () => {
  const t = setup();
  t.H.wl[t.g] = 50; t.month();
  t.P.fired[t.g] = 10; t.month();
  near(t.P.rad[t.g], 0.01); assert.equal(t.P.fired[t.g], 0);
  t.month(); near(t.P.rad[t.g], 0.01);
  t.fix.heads[t.g] = 200; t.month();                   // heads double: newcomers are neutral
  near(t.P.rad[t.g], 0.005);
  t.fix.heads[t.g] = 0; t.month();                     // the group empties, then refills: the newcomers are neutral
  t.fix.heads[t.g] = 50; t.month();
  near(t.P.rad[t.g], 0);
});

test('a push turns the other side neutral first; turmoil 30 sets tax x0.75, construction x0.67, pull x0.85', () => {
  const R = new Float64Array([0.1]), Lo = new Float64Array([0.2]);
  assert.deepEqual(pushGroup(R, Lo, 0, 0.3, true).map((x) => +x.toFixed(9)), [0.1, 0.2]);   // 0.2 loyalists neutral, then 0.1 radical
  near(R[0], 0.2); near(Lo[0], 0);
  assert.deepEqual([turmoilLevel(24), turmoilLevel(25), turmoilLevel(50), turmoilLevel(75)], [0, 1, 2, 3]);
  const t = setup();
  t.fix.unrest = new Float64Array(t.world.dims.nStates).fill(NaN); t.fix.unrest[t.s] = 30;
  t.H.wl[t.g] = 50; t.month();
  near(t.P.unrest[t.s], 30);
  near(t.P.turmoilTax[t.s], 0.75); near(t.P.buildMult[t.s], 0.67); near(t.P.pullMult[t.s], 0.85);
  t.fix.unrest[t.s] = 80; t.month();
  near(t.P.turmoilTax[t.s], 0.25); near(t.P.buildMult[t.s], 0.25); near(t.P.pullMult[t.s], 0.5);
  assert.equal(t.P.outMult.every((x) => x <= 1.2), true);
  // one-off events
  const u = setup(); u.month(); addUnrest(u.P, u.s, 20); near(u.P.rad[u.g], 0.2); addUnrest(u.P, u.s, -30); near(u.P.rad[u.g], 0); near(u.P.loy[u.g], 0.1);
  near(u.P.loyal[u.s] > 0 ? 1 : 0, 1);
});

// Stable test ID predates the switch to Victoria 3's full approval scale.
test('approval line = 7.5 x (loyal share - radical share), weighted by the group in each state and profession', () => {
  const t = setup();
  t.P.rad[t.g] = 0.2; t.P.loy[t.g] = 0.5;
  const nS = t.world.dims.nStates, w = new Float64Array(nS * t.nP * NG);
  w[t.g * NG + 2] = 3;                                 // group 2 lives only in this state x profession
  const n = t.world.states.nation[t.s];
  assert.equal(UNREST.APPROVAL,15);
  near(turmoilPart(t.world, w, n, 2, t.nP), UNREST.APPROVAL * (0.5 - 0.2));
  assert.equal(turmoilPart(t.world, w, n, 3, t.nP), 0);
});

test('a spending dip alone cannot turn a fully fed peasant radical', () => {
  const t = setup('cottagers'), g = t.g;
  delete t.fix.lsr;
  t.H.wl[g] = 12;
  t.world.pop.on = true;
  t.world.pop.E[g] = 10;
  t.H.realSpend[g] = 8;
  t.month();
  near(t.P.rad[g], 0);
});

test('legitimacy reaches members only and calms radicals before creating loyalists', () => {
  const t = setup(), n = t.world.states.nation[t.s];
  t.P.legitimacy[n] = 90;
  t.ctx.scratch.localSupport = new Float64Array(t.H.heads.length * NG);
  t.ctx.scratch.localSupport[t.g * NG] = .5;
  t.P.rad[t.g] = .003;
  t.month();
  near(t.P.rad[t.g], 0);
  near(t.P.loy[t.g], .001);
});

import { transferMood, resizeMood, legitimacyGain, pressure, taxExpectation, movementFactor } from '../core/politics/loyalty.js';

test('promotion compares movers with their old standard once and carries both allegiances', () => {
  const t=setup(), {P,H,g,s,nP,fix}=t, a=s*nP+T5.professions.index.get('cottagers');
  H.wl[a]=8; H.wl[g]=12; fix.heads[a]=100;
  t.month();
  P.rad[a]=.02; P.loy[g]=.10;
  transferMood(P,a,g,50,100,100);
  near(P.loy[g]*150,10); near(P.rad[g]*150,1);
  fix.heads[a]=50; fix.heads[g]=150;
  t.month();
  near(P.rad[a],.02); near(P.rad[g],0);
  near(P.loy[g]*150,15); // six improvements, one radical neutralised
  assert.ok(P.gainL[s*SRC_L.length+SRC_L.indexOf('moves')]>0);
  t.month(); near(P.loy[g]*150,15);
  resizeMood(P,g,150,165,15); near(P.loy[g]*165,15);
  resizeMood(P,g,165,110); near(P.loy[g]*110,10);
});

test('a round trip within one month cannot manufacture loyalty', () => {
  const t=setup(), {P,H,g,s,nP,fix}=t, a=s*nP+T5.professions.index.get('cottagers');
  H.wl[a]=8; H.wl[g]=12; fix.heads[a]=100; fix.heads[g]=0;
  t.month(); P.loy[a]=.2;
  transferMood(P,a,g,100,100,0);
  transferMood(P,g,a,100,100,0);
  t.month(); near(P.loy[a],.2); near(P.loy[g],0);
});

test('V3 legitimacy thresholds and tax modifiers apply to their own causes', () => {
  [0,25,50,74,75,90,100].forEach((x,i)=>near(legitimacyGain(x),[-.03,-.015,0,0,.0005,.008,.013][i]));
  const t=setup(), F=t.world.fiscal;
  F.on.fill(0); F.on[1]=1;
  [.4,.55,.7,.85,1].forEach((x,i)=>{ F.rate[1]=x; assert.equal(pressure(t.world,0),i); });
  near(taxExpectation(4,'lower'),3); near(taxExpectation(4,'upper'),7);
  near(movementFactor(90,4,0,true),1.33);
  near(movementFactor(0,4,0,false),2.75);
});

test('weekly history retains a full year of endpoints across wraparound', () => {
  const t=setup(), {P,H,g,s}=t;
  H.heads.fill(0); H.heads[g]=100;
  for(let i=0;i<=54;i++){ P.loy[g]=i/100; recordMood(t.world,i); }
  near(P.moodHistory[2*(53*s+1)+1],54);
  near(P.moodHistory[2*(53*s+2)+1],2);
});

import { legitimacyParts } from '../core/politics/elections.js';
import { L, NLG } from '../core/politics/consts.js';
test('including the ruler gives monarchy and autocracy bonuses once, independently of the cabinet leader', () => {
  const t=setup(), n=t.world.states.nation[t.s], P=t.P;
  P.governance[n]=1; P.law[n*NLG+L.FRANCHISE]=0;
  P.headGroup[n]=1; P.ruling[n]=0;
  near(legitimacyParts(P,n,1).head,0);
  near(legitimacyParts(P,n,3).head,50);
  P.law[n*NLG+L.FRANCHISE]=1;
  near(legitimacyParts(P,n,3).head,20);
  P.governance[n]=3;
  near(legitimacyParts(P,n,3).head,0);
});

import { moveLivingConditions } from '../core/pop/move.js';
import { makeEnvelope, serialiseSave, parseSave, openEnvelope } from '../saves/envelope.js';

test('a first hire inherits family living conditions and retains prior SoL through a mid-month save', () => {
  const t=setup(), {sim,P,H,g,s,nP,fix,world}=t, a=s*nP+T5.professions.index.get('cottagers');
  H.wl[a]=8; H.wl[g]=1; fix.heads[a]=100; fix.heads[g]=0;
  t.month(); H.incE[a]=20; H.incE[g]=500; P.loy[a]=.2;
  moveLivingConditions(world,a,g,10,100,0);
  near(H.wl[g],8); near(H.incE[g],2); near(H.incE[a],18);
  const restored=openEnvelope(parseSave(serialiseSave(makeEnvelope(sim))),{tables:T5,tablesHash:'h'}).sim.world.politics;
  near(restored.origins[g][a],10); near(restored.loy[g],.2); near(restored.solPrev[a],8);
});

test('social security protects the same marginally hungry family from starvation radicals', () => {
  const t=setup(), n=t.world.states.nation[t.s];
  t.H.wl[t.g]=12; t.H.fE[t.g]=.39;
  t.world.nations.poorRelief[n]=1;
  t.world.socsec={size:new Float64Array(t.world.dims.nNations).fill(1)};
  t.month(); near(t.P.rad[t.g],0);
});
