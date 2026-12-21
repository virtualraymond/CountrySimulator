import { economyFixture } from './economy-fixture.js';
// P9 U4-U6 screen checks (specs/P9-screens.md s.8 T3 State view, T4 Building page, T5 Market + good card + price
// tooltip, T6 Trade, T7 Overseas; G2 / G3 on the generated HTML). Node, no DOM: the screens' pure render parts are fed
// a real worker host on chain (one seed, 13 weeks, checks off: the ledger is the core packages' job).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHost } from '../worker/host.js';
import { IN, OUT } from '../worker/protocol.js';
import { loadTables } from '../data/load.js';
import { createStore } from '../ui/store.js';
import { PAIR_RE } from '../ui/kit/tone.js';
import { INVEST } from '../core/finance/investment.js';
import { LAW_CAPS, LEVEL_FRACTION, OVERRIDE_WEEKS as CORE_OVERRIDE_WEEKS, EXCEPTION } from '../core/trade/tariffs.js';
import { crossBorder } from '../ui/screens/crossborder.js';
import { comingChip, flagChip, DEMAND_GROWTH, priceId } from '../ui/kit/pricetip.js';
import * as market from '../ui/screens/market.js';
import * as goodcard from '../ui/screens/goodcard.js';
import * as stateV from '../ui/screens/state.js';
import * as building from '../ui/screens/building.js';
import * as trade from '../ui/screens/trade.js';
import * as overseas from '../ui/screens/overseas.js';

const GAME = new URL('../', import.meta.url);
const SRC = [new URL('maps/testmodel/', GAME).href, economyFixture('chain').href];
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
  assert.deepEqual(trade.LEVELS.map((x) => x.caps), LAW_CAPS.map((c) => ({ ...c })));
  assert.deepEqual(trade.LEVEL_STEPS.map((s) => s.frac), [1, 0.5, 0.25, 0, 0.25, 0.5, 1]);
  assert.deepEqual([0, 1, 2, 3].map((i) => LEVEL_FRACTION[i]), [0, 0.25, 0.5, 1]);
  assert.equal(trade.OVERRIDE_WEEKS, CORE_OVERRIDE_WEEKS);
  assert.deepEqual(trade.EXC.map((x) => x.kind).sort(), Object.values(EXCEPTION).sort());
});

