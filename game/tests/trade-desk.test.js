import { economyFixture } from './economy-fixture.js';
// Trade desk (markets-trade.md, Screens): the Trade tab answers what is short or in surplus, which routes would pay, what stops
// them, and carries the lever. Route quotes come from core/trade/traders.js quoteTrade (priced as the traders price candidates);
// the screen's status and levers are ui/screens/tradedesk.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import * as traders from '../core/trade/traders.js';
import * as tariffs from '../core/trade/tariffs.js';
import { answerDetail } from '../worker/detail.js';
import { quoteStatus, deskModel, deskListHtml, actsHtml, tariffFix, blockedHtml, ledgerHtml, profitOf, costOf, leversOf, bestMoves, movesHtml, gapBarHtml } from '../ui/screens/tradedesk.js';
import { rateOf, LEVELS } from '../ui/screens/trade.js';

const MAPS = new URL('../maps/', import.meta.url);
const { tables: T5 } = await loadTables([new URL('testmodel/', MAPS), economyFixture('chain')]);
const sim0 = () => { const sim = createSim({ tables: T5, tablesHash: 'h', seed: '1', startYear: 1836 }); for (let w = 0; w < 6; w++) runWeek(sim); return sim; };
const allGoods = T5.goods.rows.map((_, i) => i);
const quote = (sim, n = 0) => traders.quoteTrade({ world: sim.world, tables: sim.tables }, n, allGoods);

test('quoteTrade: every quote adds up (price + freight + duty - subvention + fee + margin = landed) and pay = buyer - landed', () => {
  const sim = sim0(), q = quote(sim);
  assert.ok(q.length > 0);
  let n = 0;
  for (const x of q) for (const side of [x.imp, x.exp]) for (const r of side.quotes) {
    const p = r.parts, sum = p.src + p.freight + p.fee + p.impDuty + p.expDuty - p.sub + p.margin;
    assert.ok(Math.abs(sum - r.landed) < 1e-9 * Math.max(1, r.landed), `parts add up (${sum} vs ${r.landed})`);
    assert.ok(Math.abs(r.buyer - r.landed - r.pay) < 1e-9 * Math.max(1, r.buyer));
    n++;
  }
  assert.ok(n > 10, 'quotes for several partners');
  const reply = answerDetail({ sim, me: 0 }, { what: 'tradeDesk', args: { goods: [T5.goods.rows[q[0].good].id] } });
  assert.equal(reply.length, 1);
  assert.equal(typeof reply[0].imp.at, 'string', 'the worker sends ids, not indices');
});

test('player goal: a route stopped by your own tariff; the lever the screen offers makes it pay next quote', () => {
  const sim = sim0(), w = sim.world, nG = w.dims.nGoods;
  w.nations.tariffLevel[0] = 2;   // Protectionism: import tariffs up to 50%
  // The tariff lever is for inactive routes. Live ones report winding down first.
  for (const route of w.trade.routes) route.flow = 0;
  // an inactive cross-border import that pays at no tariff but not at Maximum Tariffs
  for (let g = 0; g < nG; g++) { tariffs.setLevel(w, 'import', 0, g, 0); }
  const free = quote(sim);
  const pick = free.flatMap((x) => x.imp.quotes.map((r) => ({ g: x.good, r }))).find(({ r }) => r.partner !== 0 && r.region < 0 && !r.block && r.pay > 0 && r.pay < 0.5 * r.parts.src * 0.9);
  assert.ok(pick, 'a paying import whose margin a 50% tariff would wipe out');
  assert.equal(tariffs.setLevel(w, 'import', 0, pick.g, 3), null);
  const r1 = quote(sim).find((x) => x.good === pick.g).imp.quotes.find((r) => r.src === pick.r.src);
  const st = quoteStatus(r1, 'imp');
  assert.equal(st.key, 'tariff'); assert.equal(st.whose, 'mine');
  const trow = { imp: 3, exp: 1, impLock: { locked: false }, expLock: { locked: false } };
  const fix = tariffFix(st, r1, 'imp', trow, LEVELS[2].caps, rateOf);
  assert.ok(fix && fix.enough && fix.level < 3, 'the screen offers a cut that is enough');
  const html = actsHtml(r1, st, { tables: T5, row: { gid: T5.goods.rows[pick.g].id, name: 'x' }, dir: 'imp', trows: new Map([[T5.goods.rows[pick.g].id, trow]]), caps: LEVELS[2].caps, rateOf, steps: {} });
  assert.match(html, new RegExp(`data-lvl="${fix.level}"`));
  assert.equal(tariffs.setLevel(w, 'import', 0, pick.g, fix.level), null, 'inside the grace week the level can move again');
  const r2 = quote(sim).find((x) => x.good === pick.g).imp.quotes.find((r) => r.src === pick.r.src);
  assert.ok(r2.pay >= 0, `after the cut the route pays (${r2.pay})`);
});

