import { economyFixture } from './economy-fixture.js';
// Construction queue panel: the worksQueue detail agrees with buildPlan's queue, and the screen's HTML renders.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { hashWorld } from '../core/state.js';
import { createSim, runWeek } from '../core/tick.js';
import { worksQueue } from '../worker/works-queue.js';
import { buildPlan } from '../worker/build-plan.js';
import { worksHtml, sectorsHtml } from '../ui/screens/works.js';
import { worksChip } from '../ui/screens/topbar.js';
import { pmsOf } from '../ui/screens/bmodel.js';

const MAPS = new URL('../maps/', import.meta.url);
const { tables } = await loadTables([new URL('testmodel/', MAPS), economyFixture('chain')]);
const sim = createSim({ tables, tablesHash: 'h', seed: '1', startYear: 1836 });

test('worksQueue lists sites and the same waiting queue as buildPlan', () => {
  const q = worksQueue(sim, 0);
  assert.ok(Array.isArray(q.sites) && Array.isArray(q.queue));
  assert.deepEqual(q.queue, buildPlan({ sim, me: 0 }, null).queue);
});

test('the screen renders for an empty and a non-empty queue', () => {
  const ctx = { tables };
  assert.match(worksHtml(ctx, null, {}), /Loading/);
  const empty = worksQueue(sim, 0);
  assert.match(worksHtml(ctx, empty, {}), /Construction Queue/);
  const full = { ...empty, queue: [{ state: 't5_a0', type: 'wagons', size: 2 }, { state: 't5_a0', type: 'wagons', size: 1 }],
    sites: [{ type: 'wagons', state: 't5_a0', size: 1, public: true, work: .4, weeksLeft: 5, stalled: false, shortages: [] },
      { type: 'wagons', state: 't5_a0', size: 3, public: false, work: .7, weeksLeft: 2, stalled: true, shortages: ['grain'] }] };
  const html = worksHtml(ctx, full, { busy: true });
  assert.match(html, /data-qmove="1"/); assert.match(html, /#3/, 'government rows are numbered: the site, then the two queued');
  assert.match(html, /Government \(4\)/);   // counted in levels: each level is its own construction assert.match(html, /Private \(1\)/); assert.match(html, /data-qclear/);
  assert.doesNotMatch(html, /Waiting for materials/, 'the private stalled site sits on the Private tab');
  const ph = worksHtml(ctx, full, { tab: 'priv' });
  assert.match(ph, /Waiting for materials: /); assert.doesNotMatch(ph, /data-qmove|data-qclear/, 'private rows cannot be moved or cancelled');
  assert.match(ph, /cannot be cancelled or reprioritized/);
  assert.match(worksChip({ underway: 2, waiting: 1 }), /2 under way/);
});

test('paused government payments can be resumed above the projects without blaming the treasury', () => {
  const site = { type: 'wagons', state: 't5_a0', size: 1, work: .4, stalled: true, cp: { got: 0, rate: 5 } };
  const q = { ...worksQueue(sim, 0), paused: true, sites: [{ ...site, public: true }, { ...site, public: false }] };
  const html = worksHtml({ tables }, q);
  assert.match(html, /Government construction is paused.*data-wpause="0".*Resume/);
  assert.match(html, />Paused</);
  assert.doesNotMatch(html, /cannot pay/);
  assert.match(worksHtml({ tables }, q, { tab: 'priv' }), /cannot pay/);
  const empty = worksHtml({ tables }, { ...q, cashHold: true, autoPause: true });
  assert.match(empty, /resumes when cash returns/);
  assert.match(empty, /data-wpause="1"/);
  assert.match(worksHtml({ tables }, { ...q, treasuryEmpty: true, autoPause: true }, { pend: { paused: false } }), /Manual pause ends next week · Awaiting funds/);
  const pending = worksHtml({ tables }, q, { pend: { paused: false } });
  assert.match(pending, /Resumes next week.*data-wpause="1"/);
  assert.doesNotMatch(pending, /Every project has/);
});

test('the queue is paged ten rows at a time, and waiting rows move up and down (alt-click: top and bottom, as in Victoria 3)', () => {
  const ctx = { tables };
  const queue = Array.from({ length: 23 }, (_, k) => ({ state: 't5_a0', type: 'wagons', size: k + 1 }));
  const q = { ...worksQueue(sim, 0), sites: [], queue };
  const p1 = worksHtml(ctx, q, {});
  assert.equal((p1.match(/class="wk-r /g) ?? []).length, 10); assert.match(p1, /Page 1\/3/);
  assert.match(p1, /data-wpage="1"/); assert.match(p1, /data-wpage="-1"[^>]*disabled/);
  assert.match(p1, /data-qmove="0" data-dir="up"[^>]*disabled/, 'the first cannot move up');
  assert.match(p1, /data-qmove="1" data-dir="up"/); assert.match(p1, /data-qmove="1" data-dir="down"/); assert.doesNotMatch(p1, /data-dir="top"/);
  const p3 = worksHtml(ctx, q, { page: { gov: 2 } });
  assert.equal((p3.match(/class="wk-r /g) ?? []).length, 3); assert.match(p3, /#23/); assert.match(p3, /Page 3\/3/);
  assert.match(p3, /data-qmove="22" data-dir="down"[^>]*disabled/, 'the last cannot move down');
  assert.doesNotMatch(worksHtml(ctx, { ...q, queue: queue.slice(0, 10) }, {}), /wk-pg/, 'one page: no pager');
});

test('each one-level government site of one building is its own row', () => {
  const w = sim.world, before = w.sites;
  const st = w.states.nation.findIndex((n) => n === 0);
  const one = () => ({ type: 'wagons', state: st, size: 1, ownerType: 4, purpose: 'state', crewWeeks: 10, workDone: 2, weeks: 10, mat: {}, got: {} })   // 4: HOLDER.TREASURY;
  const gov = (q) => q.sites.filter((s) => s.public && s.type === 'wagons');
  const base = gov(worksQueue(sim, 0)).length;
  w.sites = [...(before ?? []), one(), one(), one()];
  try {
    const ts = worksQueue(sim, 0), rows = gov(ts);
    assert.equal(rows.length - base, 3, 'three levels, three rows');
    for (const r of rows.slice(base)) assert.equal(r.size, 1);
    const html = worksHtml({ tables }, ts, {});
    assert.doesNotMatch(html, /class="wk-lv"[^>]*>×3</);
  } finally { w.sites = before; }
});

test('a multi-level site shows its levels; points made against queued carry the order that closes the gap', () => {
  const ctx = { tables, me: 0 };
  const q = { ...worksQueue(sim, 0), points: { made: 4, queued: 800, weeks: 200 },
    sites: [{ type: 'wagons', state: 't5_a0', size: 35, all: 35, active: 2, got: 4, left: 700, allWeeks: 175, public: true, work: .6, weeksLeft: 3,
      stalled: false, shortages: [], cp: { got: 3, rate: 3, ahead: 0 }, cancel: { site: 34, started: 0, state: 't5_a0', type: 'wagons', size: 1, cash: 0, levels: 35 } }] };
  const html = worksHtml(ctx, q, {});
  assert.match(html, /class="wk-lv"[^>]*>×35</); assert.match(html, /2 building · 33 waiting/); assert.match(html, /60% of the next level built/);
  assert.match(html, /~200 weeks/); assert.match(html, /About 200 weeks for the whole queue/);
  assert.match(html, /data-build-direct="[^"]*construction[^"]*priority/);
  assert.match(html, /levels&quot;:35|levels":35/);
  assert.doesNotMatch(worksHtml(ctx, { ...q, points: { made: 4, queued: 0, weeks: null } }, {}), /wk-eta/);
});

test('construction sectors by state: closed by default, open lists each state with its technique and power methods and opens it', async () => {
  const { tables: A } = await loadTables([new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)]);
  const s = createSim({ tables: A, tablesHash: 'h', seed: '1', startYear: 1836 }), w = s.world;
  const me = w.states.nation[A.states.index.get('elelard')];
  const q = worksQueue(s, me), secs = q.eff.sectors;
  const want = w.buildings.filter((b) => b.type === 'construction' && b.built > 0 && w.states.nation[b.state] === me);
  assert.ok(want.length > 0, 'the nation starts with a construction sector');
  assert.equal(secs.length, want.length, 'one row per state with a sector');
  assert.equal(secs.reduce((a, r) => a + r.levels, 0), q.eff.levels);
  const ctx = { tables: A };
  const shut = worksHtml(ctx, q, {});
  assert.match(shut, /data-wsec/); assert.doesNotMatch(shut, /class="wk-sr"/);
  const html = worksHtml(ctx, q, { secOpen: true });
  assert.equal((html.match(/class="wk-sr" data-at-type="construction"/g) ?? []).length, secs.length, 'every row opens its sector');
  const plates = pmsOf(A, 'construction', secs[0].method);
  assert.deepEqual(plates.map((m) => m.label).sort(), ['Power', 'Technique'], 'both method groups show (the frame is the technique, site power the power step)');
  for (const m of plates) assert.ok(html.includes(m.name), m.name);
  const sw = worksHtml(ctx, { ...q, eff: { ...q.eff, sectors: [{ ...secs[0], to: 'construction.steel_frame+construction.power.electric', got: 0.4, shorts: [{ good: secs[0].shorts[0]?.good ?? 'iron', fill: 0.5 }] }] } }, { secOpen: true });
  assert.match(sw, /switching to/); assert.match(sw, /short of/);
});

test('each construction sector row orders a level in its own state and shows the levels it added', () => {
  const tables = { buildings: { rows: [{ id: 'construction', name: 'Construction sector' }] }, states: { rows: [{ id: 'dorgaror', name: 'Dorgaror' }], index: new Map([['dorgaror', 0]]) } };
  const e = { made: 10, full: 10, used: 10, run: 1, input: 1, levels: 3, shorts: [], dry: true,
    sectors: [{ state: 'dorgaror', levels: 3, made: 10, full: 10, method: null, shorts: [] }] };
  const q = { sites: [{ type: 'construction', state: 'dorgaror', size: 2, public: true }], queue: [{ type: 'construction', state: 'dorgaror', size: 1 }] };
  const html = sectorsHtml(tables, e, true, q);
  assert.match(html, /data-build-direct="\{&quot;type&quot;:&quot;construction&quot;,&quot;state&quot;:&quot;dorgaror&quot;,&quot;priority&quot;:true\}"/);
  assert.match(html, /\+3 building/);
});

test('a railway site shows its track levels and far end, not its leg size as levels', () => {
  const ctx = { tables };
  const q = { ...worksQueue(sim, 0), sites: [{ type: 'wagons', state: 't5_a0', to: 't5_a0', levels: 1, track: 1 / 3, size: 1, all: 3, active: 1, got: 1.8, left: 50, public: true,
    work: .2, weeksLeft: 103, stalled: false, shortages: [], cp: { got: 1.8, rate: 2, ahead: 0 } }] };
  const html = worksHtml(ctx, q, {});
  assert.doesNotMatch(html, /class="wk-lv"/); assert.match(html, / to /); assert.match(html, /one stretch of the line \(0.33 of a track level/);
  assert.doesNotMatch(html, /levels to build, each on its own/);
});

test('Returns shows actual private choices without play logging and keeps the decision-time quotes', async () => {
  const { tables } = await loadTables(['../data/tables/', '../data/aurelith/'].map(p => new URL(p, import.meta.url)));
  const sim = createSim({ tables, tablesHash: 'h', seed: '1', startYear: 1836 });
  const me = sim.world.setup.player = tables.nations.index.get('yorsevholm');
  // Give the investor an open queue and funds to exercise decision capture.
  sim.world.sites = [];
  sim.world.nations.ownersCash[me] = 1e6;
  const read = () => worksQueue(sim, me, null, true);
  const before = hashWorld(sim.world);
  assert.equal(read().returns.preview, true);
  assert.equal(hashWorld(sim.world), before);
  assert.match(worksHtml({ tables }, worksQueue(sim, me)), /data-wview="returns"/);
  // private investors choose at a month end; run until the first choice, within the first quarter
  let q = read(), picks = [];
  for (let i = 0; i < 13 && !picks.length; i++) { runWeek(sim); q = read(); picks = q.returns.ranking.filter(x => x.selected); }
  assert.ok(picks.length);
  const html = worksHtml({ tables }, q, { returns: true, returnFilter: 'picked' });
  assert.match(html, /Chosen #1/);
  assert.match(html, /Priority ↓/);
  assert.match(html, /Available cash/);
  assert.match(html, /Loan needed/);
  assert.match(html, /Private priority/);
  assert.match(html, /data-build-direct=/);
  assert.doesNotMatch(html, /data-qcancel|data-qmove/);
  for (const p of picks) {
    assert.ok(q.sites.some(s => !s.public && s.type === p.type && s.state === p.state));
    assert.ok(html.includes((100 * p.exp / p.cost).toFixed(2) + '%'));
    assert.ok(html.includes((100 * p.ret).toFixed(2) + '%'));
  }
  const cap = worksHtml({ tables }, q, { returns: true, returnFilter: 'cap', byCost: true });
  assert.match(cap, /Profit ÷ cost ↓/);
  const good = q.returns.ranking.find(x => x.goods.length).goods[0];
  const filtered = worksHtml({ tables }, q, { returns: true, returnFilter: 'cap', returnGood: good });
  assert.ok(filtered.includes('value="' + good + '" selected'));
  assert.ok(filtered.includes('Chosen · '));
  assert.ok(filtered.includes((100 * picks[0].ret).toFixed(2) + '%'));
  assert.match(cap, /<span>\+75% /);
  runWeek(sim);
  assert.deepEqual(read().returns, q.returns);
});

test('Returns omits exhausted and absent resources and filters by building across tabs', async () => {
  const { tables } = await loadTables(['../data/tables/', '../data/aurelith/'].map(p => new URL(p, import.meta.url)));
  const sim = createSim({ tables, tablesHash: 'h', seed: '1', startYear: 1836 });
  const me = tables.nations.index.get('wensolmark');
  const read = () => worksQueue(sim, me, null, true);
  const q = read();
  const briay = tables.states.index.get('briay');
  const here = x => x.state === 'briay';
  const rows = [...q.returns.ranking, ...q.returns.excluded].filter(here);
  assert.ok(rows.length);
  assert.ok(!rows.some(x => ['ironmine', 'sulfurpit'].includes(x.type)));
  assert.ok(!q.returns.ranking.some(x => x.why === 'limit'));
  const coal = q.returns.ranking.find(x => here(x) && x.type === 'coalmine');
  assert.ok(coal);
  sim.world.fiscal.queue.push({ nation: me, state: briay, type: coal.type, size: 1000 });
  assert.ok(!read().returns.ranking.some(x => here(x) && x.type === coal.type));
  const other = q.returns.ranking.find(x => x.type !== coal.type);
  q.returns.ranking = [{ ...other, selected: true, goods: ['coal'] }, { ...coal, selected: true, goods: ['coal'] }];
  q.returns.excluded = [{ ...other, good: 'coal' }];
  for (const returnFilter of ['all', 'picked', 'cap']) {
    const html = worksHtml({ tables }, q, { returns: true, returnFilter, returnType: coal.type, returnGood: 'coal' });
    assert.match(html, /data-wbuilding/);
    assert.match(html, /value="coalmine" selected/);
    assert.match(html, /Chosen #2/);
    assert.deepEqual([...html.matchAll(/data-at-type="([^"]+)"/g)].map(m => m[1]), [coal.type]);
  }
});
