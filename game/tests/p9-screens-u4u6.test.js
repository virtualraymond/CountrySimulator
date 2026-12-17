// P9 U4-U6 screen checks (specs/P9-screens.md s.8 T3 State view, T4 Building page, T5 Market + good card + price
// tooltip, T6 Trade, T7 Overseas; G2 / G3 on the generated HTML). Node, no DOM: the screens' pure render parts are fed
// a real worker host on test5 (one seed, 13 weeks, checks off: the ledger is the core packages' job).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHost } from '../worker/host.js';
import { IN, OUT } from '../worker/protocol.js';
import { loadTables } from '../data/load.js';
import { createStore } from '../ui/store.js';
import { PAIR_RE } from '../ui/kit/tone.js';
import { INVEST } from '../core/finance/investment.js';
import { TARIFF_LEVELS, OVERRIDE_WEEKS as CORE_OVERRIDE_WEEKS, EXCEPTION } from '../core/trade/tariffs.js';
import { comingChip, flagChip, DEMAND_GROWTH, priceId } from '../ui/kit/pricetip.js';
import * as market from '../ui/screens/market.js';
import * as goodcard from '../ui/screens/goodcard.js';
import * as stateV from '../ui/screens/state.js';
import * as building from '../ui/screens/building.js';
import * as trade from '../ui/screens/trade.js';
import * as overseas from '../ui/screens/overseas.js';

const GAME = new URL('../', import.meta.url);
const SRC = [new URL('maps/testmodel/', GAME).href, new URL('maps/test5/', GAME).href];
const WEEKS = 13;

let h, out, store, tables, ctx, reqId = 1;

