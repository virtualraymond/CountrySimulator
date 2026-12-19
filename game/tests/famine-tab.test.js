// The Famine tab on Population (17 Dec 2026): pure HTML and model tests, as the other ui tests (no browser, no long run).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHost } from '../worker/host.js';
import { IN } from '../worker/protocol.js';
import { overlay } from '../worker/overlays.js';
import * as pop from '../ui/screens/population.js';

const lever = (kind, label, cmd, x = {}) => ({ kind, label, cmd, state: 'a', good: 'grain', cost: '£100', time: 'next week', side: 'a side effect', note: null, ...x });
const T = (state, name, hungry, x = {}) => ({ state, name, hungry, short: 12, need: 40, fed: 0.6, fedThen: 0.5, share: 0.5, good: 'grain', goodName: 'Grain', cause: 'supply', code: 'A2', text: '9 Grain a week leaves for Tenia', notes: [], best: null, also: [], ...x });
const triage = [
  T('s_b', 'Bravia', 30, { best: lever('export_ban', 'Ban Grain export from Bravia', { kind: 'override', args: { kind: 'export_ban', state: 's_b', good: 'grain', weeks: 26 } }), also: [lever('build', 'Build 3 Farm in Bravia', { kind: 'state_build', args: { type: 'farm', state: 's_b', size: 3 } }, { type: 'farm', size: 3, state: 's_b' })] }),
  T('s_a', 'Aldia', 90, { fed: 0.4, fedThen: 0.5, code: 'A1e', text: 'the Grain harvest here is cut 40%', notes: ['granary release is not available yet', 'it ends by itself'], best: null }),
  T('s_c', 'Cormia', 10, { fed: 0.92, share: 0.3, code: 'D', cause: 'lag', text: 'recovering: fed 92%', fedThen: null }),
];
const model = { rows: [], staple: 'grain', banLeft: 0, nat: null, lit: null };
const mrow = (id, name, fed, weeks = 0, famine = false) => ({ s: 0, id, name, people: 10, profs: null, fed, famine: { weeks, famine, share: famine ? 0.4 : 0 }, jobless: 0 });
const rowsOf = (html) => (html.match(/class="fam-row/g) ?? []).length;
const listOf = (html) => html.match(/<div class="fam-list"[^]*?<\/div>(?=<div class="fam-detail")/)[0];
const detailOf = (html) => html.slice(html.indexOf('<div class="fam-detail"'));
const nBtn = (h) => (h.match(/<button/g) ?? []).length;
const tabN = (h) => Number(h.match(/<b class="pp-n">(\d+)<\/b>/)?.[1] ?? 0);

test('the list renders worst first, one row per state, with no buttons but the open-state icon', () => {
  const html = pop.famineTabHtml(triage, model, null, { goods: { rows: [] } });
  assert.equal(rowsOf(html), 3);
  const list = listOf(html);
  assert.ok(list.indexOf('Aldia') < list.indexOf('Bravia') && list.indexOf('Bravia') < list.indexOf('Cormia'), 'worst (most hungry) first');
  assert.equal(nBtn(list), 3, 'one open-state icon per row, nothing else');
  assert.equal((list.match(/<button[^>]*class="fam-go"/g) ?? []).length, 3);
  assert.doesNotMatch(list, /data-order|data-build-direct|data-why/);
  assert.match(list, /fam-row on"[^>]*data-fam-sel="s_a"/, 'default selection is the worst state');
  assert.match(list, /▲10/); assert.match(list, /▼10/);
});

test('trend shows only from 3 points; the tab badge equals the header N (every state listed: famine or under 80% fed)', () => {
  const small = [T('s_a', 'Aldia', 9, { fed: 0.52, fedThen: 0.5 }), T('s_b', 'Bravia', 5, { share: 0.04, fedThen: 0.6 })];
  assert.doesNotMatch(listOf(pop.famineTabHtml(small, model)), /▲|▼/);
  const html = pop.populationScreenHtml(model, { tab: 'famine', triage: small });
  assert.equal(tabN(html), 2);   // both listed states count (layout check 17 Dec: "0 in famine" beside a 74%-fed state read as a bug)
  assert.match(html, />2<\/b><span>Hungry states/); assert.match(html, /1 of them in famine/);
  const all = pop.populationScreenHtml(model, { tab: 'famine', triage });
  assert.equal(tabN(all), triage.length); assert.match(all, new RegExp(`>${triage.length}</b><span>Hungry states`));
  assert.match(all, /[\d.,k]+ people<\/b><span>Hungry<\/span>/); assert.match(all, /title="[^"]*unit of Grain per week|title="[^"]*units of Grain per week/);
});

test('detail of the default state: cause, breakdown, notes, one card per lever, Recommended on the first', () => {
  const bravia = { ...triage[0], got: 28, plot: 3, out: 9, priceX: 1.8, notes: ['the freight levels needed are already being built'] };
  const html = pop.famineTabHtml([bravia], model, null, null);
  const d = detailOf(html);
  assert.match(d, /Bravia: 60% fed, 30k hungry/); assert.match(d, /Up 10 points in 4 weeks/);
  assert.match(d, /Why they go hungry/); assert.match(d, /9 Grain a week leaves for Tenia/);
  assert.match(d, /Need a week<\/dt><dd class="num">40 Grain/); assert.match(d, /Got<\/dt><dd class="num">28 Grain/); assert.match(d, /Short<\/dt><dd class="num">12 Grain/);
  assert.match(d, /Own plot food<\/dt><dd class="num">3(?:\.0)? Grain/); assert.match(d, /Shipped out<\/dt><dd class="num">9(?:\.0)? Grain/); assert.match(d, /Price × base<\/dt><dd class="num">1.8×/);
  assert.match(d, /the freight levels needed are already being built/);
  assert.match(d, /data-why="explain:fed:s_b"/); assert.match(d, /Why\? \(full chain\)/);
  assert.equal((d.match(/<li class="fam-card/g) ?? []).length, 2, 'one card per lever');
  assert.equal((d.match(/Recommended/g) ?? []).length, 1);
  assert.ok(d.indexOf('Recommended') < d.indexOf('Build 3 Farm'), 'best card first');
  assert.match(d, /£100/); assert.match(d, /next week/); assert.match(d, /a side effect/);
});

test('each enabled card has exactly one button with the lever\'s own order', () => {
  const d = detailOf(pop.famineTabHtml([triage[0]], model));
  const cards = d.split('<li class="fam-card').slice(1);
  assert.equal(cards.length, 2);
  for (const c of cards) assert.equal(nBtn(c), 1);
  assert.match(cards[0], /act-main[^>]*data-order='\{&quot;override&quot;:\{&quot;kind&quot;:&quot;export_ban&quot;,&quot;state&quot;:&quot;s_b&quot;,&quot;good&quot;:&quot;grain&quot;,&quot;weeks&quot;:26\}\}'[^>]*>[^<]*(?:<[^>]+>)*Ban</);
  assert.match(cards[1], /data-build-direct='\{&quot;type&quot;:&quot;farm&quot;,&quot;state&quot;:&quot;s_b&quot;,&quot;size&quot;:3\}'/);
  assert.match(cards[1], />Build</);
});

test('a lever that does not exist is a greyed locked card, not a button', () => {
  const d = detailOf(pop.famineTabHtml([triage[1]], model));
  assert.match(d, /<li class="fam-card pp-lock lock">[^]*granary release is not available yet/);
  const lock = d.match(/<li class="fam-card pp-lock lock">[^]*?<\/li>/)[0];
  assert.equal(nBtn(lock), 0);
  assert.doesNotMatch(d, /data-order|data-build-direct/);
  assert.match(d, /it ends by itself/, 'a plain note stays an info line');
});

test('selecting another state switches the detail panel; the cause label is plain text', () => {
  const html = pop.famineTabHtml(triage, model, 's_c');
  assert.match(detailOf(html), /Cormia: 92% fed/); assert.doesNotMatch(detailOf(html), /Aldia:/);
  assert.match(listOf(html), /fam-row on"[^>]*data-fam-sel="s_c"/);
  assert.match(detailOf(pop.famineTabHtml(triage, model, 'nope')), /Aldia: 40% fed/, 'unknown selection falls back to the worst');
  assert.match(listOf(html), /<span class="fam-c tn tn-neg">[^]*Shipped abroad/);
  assert.match(pop.causeTip(triage[0]), /^Shipped abroad: 9 Grain a week leaves for Tenia/);
});

test('no absolute positioning in the Famine tab markup', () => {
  assert.doesNotMatch(pop.famineTabHtml(triage, model), /position:\s*absolute/);
});

test('empty state: No famine plus the three lowest fed with their watch weeks', () => {
  const m = { ...model, rows: [mrow('x1', 'Xa', 0.99), mrow('x2', 'Xb', 0.85, 3), mrow('x3', 'Xc', 0.9, 1), mrow('x4', 'Xd', 0.97)] };
  const html = pop.famineTabHtml([], m);
  assert.match(html, /No famine\. States closest to it:/);
  assert.equal((html.match(/<li>/g) ?? []).length, 3);
  assert.ok(html.indexOf('Xb') < html.indexOf('Xc') && !html.includes('Xa'));
  assert.match(html, /famine watch 3 of 12 weeks/);
});

test('Every old Population action still renders: relief, quarantine, build, workers, Laws, Famine tab', () => {
  const m = { ...model, rows: [mrow('s_a', 'Aldia', 0.4, 8, true)] };
  const ov = pop.populationHtml(m);
  assert.doesNotMatch(ov, /pp-ban|Ban grain exports/i);
  assert.match(ov, /Laws: housing and migration/); assert.match(ov, /data-open="laws"/);
  const st = pop.statesHtml(m, new Set(['s_a']));
  assert.match(st, /Quarantine the ports/); assert.match(st, /Lift the quarantine/); assert.match(st, /Build tenements/i); assert.match(st, /Build sanitation works/i); assert.match(st, /Build hospital/i);
  assert.match(st, /See workers/); assert.match(st, /Guarantee grain supply/); assert.match(st, /data-pp-tab="famine"/);
  assert.doesNotMatch(pop.statesHtml(m), /Quarantine the ports/, 'folded rows show only the figures');
  assert.match(pop.headHtml(m, 1), /Fed, 1 in famine/);
});

test('args.tab = famine opens the Famine tab; the screen shows its tab bar', () => {
  assert.equal(pop.startTab({ tab: 'famine' }), 'famine');
  assert.equal(pop.startTab({}), 'overview'); assert.equal(pop.startTab(undefined), 'overview');
  const m = { ...model, rows: [mrow('s_a', 'Aldia', 0.4, 8, true)] };
  const f = pop.populationScreenHtml(m, { tab: 'famine', triage });
  assert.match(f, /data-pp-tab="famine"[^>]*aria-selected="true"/); assert.equal(rowsOf(f), 3);
  const o = pop.populationScreenHtml(m, { tab: 'overview' });
  assert.match(o, /data-pp-tab="overview"[^>]*aria-selected="true"/); assert.equal(rowsOf(o), 0);
  assert.match(pop.populationScreenHtml(m, { tab: 'famine', triage: null }), /Reading the granaries/);
});

test('famine overlay: a state under 80% fed is neg and marked "fed N%"; 80-95% warn; 95%+ none', async () => {
  const h = createHost({ post: () => {} });
  const G = new URL('../', import.meta.url);
  await h.handle({ type: IN.INIT, seed: '1', sources: [new URL('maps/testmodel/', G).href, new URL('maps/mid12/', G).href], checks: false });
  const w = h.sim.world, nP = w.households.heads.length / w.dims.nStates;
  const set = (s, f) => { for (let p = 0; p < nP; p++) w.households.foodFill[s * nP + p] = f; };
  const live = [...Array(w.dims.nStates).keys()].filter((s) => { let x = 0; for (let p = 0; p < nP; p++) x += w.households.heads[s * nP + p]; return x > 0; });
  assert.ok(live.length >= 3);
  const [a, b, c] = live; set(a, 0.5); set(b, 0.9); set(c, 1);
  if (w.pop?.on) for (let p = 0; p < nP; p++) w.pop.famine[a * nP + p] = 1;
  const o = overlay({ sim: h.sim, me: 0 }, 'famine');
  assert.equal(o.group, 'people'); assert.equal(o.states[a].band, 'jl-neg'); assert.equal(o.states[b].band, 'jl-warn'); assert.equal(o.states[c].band, 'jl-ok');
  if (w.pop?.on) { assert.equal(o.states[a].label, 'fed 50%'); assert.equal(o.states[a].mark, 'warning'); }
  assert.equal(o.states[c].mark, null);
});
