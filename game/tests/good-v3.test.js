// The good screens in Victoria 3's layout (design ai-and-ui.md): the hover card's three boxes, the panel's four tabs in V3 order, and
// the outliner Goods section built from the pinned goods. Walks the player's goal: see a good's market, act on it, pin it.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHost } from '../worker/host.js';
import { IN, OUT } from '../worker/protocol.js';
import { loadTables } from '../data/load.js';
import { createStore } from '../ui/store.js';
import * as good from '../ui/screens/good.js';
import { goodHoverHtml, hoverModel, mktBoxHtml, consumedHtml } from '../ui/screens/goodcard.js';
import { needsOf, typeRows, worldOrders, methodRows } from '../ui/screens/gmodel.js';
import { goodsRows } from '../ui/screens/outline.js';
import { marketModel } from '../ui/screens/market.js';

const GAME = new URL('../', import.meta.url);
const SRC = [new URL('data/tables/', GAME).href, new URL('data/aurelith/', GAME).href];
let store, tables, me;
const plain = (h) => h.replace(/<[^>]*>/g, ' ');

before(async () => {
  const out = [];
  const h = createHost({ post: (m) => out.push(m) });
  await h.handle({ type: IN.INIT, seed: '1', sources: SRC, checks: false });
  store = createStore();
  store.ready(out.find((m) => m.type === OUT.READY));
  out.length = 0; await h.handle({ type: IN.STEP, weeks: 1 }); store.snapshot(out.find((m) => m.type === OUT.SNAPSHOT));
  ({ tables } = await loadTables(SRC.map((s) => new URL(s))));
  me = store.me ?? 0;
});

const made = () => store.static.ids.goods.find((g) => typeRows(store, tables, me, g, 'output').some((t) => t.levels > 0) && !(store.static.ids.services ?? []).includes(g));

test('price box: price with % against base, then balance, sell orders, buy orders; N/A without a price', () => {
  const b = mktBoxHtml({ title: 'Your Market', price: 318.7, base: 200, supply: 32, demand: 58 });
  assert.match(b, /£319/); assert.match(b, /\+59%/); assert.match(plain(b), /−26[\s\S]*32[\s\S]*58/);
  assert.match(mktBoxHtml({ title: 'Local Price' }), /N\/A/);
});

test('hover card: Local, Market and World boxes, rank, makers, pop needs, taxes and tariffs, price box', async () => {
  const g = made();
  const ctx = { store, tables, me };
  const h = await hoverModel(ctx, g, null);
  const html = goodHoverHtml(h);
  for (const s of ['Local Price', 'World Market', 'Market', 'Producing', 'Market Price']) assert.ok(html.includes(s), s);
  assert.match(html, /gx-boxes[\s\S]*gx-box na/, 'no state: the Local Price box reads N/A');
  assert.ok(!/\b(NaN|undefined)\b/.test(plain(html)));
  const w = worldOrders(store, g);
  assert.ok(w.supply >= (h.market.supply ?? 0) - 1e-9, 'the world sells at least what your market sells');
  const sid = store.static.ids.states[store.static.capital[me]];
  const atState = await hoverModel(ctx, g, sid);
  if (atState.local) assert.ok(Number.isFinite(atState.local.price), 'from a state: its local price');
});

test('industrial goods have no household orders in the estimated breakdown', () => {
  for (const id of ['iron', 'steel', 'tools']) {
    assert.deepEqual(needsOf(tables, id), []);
    const m = { ...good.goodModel(store, tables, me, id), row: { demand: 40 }, facts: null };
    for (const hh of [null, { qty: 0, rows: [] }]) {
      const html = good.soldBoughtHtml(m, hh);
      assert.doesNotMatch(html, /Pop Needs|Pops and/);
      assert.match(html, /Other buyers/);
    }
  }
  assert.ok(needsOf(tables, 'paper').some(n => n.id === 'household_goods'));
});

