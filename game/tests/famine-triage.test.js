// Famine triage (17 Dec 2026, docs/ledger/FAMINE-CAUSES.md "Decision UI per cause"): each cause is found from the world's own fields, sized from the core's
// own unmet staple (env.hhBuy, host summariseHouseholds), and its first lever is sent through the host as the UI sends it, then the weeks run:
//   P  (poor: jobless and no savings)  A2 (a foreign route drains the staple)  A1a (too few farm levels, with and without room)  B2 (the crown's own store order)
// A lever that cannot work inside 8 weeks (building) is proved by its order being accepted and the site existing; the report says so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHost } from '../worker/host.js';
import { IN } from '../worker/protocol.js';
import { famineTriage } from '../worker/famine.js';
import { answerDetail } from '../worker/detail.js';
import { labourParams, stapleGood } from '../core/labour/params.js';
import * as people from '../core/people.js';

const GAME = new URL('../', import.meta.url);

/** boot() -> a host with the player set to nation 0 (no AI orders for it); tri() asks the famine detail the way the card does. */
async function boot() {
  const out = [];
  const h = createHost({ post: (m) => out.push(m) });
  await h.handle({ type: IN.INIT, seed: '1', sources: [new URL('maps/testmodel/', GAME).href, new URL('maps/mid12/', GAME).href], checks: false });
  const sim = h.sim, w = sim.world, t = sim.tables, LP = labourParams(t), g = stapleGood(t, LP), nid = t.nations.rows[0].id;
  await h.handle({ type: IN.COMMAND, cmd: { kind: 'progress_setup', nation: nid, args: { player: nid } } });
  let req = 0;
  const X = {
    h, sim, w, t, LP, g, nid, nG: w.dims.nGoods, nP: LP.nP,
    idx: (id) => t.states.index.get(id),
    weeks: (n) => h.handle({ type: IN.STEP, weeks: n }),
    fed: (s) => people.fedState(w, s, 1),
    tri: async () => { out.length = 0; await h.handle({ type: IN.DETAIL, what: 'famine', reqId: ++req }); h.flush(); return out.find((m) => m.reqId === req).data; },
    triOf: async (id) => (await X.tri()).find((x) => x.state === id) ?? null,
    send: (lever) => h.handle({ type: IN.COMMAND, cmd: { nation: nid, ...lever.cmd } }),
  };
  return X;
}

test('P: poor wage earners (no job, no savings): the card says their money covers N% and offers the works programme or a head tax cut', async () => {
  const X = await boot(), { w, nP } = X, s = X.idx('m12_a4'), sid = 'm12_a4';
  await X.weeks(2);
  for (const b of w.buildings) if (b.state === s && b.type === 'mill') b.closed = true;   // the operatives lose their jobs
  for (let i = 0; i < 4; i++) { for (let p = 0; p < nP; p++) if (w.labour.wp[p]) w.households.cash[s * nP + p] = 0; await X.weeks(1); }   // ... and their savings go
  const x = await X.triOf(sid), fed0 = X.fed(s);
  assert.ok(x && fed0 < 0.8, `a4 is hungry (fed ${fed0.toFixed(2)})`);
  assert.equal(x.code, 'P'); assert.equal(x.cause, 'afford');
  assert.match(x.text, /money covers \d+% of their Grain \(price [\d.]+× base\); [\d.]+ Grain a week short/);
  assert.ok(x.short > 0 && x.need > x.short * 0.2, 'sized from the core (stapleShort), against the need');
  assert.ok(x.got >= 0 && x.got <= x.need && x.plot >= 0 && x.out >= 0 && x.priceX > 0, 'breakdown fields for the Famine tab');
  assert.ok(['works', 'tax'].includes(x.best.kind), `first lever: ${x.best.kind}`);
  assert.ok(x.best.cost && x.best.time && x.best.side !== undefined, 'cost, time and side effect are named');
  const before = x.best.kind === 'tax' ? w.fiscal.rate[0] : w.fiscal.works[0];
  await X.send(x.best);
  await X.weeks(8);
  if (x.best.kind === 'works') assert.equal(w.fiscal.works[0], 1, 'the works programme is on');
  else assert.ok(w.fiscal.rate[0] < before, 'the head tax is cut');
  const fed1 = X.fed(s);
  // 18 Dec 2026: with a full grain shelf (supply 4000 against need ~190, price at base, fill 1) fed is set by the jobless purse alone and
  // wanders 0.68-0.82 with or without the lever, so 'fed rose' pinned the old wage refill; the check is that the lever does not leave them worse off
  assert.ok(fed1 >= fed0 - 0.05, `fed ${fed0.toFixed(2)} -> ${fed1.toFixed(2)} in 8 weeks`);
  // NOTE: a run without the lever recovers to the same level (this model's wages and the automatic works switch refill the purse): the test proves the order is
  // accepted and the cause named, not that the lever alone moved fed.
});

