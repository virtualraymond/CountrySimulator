// Construction screen: the pure HTML builders (picker, state rows, queue). No DOM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plannerHtml, stateRows, pickerHtml, queueHtml } from '../ui/screens/planner.js';

const tables = {
  states: { rows: [{ id: 'a', name: 'Alder' }, { id: 'b', name: 'Birch' }, { id: 'c', name: 'Cedar' }, { id: 'd', name: 'Dune' }] },
  goods: { rows: [{ id: 'grain', name: 'Grain' }] },
  buildings: { rows: [
    { id: 'farm', name: 'Grain farm', group: 'Land: farms and timber', unlockTechs: [], build: { cost: 600, months: 14, materials: [{ good: 'grain', qty: 5 }] } },
    { id: 'mill', name: 'Mill', group: 'Industry: factories', unlockTechs: ['T-1'], build: { cost: 900, months: 10, materials: [] } }] },
  methods: { rows: [{ building: 'farm', id: 'm1', name: 'Plain', needs: [], outputs: [{ good: 'grain', qty: 2 }] }] },
  techs: { rows: [{ id: 'T-1', name: 'Steam' }] },
};
const ids = { goods: ['grain'], states: ['a', 'b', 'c', 'd'], techs: ['T-1'] };
const store = { static: { ids, stateNation: [0, 0, 0, 0] }, snap: { arrays: { tech: new Uint8Array([0]) } }, lists: { buildings: [{ type: 'farm', state: 0 }, { type: 'farm', state: 1 }] } };
const ctx = { tables, store, me: 0, args: { type: 'farm' } };
const st = (state, extra = {}) => ({ state, reason: null, cost: 600, weeks: 60, need: 50, materials: [], projects: [], queued: 0, building: 0, ...extra });
const iv = (state, extra = {}) => ({ state, candidate: true, hold: null, ret: 0.1, hurdle: 0.06, cap: 13, room: 8.4, staffFree: 4, staffProf: 'farmhands', ...extra });
const q = {
  type: 'farm', size: 1, room: 1e5, allocation: 0.1, queue: [{ state: 'b', type: 'farm', size: 1 }], maxQueue: 5, subsidy: { reason: null, eligible: 0 },
  states: [st('a'), st('b'), st('c'), st('d', { reason: 'not_own' })],
  investors: { type: 'farm', public: false, unlockTechs: [], minSize: 1, states: [
    iv('a', { ret: 0.08 }), iv('b', { ret: 0.2 }), iv('c', { ret: 0.3, hold: 'no_staff', staffFree: 0 }), iv('d')] },
};
const view = { size: 1, state: null, queueAll: false };

test('planner distinguishes a shortfall from zero and explains the local peasant pool', () => {
  const states = [iv('c', { hold: 'no_staff', staffFree: 1.9, staffPool: 1, staffPerUnit: 7 })];
  const html = plannerHtml(ctx, { ...q, states: [st('c')], investors: { ...q.investors, states } }, { ...view, state: 'c' });
  assert.match(html, /Too few workers/);
  assert.doesNotMatch(html, /No workers/);
  assert.match(html, /One level needs 7(?:\.0)?k farmhands/);
  assert.match(html, /1\.9k local workers/);
  assert.match(html, /peasants who can switch jobs/);
});

test('rows: best expected balance first; only states the government may not build go last', () => {
  assert.deepEqual(stateRows(ctx, q).map((r) => r.state), ['c', 'b', 'a', 'd']);   // c: investors lack staff, the government may still build
  const r = stateRows(ctx, q).find((x) => x.state === 'b');
  assert.ok(Math.abs(r.bal - 0.2 * 600 / 52) < 1e-9);                             // Balance/wk = return x cost per level / 52
  assert.ok(Math.abs(r.need - 0.06 * 600 / 52) < 1e-9);
});

test('a building investors find unprofitable is never blocked for the government', () => {
  const q2 = { ...q, investors: { ...q.investors, states: [iv('a', { ret: 0.01, hold: 'below_hurdle' }), iv('b', { ret: -0.05, hold: 'state_return' }), iv('c'), iv('d')] } };
  const html = plannerHtml(ctx, q2, view);
  assert.match(html, /data-build="a"(?![^>]*disabled)/);
  assert.match(html, /data-build="b"(?![^>]*disabled)/);
  assert.doesNotMatch(html, /Does not pay|return\/yr/);
  assert.match(html, /Balance too low/);
  assert.ok(stateRows(ctx, q2).filter((x) => x.state !== 'd').every((x) => x.buildable && x.canBuild));
});

