import { economyFixture } from './economy-fixture.js';
// The Food Security tab on Population (18 Dec 2026, replaces the Famine tab): pure HTML and model tests, no browser, no long run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHost } from '../worker/host.js';
import { IN } from '../worker/protocol.js';
import { overlay } from '../worker/overlays.js';
import * as pop from '../ui/screens/population.js';
import { foodSecModel, foodSecHtml, foodSecBadge, harvestRows, FAMINE_TIP } from '../ui/screens/foodsec.js';

const lever = (kind, label, cmd, x = {}) => ({ kind, label, cmd, state: 'a', good: 'grain', cost: '£100', time: 'next week', side: 'a side effect', note: null, ...x });
const tx = (state, name, x = {}) => ({ state, name, hungry: 30, short: 12, need: 40, fed: 0.3, fedThen: 0.5, share: 0.5, severe: 0.2, good: 'grain', goodName: 'Grain', cause: 'supply', code: 'A2', text: '9 Grain a week leaves for Tenia', notes: [], best: null, also: [], ...x });
const triage = [
  tx('s_b', 'Bravia', { best: lever('export_ban', 'Ban Grain export from Bravia', { kind: 'override', args: { kind: 'export_ban', state: 's_b', good: 'grain', weeks: 26 } }), also: [lever('build', 'Build 3 Farm in Bravia', { kind: 'state_build', args: { type: 'farm', state: 's_b', size: 3 } }, { type: 'farm', size: 3 })] }),
  tx('s_a', 'Aldia', { notes: ['granary release is not available yet', 'it ends by itself'] }),
];
const tables = { goods: { rows: [{ id: 'grain', name: 'Grain' }, { id: 'fish', name: 'Fish' }, { id: 'meat', name: 'Meat' }, { id: 'groceries', name: 'Groceries' }] },
  needs: { rows: [{ id: 'staple_food', goods: [{ good: 'grain', weight: 1 }, { good: 'fish', weight: 0.9 }, { good: 'meat', weight: 1.3 }, { good: 'groceries', weight: 1.1 }] }] },
  nations: { rows: [{ id: 'n0', name: 'Aurel' }, { id: 'n1', name: 'Tenia' }] },
  states: { rows: [{ id: 's_a', name: 'Aldia' }, { id: 's_b', name: 'Bravia' }, { id: 's_c', name: 'Cormia' }, { id: 's_d', name: 'Denia' }] } };
const statik = { ids: { states: ['s_a', 's_b', 's_c', 's_d'], goods: ['grain', 'fish', 'meat', 'groceries'], professions: ['p'], nations: ['n0', 'n1'] }, stateNation: [0, 0, 0, 1] };
const f = (a) => Float64Array.from(a);
// goods index: grain 0 fish 1 meat 2 groceries 3; states a b c d
const snap = { arrays: {
  pHead: f([100, 100, 100, 50]), starveS: f([0.5, 0.4, 0.1, 0.9]), severeS: f([0.2, 0.1, 0, 0.5]), famineS: f([1, 0, 0, 1]), fed: f([0.4, 0.5, 0.9, 0.2]),
  price: f([1, 2, 3, 4,  1, 2, 3, 4,  1, 2, 3, 4,  9, 9, 9, 9]), demand: f([50, 10, 10, 10,  50, 10, 10, 10,  0, 0, 0, 0,  5, 5, 5, 5]), supply: f([20, 30, 10, 10,  20, 30, 5, 10,  0, 0, 0, 0,  5, 5, 5, 5]),
  band: f([1, 0, 0, 0,  0, 0, 0, 0,  0, 0, 0, 0,  0, 0, 0, 0]) } };   // grain is rationed in state 0 (every stock empty): the only Shortage