test('A2: a foreign route drains the staple -> Ban export first; the route is blocked and fed recovers', async () => {
  const X = await boot(), { w, t, g, nG } = X;
  await X.weeks(8);   // routes exist from week 4
  const proto = w.trade.routes.find((r) => w.states.nation[r.src] === 0 && r.dst >= 0 && w.states.nation[r.dst] !== 0 && r.flow > 0);
  assert.ok(proto, 'the world has a route from a state of the player to a foreign state');
  const s = proto.src, sid = t.states.rows[s].id, F = Math.max(w.markets.supply[s * nG + g], w.markets.demand[s * nG + g]) * 4;
  // a persistent staple export from s to the foreign state (the traders' own flow decays, so the harness keeps it up every week)
  // 18 Dec 2026: a state-to-state route's flow is planned from its smoothed shipments (`avg`) and the price gap, not from a
  // pinned flow, and it buys only below the destination's expected price less freight; so the harness also holds the
  // destination's price at 4x base (a real drain needs a dearer buyer) and keeps the smoothed shipments at F.
  const pin = () => {
    w.markets.pe[proto.dst * nG + g] = w.markets.price[proto.dst * nG + g] = 4 * w.markets.base[proto.dst * nG + g];
    let r = w.trade.routes.find((x) => x.key === 'drain');
    if (!r) { r = { ...proto, fill: [...proto.fill], key: 'drain', good: g, waiting: 0, order: 0, unpaid: 0, bought: 0 }; w.trade.routes.push(r); }
    r.kept = 1; r.flow = F; r.target = F; r.avg = F; r.age = 10;
  };
  let x = null;
  for (let k = 0; k < 8 && !x; k++) { pin(); await X.weeks(1); const y = await X.triOf(sid); if (y && y.code === 'A2' && y.fed < 0.8) x = y; }
  assert.ok(x, 'the triage names A2 within 8 weeks of the drain');
  const fed0 = X.fed(s);
  assert.match(x.text, /Grain a week leaves .+ for .+; [\d.]+ a week short/);
  assert.equal(x.best.kind, 'export_ban'); assert.equal(x.best.cmd.kind, 'override');
  assert.deepEqual(x.best.cmd.args, { kind: 'export_ban', state: sid, good: 'grain', weeks: 26 });
  assert.ok(x.best.side.includes('farm income'), 'the side effect is named');
  await X.send(x.best);
  for (let k = 0; k < 4; k++) { pin(); await X.weeks(1); }
  const dr = w.trade.routes.find((r) => r.key === 'drain');
  assert.equal(dr.blocked, 'export_ban'); assert.equal(dr.flow, 0, 'the drain stops');
  const fed1 = X.fed(s);
  assert.ok(fed1 > fed0 && fed1 > 0.9, `fed rose ${fed0.toFixed(2)} -> ${fed1.toFixed(2)}`);
});