test('every row has one Build button, greyed where the government may not build; investor verdicts are chips', () => {
  const html = plannerHtml(ctx, q, view);
  assert.equal((html.match(/data-build="b"/g) ?? []).length, 1);
  assert.equal((html.match(/data-build=/g) ?? []).length, 4);   // one per state
  assert.match(html, /data-build="d"[^>]*disabled/);             // not your state: greyed with the reason
  assert.match(html, /data-build="c"(?![^>]*disabled)/);         // investors would not staff it, but the government may build
  assert.match(html, /No workers/);
  assert.doesNotMatch(html, /Subsidy or state project|Build anyway/);
  assert.doesNotMatch(html, /See workers here|Open Population/);
  const open = plannerHtml(ctx, q, { ...view, state: 'c' });
  assert.match(open, /See workers here/);
});

test('the subsidy is its own control on the building, not a way to build', () => {
  const q2 = { ...q, subsidy: { reason: null, eligible: 2, rate: 0.05, weekly: 3, active: [] } };
  assert.match(plannerHtml(ctx, q2, view), /data-plan-action="nudge"[^>]*>.*Subsidise Grain farm/);
  const on = { ...q2, subsidy: { ...q2.subsidy, active: [{ id: 7, kind: 'subsidy', type: 'farm', rate: 0.05 }] } };
  assert.match(plannerHtml(ctx, on, view), /data-sub-stop="7"/);
});

test('room shows whole levels and the balance sits on one bar', () => {
  const html = plannerHtml(ctx, q, view);
  assert.match(html, /<b>5<\/b>\/13/);   // in use / cap: cap 13, room 8.4 -> 8 whole levels free, 5 in use (same figures as the No room check)
  assert.doesNotMatch(html, /8\.4/);
  assert.match(html, /pn-ret ok/);
});

test('picker: groups, site badge, locked tile greyed with its tech', () => {
  const html = pickerHtml(ctx);
  assert.match(html, /<h3[^>]*>Land<\/h3>/);
  assert.match(html, /pn-tile on/);
  assert.match(html, /pn-badge" title="2 built">2</);
  assert.match(html, /pn-tile locked[^>]*title="Needs Steam/);
});

test('no type: picker and the prompt', () => {
  assert.match(plannerHtml({ ...ctx, args: {} }, null, view), /Pick a building/);
});

test('queue: under-way project with weeks left, waiting project with move and cancel', () => {
  const q2 = { ...q, states: [st('a', { projects: [{ work: 0.5, stalled: false }] }), ...q.states.slice(1)] };
  const html = queueHtml(ctx, q2, view);
  assert.match(html, /30 wk left/);
  assert.match(html, /place 1 of 5/);
  assert.match(html, /data-qmove="0" data-dir="up"[^>]*disabled/);     // first and only: cannot move
  assert.match(html, /data-qmove="0" data-dir="down"[^>]*disabled/);
  assert.match(html, /data-qcancel="0"(?![^>]*disabled)/);
  assert.equal((html.match(/data-qcancel=/g) ?? []).length, 1);          // under-way projects get no buttons
});

test('queue: middle item moves both ways; buttons wait while an order is sent', () => {
  const q3 = { ...q, queue: [{ state: 'a', type: 'farm', size: 1 }, { state: 'b', type: 'farm', size: 2 }, { state: 'c', type: 'farm', size: 1 }] };
  const html = queueHtml(ctx, q3, view);
  assert.match(html, /data-qmove="1" data-dir="up"(?![^>]*disabled)/);
  assert.match(html, /data-qmove="1" data-dir="down"(?![^>]*disabled)/);
  assert.match(html, /data-qmove="2" data-dir="down"[^>]*disabled/);
  const busy = queueHtml(ctx, q3, { ...view, queueBusy: true });
  assert.equal((busy.match(/disabled/g) ?? []).length, 9);
  assert.match(busy, /Queue order sent/);
});