/** Text a player would read: tags dropped. */
const text = (html) => html.replace(/<[^>]*>/g, ' ');
const BAD = /\b(NaN|undefined|Infinity|null)\b|\[object/;

/** G3 / R5 on an HTML string: every opening tag with a coloured tone class has a pair (icon, arrow / sign, band word) inside. */
function unpaired(html) {
  const bad = [];
  const re = /<(\w+)[^>]*class="[^"]*\btn-(pos|neg|warn|info|fame)\b[^"]*"[^>]*>/g;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    const tag = m[1];
    let depth = 1, i = re.lastIndex;
    const open = new RegExp(`<${tag}\\b`, 'g'), close = new RegExp(`</${tag}>`, 'g');
    while (depth > 0 && i < html.length) {
      open.lastIndex = i; close.lastIndex = i;
      const o = open.exec(html), c = close.exec(html);
      if (!c) { i = html.length; break; }
      if (o && o.index < c.index) { depth++; i = o.index + 1; } else { depth--; i = c.index + c[0].length; }
    }
    const inner = html.slice(re.lastIndex, i);
    if (!/class="ic\b/.test(inner) && !PAIR_RE.test(text(inner))) bad.push(html.slice(m.index, m.index + 120));
  }
  return bad;
}

function clean(name, html) {
  assert.ok(!BAD.test(text(html)), `${name}: no NaN / undefined / Infinity / null / [object] text: ${text(html).match(BAD)?.[0]}`);
  assert.deepEqual(unpaired(html), [], `${name}: every toned element has its pair (R5)`);
}

let chain = Promise.resolve();
/** detail(what, id, args) -> the host's reply (requests answered one at a time, matched by reqId, like the client). */
function detail(what, id = null, args = null) {
  const r = reqId++;
  const run = chain.then(async () => {
    await h.handle({ type: IN.DETAIL, what, id, args, reqId: r });
    h.flush();
    const m = out.find((x) => (x.type === OUT.DETAIL || x.type === OUT.ERROR) && x.reqId === r);
    if (!m || m.type === OUT.ERROR) throw new Error(m?.message ?? 'no reply');
    return m.data;
  });
  chain = run.catch(() => {});
  return run;
}

before(async () => {
  out = [];
  h = createHost({ post: (m) => out.push(m) });
  await h.handle({ type: IN.INIT, seed: '1', sources: SRC, checks: false });
  store = createStore();
  store.ready(out.find((m) => m.type === OUT.READY));
  for (let w = 0; w < WEEKS; w++) {
    out.length = 0;
    await h.handle({ type: IN.STEP, weeks: 1 });
    const snap = out.find((m) => m.type === OUT.SNAPSHOT);
    store.snapshot(snap);
  }
  ({ tables } = await loadTables(SRC.map((s) => new URL(s))));
  const sent = [];
  ctx = { store, tables, me: store.me, meId: store.static.ids.nations[store.me], detail, sent, send: (c) => sent.push(c),
    bus: { events: [], emit(type, p) { this.events.push({ type, p }); } }, open: () => {} };
});

// ---------------------------------------------------------------- T5 market

test('T5: constants match the core (being-built mark, tariff steps, override weeks, exception kinds)', () => {
  assert.equal(DEMAND_GROWTH, INVEST.DEMAND_GROWTH);
  assert.deepEqual(trade.LEVELS.map((x) => x.rate), [...TARIFF_LEVELS]);
  assert.equal(trade.OVERRIDE_WEEKS, CORE_OVERRIDE_WEEKS);
  assert.deepEqual(trade.EXC.map((x) => x.kind).sort(), Object.values(EXCEPTION).sort());
});

test('T5: market rows by category then services; every price cell has the price:capital:g tooltip; filters', () => {
  const m = market.marketModel(store, tables, store.me);
  const capId = store.static.ids.states[store.static.capital[store.me]];
  assert.equal(m.capId, capId);
  const svc = new Set(store.static.ids.services);
  const goods = store.static.ids.goods.filter((g) => !svc.has(g));
  assert.deepEqual(m.categories.flatMap((c) => c.rows.map((r) => r.gid)), goods, 'goods in table order, services apart');
  assert.deepEqual(m.services.map((r) => r.gid), store.static.ids.services);
  for (const f of market.FILTERS) {
    const html = market.marketHtml(m, f.id);
    clean(`market ${f.id}`, html);
  }
  const html = market.marketHtml(m, 'all');
  for (const g of goods) assert.ok(html.includes(`data-explain="${priceId(capId, g)}"`), `price cell for ${g} has its tooltip`);
  for (const k of store.static.ids.services) assert.ok(html.includes(`data-explain="sprice:${capId}:${k}"`), `service price ${k}`);
  // filters keep exactly the flagged rows
  const all = m.categories.flatMap((c) => c.rows);
  assert.deepEqual(all.filter((r) => market.keep(r, 'import')).map((r) => r.gid), all.filter((r) => r.imports > 0).map((r) => r.gid));
  assert.deepEqual(all.filter((r) => market.keep(r, 'short')).map((r) => r.gid), all.filter((r) => r.short).map((r) => r.gid));
  // national sums are over own states only (Σ shippedIn over own states)
  const A = store.snap.arrays, nG = store.static.ids.goods.length, own = market.ownStates(store, store.me);
  const g = store.static.ids.goods.indexOf(goods[0]);
  assert.equal(all[0].imports, own.reduce((t, s) => t + A.shippedIn[s * nG + g], 0));
});

test('T5: crane chip: red ▼ "+x% coming" above INVEST.DEMAND_GROWTH, neutral at or below, "new" for −1, none for 0', () => {
  const hi = comingChip(0.05, { explain: 'coming:t5_a:grain' });
  assert.match(hi, /tn-neg/); assert.match(hi, /▼/); assert.match(hi, /data-ic="crane"/); assert.match(hi, /\+5\.0% coming/);
  assert.match(hi, /data-explain="coming:t5_a:grain"/);
  const lo = comingChip(0.03);
  assert.doesNotMatch(lo, /tn-neg|▼/); assert.match(lo, /\+3\.0% coming/);
  assert.match(comingChip(-1), /new: none made yet/);
  assert.equal(comingChip(0), ''); assert.equal(comingChip(undefined), '');
  assert.match(flagChip(1), /tn-neg/); assert.match(flagChip(1), /data-ic="lid"/); assert.match(flagChip(-1), /data-ic="pallet"/);
});

test('T5: good card: 26-week series and top-5 dearest / cheapest from the Prices overlay', async () => {
  const m = market.marketModel(store, tables, store.me);
  const row = m.categories.flatMap((c) => c.rows).find((r) => r.gid === 'grain');
  const card = await goodcard.loadGoodCard(ctx, 'grain');
  assert.ok(card.series, 'series answered'); assert.equal(card.series.values[0].length, Math.min(goodcard.CARD_WEEKS, store.readyMsg.history.weeks + WEEKS), 'series holds the weeks kept (≤ 26)');
  const ov = await detail('overlay', 'prices', { good: 'grain', ref: 'median' });
  const withMarket = ov.states.map((x, s) => ({ s, v: x.v, band: x.band })).filter((x) => x.band !== 'none');
  const dear = withMarket.slice().sort((a, b) => b.v - a.v || a.s - b.s).slice(0, 5).map((x) => store.static.ids.states[x.s]);
  const cheap = withMarket.slice().sort((a, b) => a.v - b.v || a.s - b.s).slice(0, 5).map((x) => store.static.ids.states[x.s]);
  assert.deepEqual(card.overlay.dear.map((x) => x.sid), dear);
  assert.deepEqual(card.overlay.cheap.map((x) => x.sid), cheap);
  assert.ok(card.overlay.dear.length <= 5 && card.overlay.cheap.length <= 5);
  const html = goodcard.goodCardHtml({ row, model: m, card, tables });
  clean('good card', html);
  assert.match(html, new RegExp(`data-explain="${priceId(m.capId, 'grain')}"`));
  // actions go only through ctx.send with existing handler names (R4)
  ctx.sent.length = 0;
  goodcard.goodCardAction(ctx, 'ban', { gid: 'grain' });
  goodcard.goodCardAction(ctx, 'guarantee', { gid: 'grain', capId: m.capId });
  await new Promise((r) => setTimeout(r, 0));   // orders are confirmed first (kit/confirm-order.js; yes at once in Node)
  assert.deepEqual(ctx.sent, [{ kind: 'override', args: { kind: 'export_ban', good: 'grain', state: null, weeks: 26 } },
    { kind: 'override', args: { kind: 'guarantee', state: m.capId, good: 'grain', weeks: 26 } }]);
});

// ---------------------------------------------------------------- T3 state view

test('T3: state view: opens on the last tab used; default state = capital; every tab renders clean, own and foreign', async () => {
  assert.equal(stateV.pickTab({}, 'buildings'), 'buildings');
  assert.equal(stateV.pickTab({ tab: 'land' }, 'buildings'), 'land');
  assert.equal(stateV.pickTab({ tab: 'nope' }, 'nope'), 'overview');
  assert.equal(stateV.stateIndex(store, {}, store.me), store.static.capital[store.me]);
  assert.equal(stateV.stateIndex(store, { state: 't5_b4' }, store.me), store.static.ids.states.indexOf('t5_b4'));
  const sn = store.static.stateNation;
  const ownS = sn.indexOf(store.me), forS = sn.findIndex((n) => n !== store.me && n >= 0);
  for (const s of [ownS, forS]) {
    const m = stateV.stateModel(store, tables, store.me, s);
    const d = await detail('state', store.static.ids.states[s]);
    clean(`state head ${s}`, stateV.headHtml(m));
    for (const t of stateV.TABS) clean(`state ${s} ${t.id}`, stateV.tabHtml(t.id, store, tables, m, d, 'grain'));
    const acts = stateV.marketActionsHtml(store, tables, m, 'grain');
    clean(`state ${s} actions`, acts);
    if (m.own) { assert.match(acts, /data-act="guarantee"/); assert.match(acts, /data-act="ban"/); assert.match(acts, /data-act="store"/); }
    else {
      assert.doesNotMatch(acts, /data-act=/, 'foreign state: read-only');
      assert.match(stateV.tabHtml('overview', store, tables, m, d), /Diplomacy with/);
    }
  }
  // markets tab: prices carry price:s:g, buildings tab carries buse / bprofit explains for the state's buildings
  const m = stateV.stateModel(store, tables, store.me, ownS);
  assert.match(stateV.tabHtml('markets', store, tables, m), new RegExp(`data-explain="price:${m.sid}:`));
  const bs = store.lists.buildings.filter((b) => b.state === ownS);
  const bt = stateV.tabHtml('buildings', store, tables, m);
  for (const b of bs) assert.ok(bt.includes(`data-explain="bprofit:${b.id}"`), `profit tooltip ${b.id}`);
});

// ---------------------------------------------------------------- T4 building page

test('T4: building page: idle ⇒ warn "idle" + timer; worn capacity hatched with −x%; planner replaces disabled actions', async () => {
  const A = store.snap.arrays, list = store.lists.buildings;
  assert.equal(building.buildingIndex(store, {}, store.me), list.findIndex((b) => store.static.stateNation[b.state] === store.me));
  assert.equal(building.buildingIndex(store, { building: list[3].id }, store.me), 3);
  let idle = -1, worn = -1;
  for (let i = 0; i < list.length; i++) {
    if (idle < 0 && !A.bClosed[i] && A.bBuilt[i] > 0 && A.bRun[i] < 1) idle = i;
    if (worn < 0 && A.bBuilt[i] > 0 && A.bCap[i] < A.bBuilt[i]) worn = i;
  }
  assert.ok(idle >= 0, 'a building with idle capacity on test5 by week 13');
  const chipHtml = building.idleChip(A, idle, list[idle].id);
  assert.match(chipHtml, /tn-warn/); assert.match(chipHtml, /idle/); assert.match(chipHtml, /data-ic="timer"/);
  assert.match(chipHtml, new RegExp(`data-explain="decay:${list[idle].id}"`));
  for (const i of [idle, worn].filter((x) => x >= 0)) {
    const bid = list[i].id;
    const d = { rec: await detail('building', String(i)), bprofit: await detail('explain', `bprofit:${bid}`),
      buse: await detail('explain', `buse:${bid}`), decay: await detail('explain', `decay:${bid}`) };
    const html = building.headerHtml(store, tables, i) + building.pageHtml(store, tables, store.me, i, d);
    clean(`building ${bid}`, html);
    if (list[i].type !== 'plots' && !list[i].plot) assert.match(html, /data-open="planner"/);
    assert.doesNotMatch(html, /disabled title="not yet:/);
    assert.match(html, new RegExp(`data-explain="bprofit:${bid}"`));
    if (i === worn) { assert.match(html, /class="lost"/); assert.match(html, /−\d/); }
  }
  // the profit ledger shows the bprofit lines in order with the exact total
  const e = await detail('explain', `bprofit:${list[0].id}`);
  const led = building.ledgerHtml(e);
  for (const l of e.lines) if (l.value !== 0 || l.key !== 'other') assert.ok(led.includes(l.label), `ledger line ${l.key}`);
});

// ---------------------------------------------------------------- T6 trade

test('T6: a preview comes before every exception; cancel sends nothing; remove sends at once', async () => {
  ctx.sent.length = 0; ctx.bus.events.length = 0;
  let seen = null;
  const ok1 = await trade.exceptionFlow(ctx, { good: 'cloth', kind: 'protect' }, async (pv) => { seen = pv; assert.equal(ctx.sent.length, 0, 'nothing sent before the preview is answered'); return true; });
  assert.ok(ok1 && seen && seen.title === 'Tariff exception');
  assert.deepEqual(ctx.sent, [{ kind: 'tariffException', args: { good: 'cloth', kind: 'protect' } }]);
  assert.ok(ctx.bus.events.some((x) => x.type === 'preview'));
  ctx.sent.length = 0;
  assert.equal(await trade.exceptionFlow(ctx, { good: 'cloth', kind: 'embargo' }, async () => false), false);
  assert.equal(ctx.sent.length, 0);
  await trade.exceptionFlow(ctx, { good: 'cloth', kind: null }, async () => { throw new Error('no preview for a removal'); });
  assert.deepEqual(ctx.sent, [{ kind: 'tariffException', args: { good: 'cloth', kind: null } }]);
  clean('preview', trade.previewHtml(seen, { good: 'cloth', kind: 'protect' }));
});

test('T6: routes: 20 largest by flow × landed (worker Flows order); row text from the latest trade record', async () => {
  const flows = await detail('overlay', 'flows', {});
  const recs = await detail('reasons', null, { kinds: ['trade'], limit: 200 });
  const map = trade.routeReasonMap(recs);
  const html = trade.routesHtml(store, tables, flows, map);
  clean('routes', html);
  const rows = (html.match(/<tr data-key=/g) ?? []).length;
  assert.equal(rows, Math.min(20, flows.arrows.length));
  for (let i = 1; i < flows.arrows.length; i++) assert.ok(flows.arrows[i - 1].value >= flows.arrows[i].value, 'worker order: value descending');
  // the map keeps the latest record per route
  const m2 = trade.routeReasonMap([{ week: 3, kind: 'trade', act: 'raise', target: { id: 'grain' }, where: { from: 'a', to: 'b' }, i: 1 },
    { week: 5, kind: 'trade', act: 'cut', target: { id: 'grain' }, where: { from: 'a', to: 'b' }, i: 0 }]);
  assert.equal(m2.get('grain|a|b').act, 'cut');
  const end = (x) => (x < 0 ? store.static.regions[-1 - x] : store.static.ids.states[x]);
  const withRec = flows.arrows.slice(0, 20).filter((a) => map.has(`${a.good}|${end(a.src)}|${end(a.dst)}`)).length;
  assert.ok(withRec > 0, 'the reason ring holds moves for the shown routes');
  assert.equal(html.split('steady: no change recorded').length - 1, Math.min(20, flows.arrows.length) - withRec, 'every route with a record shows its text');
});

test('T6: tariff panel, by-good, overrides render clean; tariff level read from the tariff explain entry; override form rules', async () => {
  const e = await detail('explain', `tariff:${ctx.meId}:grain`);
  const lv = trade.levelOf(e);
  assert.equal(lv, 0, 'test5 starts at free trade');
  const tp = trade.tariffHtml(store, tables, store.me, lv);
  clean('tariff', tp);
  assert.match(tp, /data-level="0" class="on"/);
  clean('by good', trade.byGoodHtml(trade.byGoodModel(store, tables, store.me), 'grain'));
  clean('overrides', trade.overridesHtml(store, tables, store.me));
  assert.deepEqual(trade.overrideArgs({ kind: 'guarantee', state: 't5_a1', good: 'grain', weeks: '26' }), { kind: 'guarantee', state: 't5_a1', good: 'grain', weeks: 26 });
  assert.ok(trade.overrideArgs({ kind: 'guarantee', state: '', good: 'grain', weeks: 26 }).error);
  assert.ok(trade.overrideArgs({ kind: 'export_ban', weeks: 27 }).error);
  assert.ok(trade.overrideArgs({ kind: 'export_ban', good: '', state: '', weeks: 4 }).error, 'no good chosen: refused (never all goods by default)');
  assert.deepEqual(trade.overrideArgs({ kind: 'export_ban', good: '*', state: '', weeks: 4 }), { kind: 'export_ban', good: null, state: null, weeks: 4 });
});

// ---------------------------------------------------------------- T7 overseas

test('T7: overseas: one card per region (table order); appetite > 100% ⇒ warn + "sagging"; market "not yet" without the detail', () => {
  const regs = overseas.regionModel(store, tables);
  assert.deepEqual(regs.map((r) => r.rid), store.static.regions);
  for (const r of regs) clean(`region ${r.rid}`, overseas.regionCardHtml(r, null, store, tables));
  assert.match(overseas.regionCardHtml(regs[0], null, store, tables), /not yet/);
  const a = overseas.appetiteChip(1.2);
  assert.match(a, /tn-warn/); assert.match(a, /sagging/); assert.match(a, /data-ic="warning"/);
  assert.doesNotMatch(overseas.appetiteChip(0.8), /tn-warn|sagging/);
  const withMarket = overseas.regionCardHtml(regs[0], { purse: 1000, appetite: 1.1, goods: [{ good: 'grain', price: 1.2, normal: 1, glut: 1 }] }, store, tables);
  clean('region with market', withMarket);
  assert.match(withMarket, /sagging/);
});