test('A1a: too few farm levels -> Build K here when there is room; elsewhere (named) when there is none', async () => {
  const X = await boot(), { w, t } = X, s = X.idx('m12_a2'), sid = 'm12_a2';
  // 18 Dec 2026: the start shelves hold weeks of grain (normal cover), so a2 is fed in week 1 and runs dry in week 2
  await X.weeks(2);   // week 2: a2 has 21 farm jobs for people who need ~185 a week, and no route yet
  const x = await X.triOf(sid);
  assert.ok(x && x.fed < 0.5, `a2 starves (fed ${x?.fed})`);
  assert.equal(x.code, 'A1a');
  assert.match(x.text, /21 farm levels here make [\d.]+ Grain a week; people need \d+/);
  assert.equal(x.best.kind, 'build'); assert.equal(x.best.state, sid); assert.equal(x.best.type, 'farm'); assert.ok(x.best.size >= 1);
  assert.deepEqual(x.best.cmd, { kind: 'state_build', args: { type: 'farm', state: sid, size: x.best.size } });
  assert.ok(x.best.cost.includes('£') && /weeks to build/.test(x.best.time), 'cost and months-to-build are named');
  assert.ok(!x.best.note, 'room here: no relocation note');
  // no room in a2 (the test rows have no level limit, so the room is given): only a1 has room, then none
  const room = (open) => (i) => (open.includes(i) ? 50 : 0);
  const y = famineTriage({ sim: X.sim, me: 0, roomOf: room([X.idx('m12_a1')]) }).find((q) => q.state === sid);
  assert.equal(y.code, 'A1a');
  assert.equal(y.best.kind, 'build'); assert.equal(y.best.state, 'm12_a1', 'built where there is room');
  assert.match(y.best.note, /A-2 has no room: build in A-1/);
  const z = famineTriage({ sim: X.sim, me: 0, roomOf: room([]) }).find((q) => q.state === sid);
  assert.ok(!z.best || z.best.kind !== 'build', 'no state has room: no Build button');
  assert.ok(z.notes.some((n) => /no state of yours has room/.test(n)), 'said in plain words');
  // the same order, sent through the host, is accepted and its site exists; building takes ~17 weeks, so fed cannot rise from it inside 8
  await X.send(x.best);
  await X.weeks(8);
  const site = (w.sites ?? []).some((q) => q.type === 'farm' && q.state === s && !q.abandoned) || (w.fiscal.queue ?? []).some((q) => q.type === 'farm' && q.state === s);
  assert.ok(site, 'the farm site (or its works-queue item) exists');
});

test('B2: the treasury\'s own store order takes the staple -> stop it; fed recovers (and stays down without it)', async () => {
  const run = async (lever) => {
    const X = await boot(), { w, nG, g } = X, s = X.idx('m12_a1'), sid = 'm12_a1', i = s * nG + g;
    await X.weeks(8);
    w.nations.treasury[0] += 1e6;   // so the stores can buy all they order
    await X.h.handle({ type: IN.COMMAND, cmd: { nation: X.nid, kind: 'set_store_order', args: { state: sid, good: 'grain', qtyWeek: w.stocks.qty[i] * 0.5 } } });   // 18 Dec 2026: shelves hold weeks of grain; the order must drain them
    let x = null;
    for (let k = 0; k < 8 && !x; k++) { await X.weeks(1); const y = await X.triOf(sid); if (y && y.fed < 0.8) x = y; }
    assert.ok(x, 'a1 starves under the store order');
    assert.equal(x.code, 'B2'); assert.match(x.text, /your stores take [\d.]+ Grain a week here; households get \d+% of what they ordered/);
    assert.equal(x.best.kind, 'store'); assert.deepEqual(x.best.cmd, { kind: 'set_store_order', args: { state: sid, good: 'grain', qtyWeek: 0 } });
    const fed0 = X.fed(s);
    if (lever) await X.send(x.best);
    await X.weeks(6);
    return { fed0, fed1: X.fed(s) };
  };
  const a = await run(true), b = await run(false);
  assert.ok(a.fed1 > 0.95 && a.fed1 > a.fed0 + 0.5, `with the order stopped fed ${a.fed0.toFixed(2)} -> ${a.fed1.toFixed(2)}`);
  assert.ok(b.fed1 < 0.2, `left alone it stays down (${b.fed1.toFixed(2)})`);
});