test('pop needs read as standards of living, and a good no need buys says so', () => {
  const n = needsOf(tables, 'grain');
  assert.ok(n.some((x) => x.name === 'Staple food' && x.from === 'Subsistence' && x.to === 'Prosperous'));
  assert.match(consumedHtml(n), /Consumed by/);
  assert.match(consumedHtml([]), /No pop need/);
});

test('good panel: four tabs in V3 order, each renders clean; Market has Sold by / Bought by with + to build', () => {
  const g = made();
  assert.deepEqual(good.GOOD_TABS.map(([k]) => k), ['world', 'mine', 'local', 'apps']);
  const m = good.goodModel(store, tables, me, g);
  for (const [tab] of good.GOOD_TABS) {
    const html = good.goodHtml(m, { tab }, { world: { ov: null, abroad: [] } });
    assert.ok(!/\b(NaN|undefined)\b/.test(plain(html)), tab);
  }
  const mine = good.goodHtml(m, { tab: 'mine' }, { hh: { qty: 1, rows: [] } });
  assert.match(mine, /in the <b>[^<]+ Market<\/b>/);
  assert.match(mine, /Sell Orders[\s\S]*Buy Orders/); assert.match(mine, /Pop Needs/);
  assert.match(mine, /class="gd-plus" data-build-direct=/, 'a maker type can be built from Sold by');
  assert.match(mine, /Best partners for this good/);
  if (m.tariff) assert.match(mine, /data-lvl="1"[^>]*data-dir="import"/, 'the tariff steps act from the Market tab');
  const local = good.goodHtml(m, { tab: 'local' });
  assert.match(local, /Market Price: <b>/); assert.equal((local.match(/class="gd-lrow/g) ?? []).length, m.local.length);
  const apps = good.goodHtml(m, { tab: 'apps' });
  assert.match(apps, /Can be produced by[\s\S]*Production Methods producing[\s\S]*Can be used by/);
  const pm = methodRows(store, tables, me, g);
  assert.ok(pm.active.length > 0 && pm.active.every((u) => u.sites > 0));
  assert.equal(good.goodHtml(m, { tab: 'uses' }), apps, 'an old saved tab opens Applications');
});

test('Local Prices: + to build only in states that hold the deposit, land or climate the maker needs', async () => {
  const { needOf } = await import('../ui/screens/planner.js');
  let seen = 0;
  for (const g of store.static.ids.goods) {
    const m = good.goodModel(store, tables, me, g);
    if (!m.buildType) continue;
    const need = needOf(tables, m.buildType.type), local = good.goodHtml(m, { tab: 'local' });
    for (const x of m.local) {
      const holds = !need || need.has(tables.states.rows.find((r) => r.id === x.sid));
      assert.equal(x.host, holds, `${g} in ${x.sid}`);
      const row = local.split('data-key=').find((c) => c.includes(`>${x.name}<`)) ?? '';
      if (need && !holds) { seen++; assert.ok(!row.includes('gd-plus'), `no + for ${g} in ${x.name}`); }
    }
  }
  assert.ok(seen > 0, 'some state of yours lacks some deposit or land');
});

test('pin star: unpinned offers data-watch at the capital, pinned offers data-unwatch', () => {
  const g = made(), m = good.goodModel(store, tables, me, g);
  assert.match(good.headerHtml(m), /data-watch='[^']*&quot;kind&quot;:&quot;price&quot;/);
  assert.match(good.headerHtml({ ...m, pinned: true }), /data-unwatch=/);
});

test('outliner Goods: one row per pinned good from the Market rows, with % against base', () => {
  const g = made(), mm = marketModel(store, tables, me);
  const rows = goodsRows(mm, [{ kind: 'price', good: g, state: 'x', cond: null }, { kind: 'price', good: 'no-such-good' }]);
  assert.equal(rows.length, 1); assert.equal(rows[0].gid, g);
  if (rows[0].vs != null) assert.ok(Math.abs(rows[0].vs - (rows[0].price / rows[0].base - 1)) < 1e-12);
});