test('player goal: an embargo on a good blocks its imports; the screen offers Lift embargo', () => {
  const sim = sim0(), w = sim.world;
  const g = quote(sim).find((x) => x.imp.quotes.some((r) => r.partner !== 0 && r.region < 0)).good, gid = T5.goods.rows[g].id;
  w.trade.exceptions.push({ nation: T5.nations.rows[0].id, good: gid, kind: tariffs.EXCEPTION.EMBARGO });
  const r = quote(sim).find((x) => x.good === g).imp.quotes.find((x) => x.partner !== 0 && x.region < 0);
  assert.equal(r.block, 'embargo_good');
  const st = quoteStatus(r, 'imp');
  assert.equal(st.key, 'blocked');
  assert.match(actsHtml(r, st, { tables: T5, row: { gid, name: gid }, dir: 'imp' }), /data-exc="" data-good="/);
});

const Q = (o) => ({ src: 's', dst: 'd', region: false, partner: 'other', parts: { src: 1, freight: 0.1, fee: 0.01, impDuty: 0, expDuty: 0, sub: 0, margin: 0.03 }, landed: 1.14, buyer: 1.2, pay: 0.06, block: null, flow: 0, waiting: 0, dear: { state: 'd', mine: true, mode: 'road' }, ...o });
test('quoteStatus: blocked, running, waiting, pays, then price, freight, tariff (whose), thin', () => {
  assert.equal(quoteStatus(Q({ block: 'embargo' }), 'imp').key, 'blocked');
  assert.equal(quoteStatus(Q({ flow: 5 }), 'imp').key, 'running');
  assert.equal(quoteStatus(Q({ flow: 5, waiting: 3 }), 'imp').key, 'waiting');
  assert.equal(quoteStatus(Q(), 'imp').key, 'pays');
  assert.equal(quoteStatus(Q({ buyer: 0.9, pay: -0.24 }), 'imp').key, 'price');
  assert.equal(quoteStatus(Q({ buyer: 1.05, pay: -0.09 }), 'imp').key, 'freight');
  const t = quoteStatus(Q({ buyer: 1.2, pay: -0.1, parts: { src: 1, freight: 0.1, fee: 0.01, impDuty: 0.16, expDuty: 0, sub: 0, margin: 0.03 } }), 'imp');
  assert.deepEqual([t.key, t.whose], ['tariff', 'mine']);
  assert.equal(quoteStatus(Q({ buyer: 1.2, pay: -0.1, parts: { src: 1, freight: 0.1, fee: 0.01, impDuty: 0.16, expDuty: 0, sub: 0, margin: 0.03 } }), 'exp').whose, 'theirs', 'exporting, the import duty is theirs');
  assert.equal(quoteStatus(Q({ buyer: 1.12, pay: -0.02 }), 'imp').key, 'thin');
});

test('levers: freight builds the carrier where it is dearest (yours only); their tariff opens Diplomacy; a running import can be stopped', () => {
  const T = { buildings: { rows: [{ id: 'wagonyard', name: 'Wagon yard' }, { id: 'port', name: 'Port' }] }, nations: { rows: [{ id: 'other', name: 'Other' }] }, states: { rows: [{ id: 'd', name: 'Dee' }] } };
  const row = { gid: 'grain', name: 'Grain' }, fr = Q({ buyer: 1.05, pay: -0.09 });
  assert.match(actsHtml(fr, quoteStatus(fr, 'imp'), { tables: T, row, dir: 'imp' }), /data-build-direct='\{&quot;type&quot;:&quot;wagonyard&quot;,&quot;state&quot;:&quot;d&quot;\}'/);
  const far = Q({ buyer: 1.05, pay: -0.09, dear: { state: 'd', mine: false, mode: 'sea' } });
  assert.doesNotMatch(actsHtml(far, quoteStatus(far, 'imp'), { tables: T, row, dir: 'imp' }), /data-build-direct/);
  const th = Q({ buyer: 1.2, pay: -0.1, parts: { src: 1, freight: 0.1, fee: 0.01, impDuty: 0, expDuty: 0.16, sub: 0, margin: 0.03 } });
  assert.match(actsHtml(th, quoteStatus(th, 'imp'), { tables: T, row, dir: 'imp' }), /data-open="diplomacy"/);
  const run = Q({ flow: 4 });
  assert.match(actsHtml(run, quoteStatus(run, 'imp'), { tables: T, row, dir: 'imp', nid: 'me' }), /data-tov='\{&quot;kind&quot;:&quot;embargo&quot;,&quot;target&quot;:&quot;other&quot;,&quot;good&quot;:&quot;grain&quot;/);
});

test('desk model and lists: short and surplus from the Market rows, at most four columns, blocked routes with their gain', () => {
  const mm = { categories: [{ rows: [
    { gid: 'grain', name: 'Grain', supply: 10, demand: 30, price: 1, short: true, unfilled: 5 },
    { gid: 'iron', name: 'Iron', supply: 50, demand: 20, price: 2 },
    { gid: 'wood', name: 'Wood', supply: 20, demand: 20.1, price: 1 },
  ] }] };
  const fr = Q({ buyer: 1.05, pay: -0.09 });
  const desk = [{ good: 'grain', imp: { at: 'd', need: 20, quotes: [fr, Q({ src: 'x', flow: 3 })] }, exp: { at: 'd', spare: 0, quotes: [] } },
    { good: 'iron', imp: { at: 'd', need: 0, quotes: [] }, exp: { at: 'd', spare: 30, quotes: [Q({ dst: 'y' })] } }];
  const m = deskModel(mm, desk);
  assert.deepEqual(m.short.map((r) => r.gid), ['grain']); assert.deepEqual(m.spare.map((r) => r.gid), ['iron']);
  assert.equal(m.short[0].qty, 20); assert.equal(m.short[0].st.key, 'running', 'a running route leads the row');
  assert.equal(m.blocked.length, 1); assert.equal(m.blocked[0].st.key, 'freight');
  const T = { states: { rows: [{ id: 'd', name: 'Dee' }] }, nations: { rows: [{ id: 'other', name: 'Other' }] } };
  const html = deskListHtml(m.short, 'imp', { tables: T, opened: new Set(['imp:grain']), done: new Map([['imp:grain', { what: 'Build Wagon yard', week: 3, pay: -0.09, qk: 's>d' }]]) });
  assert.equal((html.match(/<div class="pn-hd">(.*?)<\/div><\/div>/)?.[1].match(/<div/g) ?? []).length, 4, 'header: four columns');
  assert.match(html, /Build Wagon yard \(wk 3\) \u00b7 profit before \u2212£0\.09, now <b>\u2212£0\.06<\/b>/, 'the last lever pulled shows on the row: profit before and now');
  assert.match(html, /Revenue<\/span><span class="n"[^>]*>Cost<\/span>/, 'partner lines read revenue, cost, profit');
  assert.match(html, /Into Dee/);
  assert.match(blockedHtml(m, { tables: T }), /Freight <b>1<\/b>/);
});

test('a running route that no longer covers its costs reads Winding down; a good no trader carries reads Not traded', () => {
  assert.equal(quoteStatus(Q({ flow: 5, buyer: 1.0, pay: -0.14 }), 'imp').key, 'winding');
  const mm = { categories: [{ rows: [{ gid: 'clipper', name: 'Clippers', supply: 0, demand: 10, price: 5 }] }] };
  assert.equal(deskModel(mm, []).short[0].st.key, 'none');
  assert.equal(deskModel(mm, null).short[0].st, null, 'still loading: no status yet');
});

test('a good row leads with the largest route that still pays, not a larger one winding down', () => {
  const mm = { categories: [{ rows: [{ gid: 'ore', name: 'Ore', supply: 0, demand: 10, price: 1 }] }] };
  const big = Q({ src: 'a', flow: 9, buyer: 1.0, pay: -0.14 }), ok = Q({ src: 'b', flow: 2 });
  const m = deskModel(mm, [{ good: 'ore', imp: { at: 'd', need: 10, quotes: [big, ok] }, exp: { at: 'd', spare: 0, quotes: [] } }]);
  assert.equal(m.short[0].best.src, 'b');
  assert.equal(m.short[0].st.key, 'running');
});

test('a route reads as an account: revenue, each cost, cost, profit (revenue - cost), and the weekly profit when running; levers show before and after', () => {
  const q = Q({ flow: 10, buyer: 1.37, pay: -0.01, landed: 1.38, parts: { src: 1.21, freight: 0.04, fee: 0.01, impDuty: 0.06, expDuty: 0, sub: 0, margin: 0.06 } });
  assert.ok(Math.abs(costOf(q) - 1.32) < 1e-9); assert.ok(Math.abs(profitOf(q) - 0.05) < 1e-9);
  const T = { states: { rows: [{ id: 's', name: 'Ess' }, { id: 'd', name: 'Dee' }] } };
  const led = ledgerHtml(q, 'imp', T);
  for (const re of [/Revenue: sells in Dee/, /Buy in Ess/, /Freight<\/span><b>£0\.04/, /Tariff, yours<\/span><b>£0\.06/, /Cost<\/span><b>£1\.32/, /Profit<\/span><b>\+£0\.05/, /Carried 10 a week<\/span><b>\+£0\.50 \/wk/]) assert.match(led, re);
  const tq = Q({ buyer: 1.2, pay: -0.1, parts: { src: 1, freight: 0.1, fee: 0.01, impDuty: 0.16, expDuty: 0, sub: 0, margin: 0.03 } });
  const st = quoteStatus(tq, 'imp'), trow = { imp: 3, exp: 1, impLock: { locked: false }, expLock: { locked: false } };
  const html = actsHtml(tq, st, { tables: {}, row: { gid: 'g', name: 'G' }, dir: 'imp', trows: new Map([['g', trow]]), caps: LEVELS[2].caps, rateOf, steps: {} });
  assert.match(html, /Your tariff £0\.16 <b class="ar">\u2192<\/b> <b>£0\.0\d<\/b> a unit \u00b7 profit \u2212£0\.07 <b class="ar">\u2192<\/b> <b>\+£0\.0\d<\/b>/);
});

test('levers carry their weekly money and catch; Best moves ranks them; the bar splits the price gap', () => {
  const trow = { imp: 3, exp: 1, impLock: { locked: false }, expLock: { locked: false } };
  const blocked = Q({ src: 'a', buyer: 1.2, pay: -0.1, parts: { src: 1, freight: 0.1, fee: 0.01, impDuty: 0.16, expDuty: 0, sub: 0, margin: 0.03 } });
  const running = Q({ src: 'b', flow: 10, parts: { src: 1, freight: 0.05, fee: 0.01, impDuty: 0.04, expDuty: 0, sub: 0, margin: 0.03 } });
  const row = { gid: 'g', name: 'G', dir: 'imp', qty: 20, side: { at: 'd' }, quotes: [blocked, running] };
  const ctx = { tables: {}, row, dir: 'imp', trows: new Map([['g', trow]]), caps: LEVELS[2].caps, rateOf, steps: {} };
  const t = leversOf(blocked, quoteStatus(blocked, 'imp'), ctx).find((l) => l.kind === 'tariff');
  assert.ok(t.perWeek > 0 && t.upTo, 'a priced ceiling: the shortage a week x the profit after the cut');
  assert.match(t.side, /Tariff income \u2212£0\.\d\d\/wk on routes running now\. Locked 13 weeks/, 'the catch: duty given up on the running route, and the lock');
  const stop = leversOf(running, quoteStatus(running, 'imp'), { ...ctx, nid: 'me' }).find((l) => l.kind === 'stop');
  assert.ok(stop.perWeek < 0); assert.match(stop.side, /10 a week less G here/);
  const m = { short: [row], spare: [] }, mv = bestMoves(m, ctx);
  assert.equal(mv.length, 1); assert.equal(mv[0].l.kind, 'tariff', 'Stop is never a best move');
  assert.match(movesHtml(mv, ctx), /data-lvl="\d"/);
  const bar = gapBarHtml(blocked);
  assert.match(bar, /Gap £0\.20/); assert.match(bar, /Loss £0\.07/); assert.match(bar, /td-gapm/);
  assert.match(gapBarHtml(Q({ buyer: 0.9 })), /No price gap/);
});