test('a state in famine (35% starving, 15% severe: Victoria 3) is listed with its starving shares and the flag; food security over 40% is not listed', async () => {
  const X = await boot(), { w, nP } = X, s = X.idx('m12_a4');
  await X.weeks(1);
  for (let p = 0; p < nP; p++) { const k = s * nP + p; if (w.households.heads[k] > 0) { w.households.foodFill[k] = 0.1; w.households.fE[k] = 0.1; } }
  w.pop.famState[s] = 1;
  const x = famineTriage({ sim: X.sim, me: 0 }).find((y) => y.state === 'm12_a4');
  assert.ok(x, 'listed'); assert.equal(x.famine, true); assert.ok(x.share >= 0.35 && x.severe >= 0.15, `starving ${x.share}, severe ${x.severe}`);
  assert.notEqual(x.code, 'D'); assert.notEqual(x.cause, 'lag');
});

test('no one starving: empty list; the detail answers as plain JSON; without hhBuy the gap is estimated from foodFill', async () => {
  const X = await boot(), { w, nP, nG, g } = X;
  await X.weeks(1);
  for (let s = 0; s < w.dims.nStates; s++) for (let p = 0; p < nP; p++) { w.households.foodFill[s * nP + p] = 1; if (w.households.fE) w.households.fE[s * nP + p] = 1; }
  assert.deepEqual(famineTriage({ sim: X.sim, me: 0 }), []);
  const s = X.idx('m12_a1');
  for (let p = 0; p < nP; p++) if (w.households.heads[s * nP + p] > 0) w.households.foodFill[s * nP + p] = 0.5;
  w.markets.hhFill[s * nG + g] = 0.5;
  const r = famineTriage({ sim: X.sim, me: 0 });
  assert.equal(r.length, 1); assert.ok(r[0].short > 0 && r[0].hungry > 0 && r[0].fed < 0.8);
  assert.equal(answerDetail({ sim: X.sim, me: 0 }, { what: 'famine' }).length, 1);
});

