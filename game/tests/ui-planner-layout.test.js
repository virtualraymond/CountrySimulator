// Construction screen: the pure HTML builders (picker, state rows, queue). No DOM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildClick, plannerHtml, stateRows, pickerHtml, queueHtml, busyLevels, expandTip } from '../ui/screens/planner.js';
import { buildOne, buildTip } from '../ui/kit/directbuild.js';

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
const iv = (state, extra = {}) => ({ state, candidate: true, hold: null, bal: 100 * (extra.ret ?? 0.1), ret: 0.1, hurdle: 0.06, cap: 13, room: 8.4, staffFree: 4, staffProf: 'farmhands', ...extra });
const q = {
  type: 'farm', size: 1, room: 1e5, allocation: 0.1, queue: [{ state: 'b', type: 'farm', size: 1 }], subsidy: { reason: null, eligible: 0 },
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
  assert.equal(r.bal, 20);                                                         // Balance/wk as in V3: the plain weekly margin
  assert.ok(Math.abs(r.adj - 0.2 * 600 / 52) < 1e-9);                             // investors' view = return x cost per level / 52
  assert.ok(Math.abs(r.need - 0.06 * 600 / 52) < 1e-9);
});

test('a building investors find unprofitable is never blocked for the government', () => {
  const q2 = { ...q, investors: { ...q.investors, states: [iv('a', { ret: 0.01, hold: 'below_hurdle' }), iv('b', { ret: -0.05, hold: 'state_return' }), iv('c'), iv('d')] } };
  const html = plannerHtml(ctx, q2, view);
  assert.match(html, /data-build="a"(?![^>]*disabled)/);
  assert.match(html, /data-build="b"(?![^>]*disabled)/);
  assert.doesNotMatch(html, /Does not pay|return\/yr/);
  assert.match(expandTip(ctx, q2, view, 'a'), /Balance too low/);   // the investors' verdict sits in the + hover
  assert.ok(stateRows(ctx, q2).filter((x) => x.state !== 'd').every((x) => x.buildable && x.canBuild));
});

test('every row has one Build button, greyed where the government may not build; investor verdicts are chips', () => {
  const html = plannerHtml(ctx, q, view);
  assert.equal((html.match(/data-build="b"/g) ?? []).length, 1);
  assert.equal((html.match(/data-build=/g) ?? []).length, 4);   // one per state
  assert.match(html, /data-build="d"[^>]*disabled/);             // not your state: greyed with the reason
  assert.match(html, /data-build="c"(?![^>]*disabled)/);         // investors would not staff it, but the government may build
  assert.match(expandTip(ctx, q, view, 'c'), /No workers/);
  assert.doesNotMatch(html, /Subsidy or state project|Build anyway/);
  assert.doesNotMatch(html, /See workers here|Open Population/);
  const open = plannerHtml(ctx, q, { ...view, state: 'c' });
  assert.match(open, /See workers here/);
});

test('the subsidy is its own control on the building, not a way to build', () => {
  const q2 = { ...q, subsidy: { reason: null, eligible: 2, rate: 0.05, weekly: 3, active: [] } };
  assert.match(plannerHtml(ctx, q2, view), /data-plan-action="nudge"[^>]*>.*Subsidise Grain farm/);
  const on = { ...q2, subsidy: { ...q2.subsidy, active: [{ kind: 'subsidy', type: 'farm' }] } };
  assert.match(plannerHtml(ctx, on, view), /data-sub-stop="1"/);
});