test('T5: market rows by category then services; V3 panel columns (good, rank, price, balance with an unfilled mark, sell / buy); filters', () => {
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
  assert.ok(/c-price/.test(html) && /class="pc px-/.test(html), 'V3 panel: the price chip (£, % from base, bar) is a column of the goods row');
  // a goods row has at most five number columns, and every old action still renders in its unfolded part
  const firstRow = html.slice(html.indexOf('class="pn-row mk-row'), html.indexOf('<div class="pn-det">'));
  assert.ok((firstRow.match(/class="c-[a-z]+ n"/g) ?? []).length <= 5, 'at most five number columns in a goods row (design/ai-and-ui.md)');
  for (const c of ['c-uf', 'c-bal', 'c-sell', 'c-buy']) assert.ok(firstRow.includes(c), `goods row shows ${c}`);
  const short = { ...m.categories[0].rows[0], gid: 'glass', name: 'Glass', supply: 0, demand: 3, stock: 0, makers: [{ type: 'glassworks', name: 'Glassworks', sites: 0 }], service: false };
  const sh = market.marketHtml({ ...m, categories: [{ cat: 'staple', rows: [short] }], services: [] }, 'all');
  assert.match(sh, /pn-det[\s\S]*data-open="planner"[\s\S]*Build/); assert.match(sh, /data-open="trade"[^>]*overrides/); assert.match(sh, /Routes/);
  // filters keep exactly the flagged rows
  const all = m.categories.flatMap((c) => c.rows);
  assert.deepEqual(all.filter((r) => market.keep(r, 'import')).map((r) => r.gid), all.filter((r) => r.imports > 0).map((r) => r.gid));
  // the nation row counts border-crossing shipments only (trade.js crossBorder); a route between two own states is neither
  const xb = crossBorder(store, store.me), g = store.static.ids.goods.indexOf(goods[0]);
  assert.equal(all[0].imports, xb.filter((c) => c.g === g && c.dir === 'in').reduce((t, c) => t + c.qty, 0));
  assert.equal(all[0].exports, xb.filter((c) => c.g === g && c.dir === 'out').reduce((t, c) => t + c.qty, 0));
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
  await new Promise((r) => setTimeout(r, 0));   // orders are sent at once
  assert.deepEqual(ctx.sent, [{ kind: 'override', args: { kind: 'export_ban', good: 'grain', state: null, weeks: 26 } },
    { kind: 'override', args: { kind: 'guarantee', state: m.capId, good: 'grain', weeks: 26 } }]);
});

// ---------------------------------------------------------------- T3 state view

test('T3: state view: opens on the last tab used; default state = capital; every tab renders clean, own and foreign', async () => {
  assert.equal(stateV.pickTab({}, 'buildings'), 'buildings');
  assert.equal(stateV.pickTab({ tab: 'land' }, 'buildings'), 'info');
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
    if (m.own) { assert.match(acts, /data-act="guarantee"/); assert.match(acts, /data-act="ban"/); assert.match(acts, /data-act="store"/);
      // the panel acts on a dear good: build its maker in this state (direct-build handler queues it or says why not)
      const withMaker = { ...tables, methods: { rows: [{ building: 'farm', start: true, outputs: [{ good: 'grain', qty: 1 }] }] } };
      assert.match(stateV.marketActionsHtml(store, withMaker, m, 'grain'), new RegExp(`data-build-direct="\\{&quot;type&quot;:&quot;farm&quot;,&quot;state&quot;:&quot;${m.sid}&quot;\\}"`)); }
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
  // filters (Raymond, 18 Dec 2026): a Sector filter keeps only that sector's cards; clearing it brings every card back
  assert.doesNotMatch(bt, /data-bl-f="sector"/, 'V3 has no Filters block on this tab');
  assert.match(bt, /Undeveloped arable land/, 'V3 Agriculture head row');
  const cards = (h) => [...h.matchAll(/class="bc-card" data-open-building="([^"]+)"/g)].map((x) => x[1]);
  const sec = building.registryModel(store, tables, store.me, { state: ownS }).sectors.find((x) => x.id !== 'town' && x.types.some((t) => t.type !== 'plots'));
  stateV.buildingsUi.sector = sec.id;
  const only = cards(stateV.tabHtml('buildings', store, tables, m)), want = sec.types.filter((t) => t.type !== 'plots').flatMap((t) => t.items.map((it) => String(it.id)));
  stateV.buildingsUi.sector = 'all';
  assert.ok(only.length > 0 && only.every((id) => want.includes(id)), `only ${sec.id} cards: ${only}`);
  assert.deepEqual(cards(stateV.tabHtml('buildings', store, tables, m)), cards(bt), 'clearing the filter restores every card');
});

// ---------------------------------------------------------------- T4 building page

test('T4: building page: idle ⇒ warn "idle" + timer; planner replaces disabled actions', async () => {
  const A = store.snap.arrays, list = store.lists.buildings;
  assert.equal(building.buildingIndex(store, {}, store.me), list.findIndex((b) => store.static.stateNation[b.state] === store.me));
  assert.equal(building.buildingIndex(store, { building: list[3].id }, store.me), 3);
  let idle = -1;
  for (let i = 0; i < list.length; i++) {
    if (idle < 0 && !A.bClosed[i] && A.bBuilt[i] > 0 && A.bRun[i] < 1) idle = i;
  }
  assert.ok(idle >= 0, 'a building with idle capacity on chain by week 13');
  const chipHtml = building.idleChip(A, idle, list[idle].id);
  assert.match(chipHtml, /tn-warn/); assert.match(chipHtml, /idle/); assert.match(chipHtml, /data-ic="timer"/);
  assert.match(chipHtml, new RegExp(`data-explain="buse:${list[idle].id}"`));
  for (const i of [idle]) {
    const bid = list[i].id;
    const d = { rec: await detail('building', String(i)), bprofit: await detail('explain', `bprofit:${bid}`),
      buse: await detail('explain', `buse:${bid}`) };
    const html = building.headerHtml(store, tables, i) + building.pageHtml(store, tables, store.me, i, d);
    clean(`building ${bid}`, html);
    if (list[i].type !== 'plots' && !list[i].plot) assert.match(html, /data-open="planner"/);
    assert.doesNotMatch(html, /disabled title="not yet:/);
    assert.match(html, new RegExp(`data-explain="bprofit:${bid}"`));
  }
  // the profit ledger shows the bprofit lines in order with the exact total
  const e = await detail('explain', `bprofit:${list[0].id}`);
  const led = building.ledgerHtml(e);
  for (const l of e.lines) if (l.value !== 0 || l.key !== 'other') assert.ok(led.includes(l.label), `ledger line ${l.key}`);
});

// ---------------------------------------------------------------- T6 trade

test('T6: an embargo is sent at once, no dialog; lifting sends kind null; a level step sends setTariffLevel', () => {
  ctx.sent.length = 0;
  assert.equal(trade.exceptionFlow(ctx, { good: 'cloth', kind: 'embargo' }), true);
  assert.deepEqual(ctx.sent, [{ kind: 'tariffException', args: { good: 'cloth', kind: 'embargo' } }]);
  ctx.sent.length = 0;
  trade.levelFlow(ctx, { good: 'cloth', dir: 'import', level: 3 });
  assert.deepEqual(ctx.sent, [{ kind: 'setTariffLevel', args: { good: 'cloth', dir: 'import', level: 3 } }]);
  ctx.sent.length = 0;
  trade.exceptionFlow(ctx, { good: 'cloth', kind: null });
  assert.deepEqual(ctx.sent, [{ kind: 'tariffException', args: { good: 'cloth', kind: null } }]);
});

test('T6: routes: 20 largest by flow × landed (worker Flows order); row text from the latest trade record', async () => {
  const flows = await detail('overlay', 'flows', {});
  const recs = await detail('reasons', null, { kinds: ['trade'], limit: 200 });
  const map = trade.routeReasonMap(recs);
  const html = trade.routesHtml(store, tables, flows, map);
  clean('routes', html);
  const rows = (html.match(/class="pn-row tr-rt/g) ?? []).length;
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
  const m = trade.tariffModel(store, tables, store.me);
  assert.ok(m, 'the levels reach the store (lists.tariffs)');
  assert.equal(m.law, 0, 'chain starts at free trade');
  const tp = trade.tariffHtml(store, tables, store.me);
  clean('tariff', tp);
  for (const dir of ['import', 'export']) {
    const html = trade.levelControlHtml(m, m.goods[0], dir);
    assert.match(html, /data-lvl="0"[^>]*aria-pressed="true"/);
    assert.equal((html.match(/data-lvl="[123]"[^>]*disabled/g) ?? []).length, 3);
    assert.doesNotMatch(html, /data-lvl="-[123]"[^>]*disabled/);
  }
  assert.match(tp, /Free Trade allows no import tariffs/, 'a step with a zero cap says why under the law in force');
  assert.equal((tp.match(/data-lvl=/g) ?? []).length % 14, 0, 'seven steps in each of two directions, per good');
  clean('tariff plate', trade.tariffPlateHtml(store, tables, store.me));
  clean('by good', trade.byGoodHtml(trade.byGoodModel(store, tables, store.me), 'grain'));
  clean('overrides', trade.overridesHtml(store, tables, store.me));
  assert.match(trade.byGoodHtml(trade.byGoodModel(store, tables, store.me), null), /data-exc="embargo"[\s\S]*Routes[\s\S]*Orders/, 'embargo, routes and trade-order buttons sit in the unfolded By-good row');
  assert.match(trade.overridesHtml(store, tables, store.me), /data-act="override"/, 'the new trade order form keeps its Place order button');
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

// ---------------------------------------------------------------- UI rework steps 6-8: Market table, Good page, Trade overview

import * as gmodel from '../ui/screens/gmodel.js';
import * as good from '../ui/screens/good.js';
import { qtyText } from '../ui/kit/fmt.js';

test('step 6: qtyText formats quantities (0.6, 4.0, 340, 3,420, 12k, 1.4M)', () => {
  assert.equal(qtyText(0.56), '0.6'); assert.equal(qtyText(4.02), '4.0'); assert.equal(qtyText(340.4), '340');
  assert.equal(qtyText(3420), '3,420'); assert.equal(qtyText(12400), '12.4k'); assert.equal(qtyText(1.4e6), '1.4M'); assert.equal(qtyText(0), '0'); assert.equal(qtyText(NaN), '—');
});

test('step 6: market table has the Price column, rank in the unfolded row, sorts by them, and no sub-rows; GDP treemap and Food tab render clean', () => {
  const m = market.marketModel(store, tables, store.me);
  const html = market.marketHtml(m, 'all');
  assert.match(html, /Output rank/); assert.match(html, /c-price/);
  assert.doesNotMatch(html, /c-where|Short \/ glut/); assert.doesNotMatch(market.summaryHtml(m, market.marketSummary(m, store, store.me)), /Shortages|Gluts/);
  assert.match(market.summaryHtml(m, { sold: 300, offered: 590, goodsWanted: 700 }), /<b>[^<]*110[^<]*(<i>\/wk<\/i>)?<\/b><span>Balance/, 'summary balance is sell orders minus buy orders, not output minus buy orders');
  assert.match(market.balHtml({ supply: 60, demand: 49 }), /\+11<small>\+18%/); assert.match(market.balHtml({ supply: 0, demand: 3 }), /100%/); assert.match(market.balHtml({ supply: 700, demand: 5 }), /\+99%/);
  assert.ok(market.MK_SORT.bal({ supply: 1, demand: 3, supplyV: 10, wantedV: 90 }) < market.MK_SORT.bal({ supply: 0, demand: 30, supplyV: 0, wantedV: 30 }), 'balance sorts by value, not units');
  assert.match(market.actHtml({ gid: 'glass', name: 'Glass', supply: 0, demand: 3, makers: [{ type: 'glassworks', name: 'Glassworks', sites: 0 }] }), /data-open="planner"[\s\S]*data-open="trade"/); assert.equal(market.actHtml({ supply: 5, demand: 3 }), ''); assert.doesNotMatch(market.actHtml({ gid: 'bicycles', name: 'Bicycles', supply: 0, demand: 3, makers: [{ type: 'motorworks', name: 'Motor works', sites: 0, open: false }] }), /planner/); assert.equal(market.actHtml({ service: true, supply: 0, demand: 3 }), '');
  { const sh = market.marketHtml(m, 'all', null, new Set(), { sort: { key: 'bal', dir: -1 } }); const a = sh.indexOf('Sorted by'), b = sh.indexOf('mk-svc'), c = sh.indexOf('>Services<'); assert.ok(a >= 0 && c > a && b > c, 'services keep their own band below the sorted goods'); } assert.doesNotMatch(html, /data-exp=|Back to all goods/);
  clean('market table', html);
  for (const key of ['rank', 'bal']) clean(`market sorted ${key}`, market.marketHtml(m, 'all', null, new Set(), { sort: { key, dir: -1 } }));
  const items = market.gdpItems(m);
  assert.ok(items.every((i) => i.value > 0 && i.label));
  clean('gdp', market.gdpHtml(m, true)); clean('gdp shut', market.gdpHtml(m, false));
  const f = market.foodModel(store, tables, store.me, m);
  assert.ok(f.staples.every((r) => r.cat === 'staple'));
  clean('food', market.foodHtml(f));
  assert.ok(market.MK_TABS.some((t) => t.id === 'food'));
  const sum = market.summaryHtml(m, market.marketSummary(m, store, store.me));
  assert.ok(sum.includes('GDP') && sum.includes('Balance')); assert.doesNotMatch(sum, /Imports|Exports|Tariffs/);
});

test('step 7: world share ranks nations by output and shares add up; sentences state the gap; sumSeries adds weeks', () => {
  const goods = store.static.ids.goods, me = store.me;
  const g = goods.find((x) => gmodel.worldShare(store, me, x).world > 0);
  const w = gmodel.worldShare(store, me, g);
  assert.ok(w.rank >= 1 && w.share >= 0 && w.share <= 1 && w.own <= w.world);
  assert.match(gmodel.goodSentence('Cloth', { supply: 300, demand: 80, price: 9, base: 10 }), /surplus.*220 a week more.*10% under base/);
  assert.match(gmodel.goodSentence('Cloth', { supply: 80, demand: 300, price: 12, base: 10 }), /short.*220 a week more.*20% over base/);
  assert.match(gmodel.goodSentence('Cloth', { supply: 100, demand: 100, price: 10, base: 10 }), /balanced.*at its base/);
  assert.deepEqual(gmodel.sumSeries([[1, 2, null], [3, null, null]]), [4, 2, null]);
});

test('step 7: good page model: local rows per own state, producers are building rows of makers, uses list the methods', () => {
  const me = store.me, own = market.ownStates(store, me);
  for (const g of store.static.ids.goods.slice(0, 12)) {
    const rows = gmodel.localRows(store, tables, me, g);
    assert.equal(rows.length, own.length);
    assert.ok(rows.every((r) => r.explain.startsWith('price:') && (r.off == null || Number.isFinite(r.off))));
    for (const s of gmodel.producerSites(store, tables, me, g, 'output')) {
      const meth = tables.methods.rows.find((x) => x.id === s.methodId);
      assert.ok(meth.outputs.some((o) => o.good === g), `${s.id} makes ${g}`);
    }
    const u = gmodel.usesRows(store, tables, me, g);
    assert.ok(u.every((x) => ['output', 'input'].includes(x.role) && typeof x.locked === 'boolean'));
  }
});

test('step 7: good page renders every tab clean, with price chip, Build button, and a side-panel registry entry', () => {
  const me = store.me, g = store.static.ids.goods[0];
  const mdl = good.goodModel(store, tables, me, g);
  for (const [tab] of good.GOOD_TABS) clean(`good ${tab}`, good.goodHtml(mdl, { tab }, { world: { ov: null, abroad: [] } }));
  const mine = good.goodHtml(mdl, { tab: 'mine' }, { series: { fromWeek: 0, price: [1, 2, 3], supply: [3, 2, 1], demand: [1, 1, 1] } });
  assert.match(mine, /gx-box/); assert.match(mine, /Sold by/); assert.match(mine, /Bought by/); assert.match(mine, /Market Price/);
  const withBuild = good.goodHtml({ ...mdl, buildType: { type: 'farm', name: 'Farm' }, local: mdl.local.map((x) => ({ ...x, host: true })) }, { tab: 'mine' });
  assert.match(withBuild, /data-build-direct=/);
  assert.equal(good.goodHtml({ ...mdl, row: null }, { tab: 'mine' }).includes('not in the market'), true);
});

test('step 8: trade Charts: card items are positive £ a week, exports and partners come from the same border-crossing shipments, renders clean and leads the tabs', async () => {
  assert.equal(trade.TABS[0].id, 'trade');
  const m = trade.overviewModel(store, tables, store.me);
  for (const k of ['exports', 'imports', 'surplus', 'deficit', 'expPartners', 'impPartners']) assert.ok(m[k].every((i) => i.value > 0 && i.label), k);
  const tot = (a) => a.reduce((t, i) => t + i.value, 0);
  assert.ok(Math.abs(tot(m.expPartners) - tot(m.exports)) < 1e-6 * (1 + tot(m.exports)), 'export partners add up to the exports');
  assert.ok(Math.abs(tot(m.impPartners) - tot(m.imports)) < 1e-6 * (1 + tot(m.imports)), 'import partners add up to the imports');
  const sn = store.static.stateNation;
  const domestic = (store.snap.trade.routes ?? []).filter((r) => r.shipped > 0 && r.src >= 0 && r.dst >= 0 && sn[r.src] === store.me && sn[r.dst] === store.me);
  assert.equal(trade.crossBorder(store, store.me).filter((c) => domestic.includes(c.route)).length, 0, 'trade between your own states is not an export');
  const html = trade.overviewHtml(m);
  clean('trade charts', html);
  assert.equal((html.match(/class="tr-cd"/g) ?? []).length, 6, 'six V3 chart cards');
  clean('trade charts empty', trade.overviewHtml({ exports: [], imports: [], surplus: [], deficit: [], expPartners: [], impPartners: [] }));
  const rows = trade.byGoodModel(store, tables, store.me);
  clean('goods filter', trade.goodsFilterHtml(rows, 'all', 'gr'));
  const one = trade.byGoodHtml(rows, null, { search: rows[0].name });
  assert.ok(one.includes(`data-key="${rows[0].gid}"`), 'search keeps the matching good');
  assert.match(trade.byGoodHtml(rows, null, { search: 'zzzz' }), /No good matches/);
});