test('the famine card: cause and size, the first lever large, two more small with their side effects, notes, recovery, one line per other state', async () => {
  const { barHtml, groupAlerts, alertInfo, names, recoveryText } = await import('../ui/screens/alerts.js');
  const T = { goods: { rows: [{ id: 'grain', name: 'Grain', need: 'staple' }] }, states: { rows: [{ id: 'ulsund', name: 'Ulsund' }, { id: 'halsund', name: 'Halsund' }] }, buildings: { rows: [{ id: 'farm', name: 'Grain farm' }] }, methods: { rows: [] } };
  const ban = { kind: 'export_ban', label: 'Ban Grain export from Ulsund (90 a week leaves)', state: 'ulsund', good: 'grain', cost: 'free', time: 'next week', side: 'Grain farm income in Ulsund falls',
    cmd: { kind: 'override', args: { kind: 'export_ban', state: 'ulsund', good: 'grain', weeks: 26 } } };
  const build = { kind: 'build', label: 'Build 3 Grain farm in Halsund', state: 'halsund', good: 'grain', type: 'farm', size: 3, cost: '£2,400 from the state works budget', time: 'about 17 weeks to build', side: 'the new levels need workers',
    cmd: { kind: 'state_build', args: { type: 'farm', state: 'halsund', size: 3 } }, note: 'Ulsund has no room: build in Halsund' };
  const store = { kind: 'store', label: 'Stop the Grain store order in Ulsund (400 a week)', state: 'ulsund', good: 'grain', cost: 'free', time: 'next week', side: 'a bad harvest later is not cushioned',
    cmd: { kind: 'set_store_order', args: { state: 'ulsund', good: 'grain', qtyWeek: 0 } } };
  const triage = [
    { state: 'ulsund', name: 'Ulsund', hungry: 41, short: 180, need: 300, fed: 0.5, fedThen: 0.4, share: 0.3, good: 'grain', goodName: 'Grain', cause: 'supply', code: 'A2', text: '90 Grain a week leaves Ulsund for Test nation B; 180 a week short',
      best: ban, also: [build, store], notes: ['granary release is not available yet'] },
    { state: 'halsund', name: 'Halsund', hungry: 12, short: 40, fed: 0.7, fedThen: 0.8, share: 0.1, good: 'grain', goodName: 'Grain', cause: 'plots', code: 'C', text: 'own plots feed families 5 of the 30 Grain a week they eat',
      best: { kind: 'guarantee', label: 'Guarantee Grain supply in Halsund', state: 'halsund', good: 'grain', cost: 'the treasury pays the gap', time: 'a few weeks', side: 'can starve a source', cmd: { kind: 'override', args: { kind: 'guarantee', state: 'halsund', good: 'grain', weeks: 26 } } }, also: [], notes: [] }];
  const a = { kind: 'famine', state: 'ulsund', fed: 0.5, week: 1, index: 1 }; a.info = alertInfo(a, names(T));
  const html = barHtml(groupAlerts([a], { week: 1 }), { tables: T, triage });
  assert.match(html, /Famine in Ulsund: 41k hungry, 180 Grain a week short\.<\/b> Cause: 90 Grain a week leaves Ulsund for Test nation B; 180 a week short\./);
  assert.ok(html.indexOf('Ban Grain export from Ulsund') < html.indexOf('Build 3 Grain farm in Halsund') && html.indexOf('Build 3 Grain farm') < html.indexOf('Stop the Grain store order'), 'ranked');
  assert.match(html, /class="act act-main"[^>]*data-order='\{&quot;override&quot;:\{&quot;kind&quot;:&quot;export_ban&quot;/, 'the first lever is the large button and an override');
  assert.match(html, /data-build-direct='\{&quot;type&quot;:&quot;farm&quot;,&quot;state&quot;:&quot;halsund&quot;,&quot;size&quot;:3\}'/);
  assert.match(html, /data-order='\{&quot;cmd&quot;:\{&quot;kind&quot;:&quot;set_store_order&quot;,&quot;args&quot;:\{&quot;state&quot;:&quot;ulsund&quot;,&quot;good&quot;:&quot;grain&quot;,&quot;qtyWeek&quot;:0\}\}\}'/);
  assert.ok(html.includes('Side effect: a bad harvest later is not cushioned'), 'side effect in the title');
  assert.ok(html.includes('Cost: £2,400 from the state works budget') && html.includes('Takes: about 17 weeks to build'), 'cost and time in the title');
  assert.ok(html.includes('Side effect: Grain farm income in Ulsund falls'), 'the first lever\'s side effect under the line');
  assert.ok(html.includes('granary release is not available yet') && !/granary[^<]*<\/button>/.test(html), 'a missing lever is a note, never a button');
  assert.ok(html.includes('Fed 50% this week, 40% four weeks ago: recovering'));
  assert.match(html, /Halsund: 12k hungry, 40 Grain a week short\. Cause: own plots feed families 5 of the 30 Grain a week they eat\. Fed 70% this week, 80% four weeks ago: getting worse\./);
  assert.equal(recoveryText({ fed: 0.6 }), 'Fed 60% this week');
  assert.equal(recoveryText({ fed: 0.61, fedThen: 0.6 }), 'Fed 61% this week, 60% four weeks ago: no change');
  // a lag state: no order, said so
  const lag = [{ ...triage[0], code: 'D', cause: 'lag', text: 'recovering: fed 95%', best: null, also: [], notes: [], fed: 0.95 }];
  assert.ok(barHtml(groupAlerts([a], { week: 1 }), { tables: T, triage: lag }).includes('No order needed'));
});