const detail = { bought: { s_a: { grain: 30, fish: 10 }, s_b: { grain: 10, fish: 10 }, s_c: {}, s_d: { grain: 99 } },
  harvest: { on: 1, regime: 'dry', blight: 'grain', states: { s_a: { disaster: 'drought', q: 0.9, dMult: 0.7 }, s_b: { disaster: 'none', q: 1, dMult: 1 }, s_c: { disaster: 'none', q: 1.1, dMult: 1 }, s_d: { disaster: 'none', q: 1, dMult: 1 } } } };
const mk = (filter = {}, extra = {}) => foodSecModel({ tables, snap, statik, me: 0, detail, triage, filter, ...extra });
const htmlOf = (m) => foodSecHtml(m, { tables });
const nBtn = (h) => (h.match(/<button/g) ?? []).length;

test('banner: no famine, and famine named in red; the tooltip is the definition with the game numbers', () => {
  const calm = foodSecModel({ tables, snap: { arrays: { ...snap.arrays, famineS: f([0, 0, 0, 0]) } }, statik, me: 0, detail, triage });
  assert.match(htmlOf(calm), /No Ongoing <span class="fs-gold">Famines<\/span>/);
  const bad = htmlOf(mk());
  assert.match(bad, /fs-banner bad/); assert.match(bad, /<span class="fs-gold">Famine<\/span> in Aldia/); assert.doesNotMatch(bad, /Aldia, /);
  assert.match(FAMINE_TIP, /at least 35% of the population is starving and at least 15% is suffering from severe starvation/);
  assert.ok(htmlOf(mk({ country: 'all' })).includes('Famine</span> in Aldia, Denia'));
});

test('the filters: own nation by default, All Countries, each state of the country; unknown state falls back to all states', () => {
  const m = mk();
  assert.deepEqual(m.sel.map((x) => x.id), ['s_a', 's_b', 's_c']);
  assert.deepEqual(mk({ country: 'all' }).sel.map((x) => x.id), ['s_a', 's_b', 's_c', 's_d']);
  assert.deepEqual(mk({ country: 1 }).sel.map((x) => x.id), ['s_d']);
  assert.deepEqual(mk({ state: 's_b' }).sel.map((x) => x.id), ['s_b']);
  assert.equal(mk({ state: 's_d' }).filter.state, null, 'a state of another country is not in the pool');
  const h = htmlOf(m);
  assert.match(h, /Staple Food Pop Need/); assert.match(h, /data-fs-country/); assert.match(h, /data-fs-state/); assert.match(h, /All Countries/); assert.match(h, /<option value="" selected>All States/);
  assert.match(htmlOf(mk({ state: 's_b' })), /<option value="s_b" selected>Bravia/);
});

test('goods table: columns, demand-weighted price, shortage, balance, sell and buy, each row opens the good', () => {
  const h = htmlOf(mk());
  assert.match(h, /Staple Food consists of the following substitutable goods/);
  for (const c of ['Avg price', 'Shortage', 'Balance', 'Sell', 'Buy']) assert.ok(h.includes(`>${c}</th>`), c);
  const rows = h.match(/<tr class="fs-row"[^]*?<\/tr>/g);
  assert.equal(rows.length, 4);
  assert.match(rows[0], /data-open="good" data-args="\{&quot;good&quot;:&quot;grain&quot;\}"/);
  assert.match(rows[0], /Shortage/); assert.doesNotMatch(rows[0], /No Shortage/);   // rationed in a filtered state (A.band +1)
  assert.match(rows[1], /No Shortage/);                                              // fish: sell 60 >= buy 20
  const m = mk();
  assert.equal(m.rows[0].sell, 40); assert.equal(m.rows[0].buy, 100); assert.equal(m.rows[0].balance, -60);
  assert.equal(m.rows[1].price, 2); assert.ok(m.rows[0].short && !m.rows[1].short);
  assert.match(rows[0], /▼/); assert.match(rows[1], /▲/);
  assert.ok((h.match(/<tr class="fs-row"[^>]*title="/g) ?? []).length === 4 && (rows[0].match(/title="/g) ?? []).length >= 5, 'every number has a tooltip');
});