test('Victoria 3 columns: Levels built, room in its tooltip; Earnings turns red once the next level costs the others more than it earns', () => {
  const html = plannerHtml(ctx, q, view);
  assert.match(html, /Room for 13 levels[^"]*8 free/);   // cap 13, room 8.4 -> 8 whole levels free (same figures as the No room check)
  assert.doesNotMatch(html, /8\.4/);
  assert.match(html, /<span>Productivity<\/span>/);
  assert.match(html, /<span>Earnings<\/span>/);
  const expand = { bal: 10, balNo: 12, prod: 50, prodNow: 60, out: [{ id: 'grain', name: 'Grain', kind: 'good', qty: 2, value: 30 }], in: [], jobs: [{ prof: 'farmhands', n: 7, wage: 20 }] };
  const q3 = { ...q, investors: { ...q.investors, states: [iv('a'), iv('b', { ret: 0.2, expand }), iv('c'), iv('d')] } };
  const cell = (v) => plannerHtml(ctx, q3, v).match(/data-row="b"[\s\S]*?<\/tr>/)[0];
  assert.match(cell({ ...view, sent: { b: 3 } }), /pn-ret ok"><b>▲ \+£4/);    // 10 − 3 levels × (12 − 10)
  assert.match(cell({ ...view, sent: { b: 6 } }), /pn-ret bad"><b>▼ −£2/);    // 10 − 6 × 2: red, stop here
  expand.impact = -3;
  assert.match(cell({ ...view, sent: { b: 6 } }), /pn-ret ok"><b>▲ \+£7/); // includes the existing levels once
  expand.run = 0;
  assert.match(expandTip(ctx, q3, view, 'b'), /No additional sales forecast/);
  assert.doesNotMatch(expandTip(ctx, q3, view, 'b'), /Private investors will build/);
  delete expand.run;
  const tip = expandTip(ctx, q3, { ...view, sent: { b: 6 } }, 'b');
  assert.match(tip, /Predicted Earnings \/ week/);
  assert.match(tip, /Predicted Productivity/);
  assert.match(tip, /Goods Production:[\s\S]*Grain/);
  assert.match(tip, /Increased Employment:[\s\S]*farmhands/);
  assert.match(tip, /Click to queue 1 level/);
  assert.match(cell(view), /data-explain="pnx:b"/);   // the + shows it on hover
});

test('picker: a tab per group (the chosen building\'s open), site badge, cost, locked card greyed with its tech', () => {
  const html = pickerHtml(ctx);
  assert.match(html, /class="pn-ptab on" data-ptab="Land"/);
  assert.match(html, /data-ptab="Industry"/);
  assert.match(html, /pn-tile on/);
  assert.match(html, /pn-badge" title="2 levels built">2</);
  assert.match(html, /class="pn-tc"[^>]*>.*data-ic="crane".*£600<\/span>/);
  assert.doesNotMatch(html, /Mill/);                                    // other tabs' cards stay hidden
  assert.match(pickerHtml(ctx, { ptab: 'Industry' }), /pn-tile locked[^>]*title="Needs Steam/);  // Victoria 3's second count, top right: levels queued or under construction (queue + sites + this week's orders)
  const busy = busyLevels({ queue: [{ type: ctx.args.type, size: 2 }], sites: [{ type: ctx.args.type, size: 1 }] }, ctx.args.type, { a: 1 });
  assert.match(pickerHtml(ctx, {}, busy), /pn-badge bz" title="4 levels queued or under construction">4</);
});

test('Build is one click: a square + button, no confirm dialog', () => {
  const html = plannerHtml(ctx, q, view);
  assert.match(html, /data-build="b"[^>]*>\+<\/button>/);
  assert.match(html, /\(Build All\) Queue 1 level in every state with room/);
  assert.match(html, /Select in which <b>State<\/b> to build <span class="pn-what">Grain farm/);
  assert.match(plannerHtml(ctx, q, { ...view, sent: { b: 2 } }), /pn-sent[^>]*>\+2</);
  // the +N keeps counting after the week runs: levels waiting in the queue and under construction add to the ones just ordered
  const q2 = { ...q, states: q.states.map(s => s.state === 'b' ? { ...s, queued: 3, building: 1 } : s) };
  assert.match(plannerHtml(ctx, q2, view), /pn-sent[^>]*>\+4</);
  assert.match(plannerHtml(ctx, q2, { ...view, sent: { b: 2 } }), /pn-sent[^>]*>\+6</);
});

test('no type: picker and the prompt', () => {
  assert.match(plannerHtml({ ...ctx, args: {} }, null, view), /Pick a building/);
});

test('queue: under-way project with weeks left, waiting project with move and cancel', () => {
  const q2 = { ...q, states: [st('a', { projects: [{ work: 0.5, weeksLeft: 42, stalled: false }] }), ...q.states.slice(1)] };
  const html = queueHtml(ctx, q2, view);
  assert.match(html, /~42 wk left/);
  assert.match(html, /place 1</);
  assert.match(html, /data-qmove="0" data-dir="up"[^>]*disabled/);     // first and only: cannot move
  assert.match(html, /data-qmove="0" data-dir="down"[^>]*disabled/);
  assert.match(html, /data-qcancel="0"(?![^>]*disabled)/);
  assert.equal((html.match(/data-qcancel=/g) ?? []).length, 1);          // only waiting projects use queue indices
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

test('no own state has the deposit: the screen says so, names where it is and offers imports instead of 0/0 rows', () => {
  const T = { ...tables, goods: { rows: [{ id: 'sulphur', name: 'Sulphur' }] },
    states: { rows: [{ id: 'a', name: 'Alder' }, { id: 'b', name: 'Birch' }, { id: 'c', name: 'Cedar', deposits: [{ good: 'sulphur', known: 1000 }] }, { id: 'd', name: 'Dune' }] },
    buildings: { rows: [...tables.buildings.rows, { id: 'sulfurpit', name: 'Sulphur pit', group: 'Land: mines', unlockTechs: [], build: { cost: 620, months: 14, materials: [] } }] } };
  const S = { ...store, static: { ...store.static, stateNation: [0, 0, 1, 0], nationNames: ['Us', 'Them'] } };
  const c = { tables: T, store: S, me: 0, args: { type: 'sulfurpit' } };
  const own = ['a', 'b', 'd'];
  const qq = { ...q, type: 'sulfurpit', states: own.map((s) => st(s)), investors: { ...q.investors, type: 'sulfurpit', states: own.map((s) => iv(s, { cap: 0, room: 0, hold: 'limit' })) } };
  const html = plannerHtml(c, qq, view);
  assert.match(html, /None of your states has a Sulphur deposit/);
  assert.match(html, /Cedar/); assert.match(html, /Them/);
  assert.match(html, /Import Sulphur/);
  assert.doesNotMatch(html, /Build All/);
  assert.doesNotMatch(html, /0\/0/);
  // one own state with the deposit: the normal table, and states without it read "none", not 0/0
  const mixed = { ...qq, investors: { ...qq.investors, states: [iv('a', { cap: 1000, room: 1000 }), iv('b', { cap: 0, room: 0, hold: 'limit' }), iv('d', { cap: 0, room: 0, hold: 'limit' })] } };
  const h2 = plannerHtml(c, mixed, view);
  assert.doesNotMatch(h2, /None of your states/);
  assert.match(h2, />none</);
});

test('Build bar: a building none of your states can host is greyed with the reason; one you can host is not', () => {
  const T = { ...tables, goods: { rows: [{ id: 'sulphur', name: 'Sulphur' }] },
    states: { rows: [{ id: 'a', name: 'Alder' }, { id: 'b', name: 'Birch', deposits: [{ good: 'sulphur', known: 1000 }] }] },
    buildings: { rows: [{ id: 'sulfurpit', name: 'Sulphur pit', group: 'Mines', unlockTechs: [], build: { cost: 620 } }, { id: 'coalmine', name: 'Coal mine', group: 'Mines', unlockTechs: [], build: { cost: 600 } }] } };
  const mine = (sn) => pickerHtml({ tables: T, store: { ...store, static: { ...store.static, stateNation: sn } }, me: 0, args: {} }, { ptab: 'Mines' });
  const far = mine([0, 1]);
  assert.match(far, /pn-tile absent"[^>]*title="Sulphur pit: None of your states has a Sulphur deposit/);
  assert.match(far, /pn-tile absent"[^>]*title="Coal mine: None of your states has a coal deposit/);
  assert.doesNotMatch(mine([0, 0]), /Sulphur pit: None of your states/);   // Birch is ours: it has sulphur
});

test('shortcuts override default priority and preset size and fit remaining room', async () => {
  const defaults = { size: 5, priority: true };
  assert.deepEqual(buildClick({}, defaults), defaults);
  assert.deepEqual(buildClick({ ctrlKey: true }, defaults), { size: 10 });
  assert.deepEqual(buildClick({ altKey: true }, defaults), { size: 1, front: true });
  const order = buildClick({ ctrlKey: true, altKey: true }, defaults);
  assert.deepEqual(order, { size: 10, front: true });
  const sent = [];
  await buildOne({ ...ctx, detail: async () => q, send: c => sent.push(c) }, 'farm', 'a', order.size, order.priority, order.front);
  assert.deepEqual(sent[0].args, { type: 'farm', state: 'a', size: 8, front: true });
});

test('every build button shows the + hover for the state its click builds in (directbuild.js buildTip)', async () => {
  const expand = { bal: 10, balNo: 12, prod: 50, prodNow: 60, out: [{ id: 'grain', name: 'Grain', kind: 'good', qty: 2, value: 30 }], in: [], jobs: [{ prof: 'farmhands', n: 7, wage: 20 }] };
  const q3 = { ...q, investors: { ...q.investors, states: [iv('a'), iv('b', { ret: 0.2, expand }), iv('c'), iv('d')] } };
  const live = { ...ctx, detail: async (what, type) => { assert.equal(what, 'buildPlan'); assert.equal(type, 'farm'); return q3; } };
  const named = await buildTip(live, { type: 'farm', state: 'b' });
  assert.match(named, /in Birch[\s\S]*Predicted Earnings \/ week[\s\S]*Increased Employment/);
  assert.match(named, /Click to queue 1 level in Birch, paid from the construction budget/);
  assert.match(await buildTip(live, { type: 'farm', state: 'b', size: 3 }, 'Queue 3 levels'), /Queue 3 levels/);   // the button's own words
  assert.match(await buildTip(live, { type: 'farm' }), /Grain farm in \w+/);   // no state: the best state that can build
  assert.match(await buildTip(live, { type: 'farm', state: 'd' }), /Not your state/);   // a state that can't: why
});
