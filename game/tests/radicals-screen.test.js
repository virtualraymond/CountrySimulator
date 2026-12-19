// Radicals and Loyalists screen and turmoil as a state status (19 Dec 2026, design/unrest-diplomacy.md Turmoil).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { radicalsModel, radicalsHtml, stateMood, stateMoodHtml } from '../ui/screens/radicals.js';
import { topbarModel } from '../ui/screens/topbar.js';
import { turmoilStep, turmoilChip, turmoilEffects, TURMOIL_FROM } from '../ui/kit/turmoil.js';
import { vpState } from '../ui/kit/vpanel.js';
import { SRC_R, SRC_L } from '../core/politics/unrest.js';
import { UNREST } from '../core/politics/consts.js';

// 3 states (0 and 1 ours, 2 foreign) x 2 professions; pHead in thousands
const statik = { ids: { professions: ['hands', 'gentry'], nations: ['us', 'them'] }, stateNation: [0, 0, 1] };
const tables = {
  professions: { rows: [{ id: 'hands', name: 'Labourers' }, { id: 'gentry', name: 'Aristocrats' }] },
  states: { rows: [{ id: 'a', name: 'Aa' }, { id: 'b', name: 'Bb' }, { id: 'c', name: 'Cc' }] },
  interest_groups: { rows: [{ id: 'x', name: 'Group X' }, { id: 'y', name: 'Group Y' }] },
};
function snap() {
  const gainR = new Float64Array(3 * SRC_R.length), gainL = new Float64Array(3 * SRC_L.length);
  gainR[1 * SRC_R.length + SRC_R.indexOf('hunger')] = 10;    // state b: hunger made 10% of its people radical
  gainR[1 * SRC_R.length + SRC_R.indexOf('diluted')] = -1;
  gainL[0 * SRC_L.length + SRC_L.indexOf('sol_rise')] = 2;
  // lean: nation x profession x group (%), 2 groups; hands all X, gentry all Y
  const lean = new Float64Array(2 * 2 * 2); lean[0] = 100; lean[3] = 100;
  return { week: 5, arrays: {
    pHead: Float64Array.from([90, 10, 40, 10, 500, 500]),
    radG: Float64Array.from([0.1, 0, 0.6, 0, 0.9, 0.9]),
    loyG: Float64Array.from([0, 0.5, 0, 0.2, 0, 0]),
    unrest: Float64Array.from([9, 48, 90]), gainR, gainL, lean } };
}

test('radicals model: own states only, by profession, interest group and state; last month in people by cause', () => {
  const m = radicalsModel(tables, snap(), statik, 0);
  assert.equal(m.people, 150);
  assert.ok(Math.abs(m.rad - (9 + 24)) < 1e-9);            // 90 x 0.1 + 40 x 0.6; the foreign state is not counted
  assert.ok(Math.abs(m.loy - (5 + 2)) < 1e-9);
  assert.ok(Math.abs(m.srcR.hunger - 5) < 1e-9);           // 10 points of state b's 50k people
  assert.ok(Math.abs(m.dRad - 4.5) < 1e-9);                // hunger +5, newcomers -0.5
  assert.ok(Math.abs(m.srcL.sol_rise - 2) < 1e-9);         // 2 points of state a's 100k
  assert.deepEqual(m.profs.map((p) => [p.id, Math.round(p.rad)]), [['hands', 33], ['gentry', 0]]);
  assert.deepEqual(m.igs.map((g) => [g.id, Math.round(g.rad), Math.round(g.loy)]), [['x', 33, 0], ['y', 0, 7]]);
  assert.deepEqual(m.states.map((s) => [s.id, s.step]), [['a', 0], ['b', 1]]);
});

test('radicals screen: the cause opens its lever; only states past the turmoil line are listed as in turmoil', () => {
  const m = radicalsModel(tables, snap(), statik, 0);
  const st = vpState('overview'); st.open.add('r:hunger');
  const html = radicalsHtml(m, st);
  assert.match(html, /Hunger/);
  assert.match(html, /data-open="population" data-args='\{&quot;tab&quot;:&quot;food&quot;\}'/);   // the lever: Food security
  assert.match(html, /in turmoil · 48%/);
  assert.doesNotMatch(html, /Aa<\/a>[^<]*in turmoil/);
  const states = radicalsHtml(m, Object.assign(vpState('states'), { open: new Set(['states:b']) }));
  assert.match(states, /data-why="explain:unrest:b"/);
  assert.match(radicalsHtml(m, vpState('igs')), /Group X/);
  assert.match(radicalsHtml(radicalsModel(tables, { arrays: {} }, statik, 0)), /not tracked/);
});

test('turmoil status: nothing under the first step, then V3 state_turmoil / _high / _extreme penalties', () => {
  assert.equal(TURMOIL_FROM, UNREST.CROSS[0]);
  assert.equal(turmoilChip(TURMOIL_FROM - 0.1, 'a'), '');
  assert.deepEqual([24, 25, 50, 75].map(turmoilStep), [0, 1, 2, 3]);
  assert.deepEqual(turmoilEffects(60).map((e) => e.value), ['+50%', '−50%', '−25%']);   // tax waste, construction, migration pull
  assert.match(turmoilChip(80, 'a'), /extreme turmoil/);
});

test('the State panel splits one state into radicals, loyalists and neutrals, with last month\'s causes', () => {
  const o = stateMood(snap().arrays, 1, 2);
  assert.equal(o.people, 50); assert.ok(Math.abs(o.rad - 24) < 1e-9); assert.ok(Math.abs(o.loy - 2) < 1e-9); assert.ok(Math.abs(o.neutral - 24) < 1e-9);
  assert.ok(Math.abs(o.dRad - 4.5) < 1e-9, 'hunger +5k less 0.5k diluted');
  const h = stateMoodHtml(o, 'b');
  for (const w of ['Radicals', 'Loyalists', 'Neutral', 'Hunger', 'rl-bar', 'data-open="radicals"']) assert.ok(h.includes(w), w);
  assert.ok(!stateMood({}, 1, 2).ready);
});

test('the top bar shows the radical and the loyal share of your people', () => {
  const A = snap().arrays, m = topbarModel((f) => A[f], { me: 0, stateNation: statik.stateNation, ids: statik.ids });
  assert.ok(Math.abs(m.people.rad - 33 / 150) < 1e-9); assert.ok(Math.abs(m.people.loy - 7 / 150) < 1e-9);
});

test('government, movements and taxes have working destinations and history uses national endpoints', () => {
  const data=snap(), a=data.arrays;
  a.taxPressure=[3,1]; a.legitimacy=[90,20];
  a.moodStart=[0]; a.moodHistory=new Float64Array(3*106);
  a.moodHistory[10]=33; a.moodHistory[11]=7; a.moodHistory[222]=999;
  a.expectedSol=[6,15,6,15,50,50]; a.pWl=[8,21,8,21,50,50];
  const m=radicalsModel(tables,data,statik,0);
  assert.deepEqual(m.history.at(-1),{w:5,r:33,l:7});
  const html=radicalsHtml(m);
  assert.match(html,/0.80% of members/);
  assert.match(html,/data-open="interests"/);
  assert.match(html,/data-open="laws".*quot;movements/);
  assert.match(html,/data-open="money"/);
  assert.match(radicalsHtml(m,vpState('history')),/Change over 5 weeks/);
  assert.match(radicalsHtml(m,Object.assign(vpState('profs'),{open:new Set(['profs:hands'])})),/Expected last month/);
  a.legitimacy[0]=25;
  assert.match(radicalsHtml(radicalsModel(tables,data,statik,0)),/1.50% of members toward radicalism/);
});
