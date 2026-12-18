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
const rowsOf = (html) => (html.match(/<tr class="pp-frow"/g) ?? []).length;

test('the Famine tab renders one row per triage entry, worst (most hungry) first, with the header line', () => {
  const html = pop.famineTabHtml(triage, model, null, { goods: { rows: [] } });
  assert.equal(rowsOf(html), 3);
  assert.ok(html.indexOf('Aldia') < html.indexOf('Bravia'), 'triage order is by hungry');
  assert.match(html, /3 states in famine · .* hungry · .* Grain a week short/);
  const byFed = pop.famineTabHtml(triage, model, { key: 'fed', dir: 1 }, null);
  assert.ok(byFed.indexOf('Aldia') < byFed.indexOf('Bravia') && byFed.indexOf('Bravia') < byFed.indexOf('Cormia'), 'sorted by fed, low first');
  assert.match(byFed, /data-sort-scope="famine"/);
});

test('cause chip and tooltip carry the numbers; the chip has a Why? link', () => {
  const html = pop.famineTabHtml(triage, model);
  assert.match(html, /Shipped abroad/); assert.match(html, /Harvest cut/); assert.match(html, /Recovering/);
  const tip = pop.causeTip(triage[0]);
  assert.match(tip, /^Shipped abroad: 9 Grain a week leaves for Tenia/);
  assert.match(tip, /Need: 40 Grain a week/); assert.match(tip, /Got: 28 \(fed 60%\)/); assert.match(tip, /Short: 12 a week/); assert.match(tip, /50% flagged in famine/);
  assert.match(html, /data-why="explain:fed:s_b"/);
  assert.match(html, /title="[^"]*Need: 40/);
  assert.match(html, /▲ \+10 pts/); assert.match(html, /▼ −10 pts/);
});

test('the main button carries the lever\'s own order; a Build carries data-build-direct', () => {
  const html = pop.famineTabHtml(triage, model);
  assert.match(html, /act-main[^>]*data-order='\{&quot;override&quot;:\{&quot;kind&quot;:&quot;export_ban&quot;,&quot;state&quot;:&quot;s_b&quot;,&quot;good&quot;:&quot;grain&quot;,&quot;weeks&quot;:26\}\}'/);
  assert.match(html, /data-build-direct='\{&quot;type&quot;:&quot;farm&quot;,&quot;state&quot;:&quot;s_b&quot;,&quot;size&quot;:3\}'/);
  assert.match(html, /Cost: £100\. Takes: next week\. Side effect: a side effect/);
});

test('a lever that does not exist is a locked note, not a button', () => {
  const html = pop.famineTabHtml([triage[1]], model);
  assert.match(html, /<small class="pp-note pp-lock">[^]*granary release is not available yet/);
  assert.doesNotMatch(html, /<button[^>]*>[^<]*(?:<[^>]+>)*granary/i);
  assert.doesNotMatch(html, /data-order|data-build-direct/);
});

test('empty state: no famine, the three lowest fed with their watch weeks', () => {
  const m = { ...model, rows: [mrow('x1', 'Xa', 0.99), mrow('x2', 'Xb', 0.85, 3), mrow('x3', 'Xc', 0.9, 1), mrow('x4', 'Xd', 0.97)] };
  const html = pop.famineTabHtml([], m);
  assert.match(html, /No famine\. States closest to it:/);
  assert.equal((html.match(/<li>/g) ?? []).length, 3);
  assert.ok(html.indexOf('Xb') < html.indexOf('Xc') && !html.includes('Xa'));
  assert.match(html, /famine watch 3 of 8 weeks/);
});

test('Overview: the relief row points to the Famine tab and has no nation-wide ban; the banner opens the tab', () => {
  const m = { ...model, rows: [mrow('s_a', 'Aldia', 0.4, 8, true)] };
  const html = pop.populationHtml(m);
  assert.doesNotMatch(html, /pp-ban|Ban grain exports/i);
  assert.match(html, /1 state in famine: see causes and relief/);
  assert.match(html, /Open the Famine tab/);
  assert.match(html, /Quarantine the ports/); assert.match(html, /Open Laws/); assert.match(html, /Build tenements/i);
  assert.match(pop.populationHtml({ ...model, rows: [mrow('s_a', 'Aldia', 0.99)] }), /No state in famine/);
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