test('contribution bar: one segment per good sized by the households\' purchases, share in the tooltip; no purchases yet shows an empty bar, not a guess', () => {
  const m = mk();
  assert.ok(m.haveBought);
  assert.deepEqual(m.contribution.map((c) => Math.round(c.share * 100)), [67, 33, 0, 0]);
  const bar = htmlOf(m).match(/<div class="fs-contrib"[^]*?<\/div>/)[0];
  assert.equal((bar.match(/class="fs-seg"/g) ?? []).length, 2);
  assert.match(bar, /Grain: 67% of the Staple Food need/); assert.match(bar, /40 bought by households last week/);
  const w = foodSecModel({ tables, snap, statik, me: 0, detail: null, triage });
  assert.ok(!w.haveBought); assert.equal((htmlOf(w).match(/class="fs-seg"/g) ?? []).length, 0); assert.match(htmlOf(w), /Nothing bought yet/);
});

test('harvest conditions and the starvation donut with its legend', () => {
  const m = mk(), h = htmlOf(m);
  assert.deepEqual(m.harvest.map((x) => x.name), ['Drought', 'Poor harvest', 'Dry run of years', 'Blight (Grain)']);
  assert.match(h, /Harvest Conditions/); assert.match(h, /Drought/); assert.match(h, /▼ 30%/);
  assert.match(htmlOf(mk({ state: 's_c' })), /Harvest Conditions<\/h3><ul class="fs-hl">(?!.*Drought)/);
  assert.match(htmlOf(foodSecModel({ tables, snap, statik, me: 0, detail: null, triage })), /Harvest Conditions<\/h3><p class="fs-dim">[^]*None/);
  assert.equal(harvestRows({ harvest: { on: 0 } }, m.sel).length, 0);
  // own people 300: starving 50+40+10 = 100 (33%), severe 20+10+0 = 30 (10%), mild 70, none 200
  assert.deepEqual([m.donut.people, m.donut.none, m.donut.mild, m.donut.severe].map(Math.round), [300, 200, 70, 30]);
  assert.match(h, /<svg class="fs-donut"/); assert.equal((h.match(/class="fs-arc /g) ?? []).length, 3);
  assert.match(h, /No starvation<\/span><b class="num">[^<]*<\/b><small>67%/); assert.match(h, /Mild starvation[^]*?23%/); assert.match(h, /Severe starvation[^]*?10%/);
});

test('starving states: worst first, name opens the state, row sets the filter, famine chip', () => {
  const m = mk({ country: 'all' }), h = htmlOf(m);
  const list = h.match(/<ul class="fs-sl">[^]*?<\/ul>/)[0];
  assert.ok(list.indexOf('Aldia') < list.indexOf('Denia') && list.indexOf('Denia') < list.indexOf('Bravia') && list.indexOf('Bravia') < list.indexOf('Cormia'), 'famine states first, then by people starving');
  assert.match(list, /data-fs-pick="s_a"/); assert.match(list, /data-open="state" data-args="\{&quot;state&quot;:&quot;s_a&quot;\}"/);
  assert.equal((list.match(/>Famine</g) ?? []).length, 2);
  assert.doesNotMatch(htmlOf(foodSecModel({ tables, snap: { arrays: { ...snap.arrays, starveS: f([0, 0, 0, 0]), severeS: f([0, 0, 0, 0]), famineS: f([0, 0, 0, 0]) } }, statik, me: 0, detail, triage })), /Starving states/);
});

test('What you can do: the worst state\'s cards, Recommended on the first, Why? link; a selected state switches it', () => {
  const m = mk({ country: 'own' });   // worst own state with a triage entry: Aldia (no levers) is first in the list, Bravia has the cards
  const h = htmlOf(mk({ state: 's_b' }));
  assert.match(h, /What you can do in Bravia/); assert.match(h, /50% starving, 20% severely/);
  assert.equal((h.match(/<li class="fam-card/g) ?? []).length, 2); assert.equal((h.match(/Recommended/g) ?? []).length, 1);
  assert.ok(h.indexOf('Recommended') < h.indexOf('Build 3 Farm'));
  assert.match(h, /data-why="explain:fed:s_b"/); assert.match(h, /Why\? \(full chain\)/);
  assert.match(htmlOf(mk({ state: 's_a' })), /fam-card pp-lock lock[^]*granary release is not available yet/);
  assert.equal(m.target, 's_a');
  assert.match(foodSecHtml(mk({}, { triage: null }), { tables }), /Reading the granaries/);
  assert.match(htmlOf(mk({ state: 's_c' })), /Nothing to do/);
});

test('tab badge = own states in famine; the old tab key and the alerts\' args open Food Security; no absolute positioning', () => {
  assert.equal(foodSecBadge(mk()), 1);
  const model = { rows: [{ s: 0, id: 's_a', name: 'Aldia', people: 10, fed: 0.4, famine: { famine: true, share: 0.5, severe: 0.2 } }, { s: 1, id: 's_b', name: 'Bravia', people: 10, fed: 0.5, famine: { famine: false, share: 0.4, severe: 0.1 } }], staple: 'grain' };
  assert.equal(pop.famineCount(model), 1);
  const html = pop.populationScreenHtml(model, { tab: 'food', food: mk(), tables });
  assert.match(html, /data-pp-tab="food"[^>]*aria-selected="true"/); assert.match(html, /Food Security <b class="pp-n"[^>]*>1<\/b>/);
  assert.doesNotMatch(html, /data-pp-tab="famine"/);
  assert.equal(pop.startTab({ tab: 'famine' }), 'food'); assert.equal(pop.startTab({ tab: 'food' }), 'food');
  assert.equal(pop.startTab({}), 'overview'); assert.equal(pop.startTab(undefined), 'overview');
  assert.match(pop.populationScreenHtml(model, { tab: 'overview' }), /data-pp-tab="overview"[^>]*aria-selected="true"/);
  assert.doesNotMatch(html, /position:\s*absolute/);
  assert.match(pop.statesHtml(model, new Set(['s_a'])), /data-pp-tab="food"/);
  assert.match(pop.headHtml(model, 1), /Fed, 1 in famine/);
});

test('famine overlay: the top bar\'s measure, share starving (food security under 40%); a state in famine (core flag) is red and marked', async () => {
  const h = createHost({ post: () => {} });
  const G = new URL('../', import.meta.url);
  await h.handle({ type: IN.INIT, seed: '1', sources: [new URL('maps/testmodel/', G).href, economyFixture('network').href], checks: false });
  const w = h.sim.world, nP = w.households.heads.length / w.dims.nStates;
  const set = (s, v) => { for (let p = 0; p < nP; p++) { w.households.foodFill[s * nP + p] = v; w.households.fE[s * nP + p] = v; } };
  const live = [...Array(w.dims.nStates).keys()].filter((s) => { let x = 0; for (let p = 0; p < nP; p++) x += w.households.heads[s * nP + p]; return x > 0; });
  assert.ok(live.length >= 3);
  // a: everyone under 20% food security, in famine; b: everyone starving (under 40%) but no famine flag; c: fed. 0.7 fed is not starving
  const [a, b, c, d] = live; set(a, 0.1); set(b, 0.3); set(c, 1); if (d !== undefined) set(d, 0.7);
  if (w.pop?.on) w.pop.famState[a] = 1;
  const o = overlay({ sim: h.sim, me: 0 }, 'famine');
  assert.equal(o.group, 'people'); assert.equal(o.states[a].band, 'jl-neg'); assert.equal(o.states[b].band, 'jl-warn'); assert.equal(o.states[c].band, 'jl-ok');
  assert.equal(o.states[a].v, 1); assert.equal(o.states[c].v, 0);
  if (d !== undefined) assert.equal(o.states[d].band, 'jl-ok', '70% fed is not starving (the top bar reads 0% there too)');
  if (w.pop?.on) assert.equal(o.states[a].mark, 'warning');
  assert.equal(o.states[c].mark, null);
});
