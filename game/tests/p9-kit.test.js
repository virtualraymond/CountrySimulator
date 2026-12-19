// P9 U0 kit checks (specs/P9-screens.md s.12 T6: K1 band boundaries, K2 rounding line, K3 reason templates) plus
// the shell pieces that run without a DOM (fmt, tone, icons, chips, tooltip, gauge, store, bus).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { band, money, pct, num, signed, move, displayLines, sentence, clean, MINUS } from '../ui/kit/fmt.js';
import { tone, PHASE_TONE } from '../ui/kit/tone.js';
import { icon, iconTier, missingIcons } from '../ui/kit/icons.js';
import { value, notYet, delta, bandChip } from '../ui/kit/chips.js';
import { tipHtml, MAX_TIP_LINES } from '../ui/kit/tooltip.js';
import { dial, ratioGauge } from '../ui/kit/gauge.js';
import { reasonText, TEMPLATES } from '../ui/kit/reasons.js';
import { spark } from '../ui/kit/spark.js';
import { capacityBar } from '../ui/kit/bar.js';
import { table } from '../ui/kit/table.js';
import { createStore } from '../ui/store.js';
import { createBus, BUS_EVENTS } from '../ui/bus.js';
import { SCREENS } from '../ui/screens.js';
import { PHASE_IDS } from '../core/finance/banks.js';

const BAD = /\b(NaN|undefined|Infinity|null)\b|\[object/;

test('K1: band() boundaries 0.75 / 0.9 / 1.15 / 1.3, left-closed, with word and arrow', () => {
  const k = (r) => band(r).k;
  assert.deepEqual([0.5, 0.7499, 0.75, 0.8999, 0.9, 1.0, 1.1499, 1.15, 1.2999, 1.3, 2].map(k),
    ['cheap', 'cheap', 'low', 'low', 'normal', 'normal', 'normal', 'high', 'high', 'dear', 'dear']);
  assert.equal(band(0.5).arrow, '▼'); assert.equal(band(1.4).arrow, '▲'); assert.equal(band(1).arrow, '');
  assert.equal(band(NaN).k, 'none');
  assert.match(bandChip(1.31), /dear/); assert.match(bandChip(1.31), /▲/);
});

test('K2: exact-sum display: no rounding line when the shown parts add up; a named rounding line when they do not', () => {
  const L = (v) => ({ key: String(v), label: 'x', icon: 'coin', value: v, sign: 1 });
  const a = displayLines([L(0.31), L(0.27), L(0.0093), L(0.0307)], 0.62, 'money');
  assert.equal(a.rounding, null);
  assert.equal(sentence(a), '£0.31 + £0.27 + £0.01 + £0.03 = £0.62');
  const third = 1 / 3;
  const b = displayLines([L(third), L(third), L(third)], 1, 'money');
  assert.deepEqual(b.parts.map((p) => p.text), ['£0.33', '£0.33', '£0.33']);
  assert.equal(b.rounding.text, '£0.01');
  assert.equal(b.totalText, '£1.00');
  assert.equal(sentence(b), '£0.33 + £0.33 + £0.33 + £0.01 rounding = £1.00');
  // negative parts (a ledger with costs)
  const c = displayLines([L(10), { ...L(4), sign: -1 }], 6, 'money');
  assert.equal(c.rounding, null);
  assert.equal(sentence(c), `£10 ${MINUS} £4.00 = £6.00`);
});

test('K3: every kind/act in C1 s.6, C2 s.6, C3 s.8 has a template; unknown records never blank', () => {
  const need = ['produce.cut', 'produce.raise', 'produce.short', 'produce.supplied', 'finance.cover', 'price.ceiling',
    'price.floor', 'price.normal', 'ration.ration',
    'trade.route', 'trade.drop', 'trade.start', 'trade.stop', 'trade.raise', 'trade.cut', 'trade.blocked', 'trade.no_cash', 'trade.cash_ok',
    'finance.guarantee', 'trade.sell_overseas', 'trade.buy_overseas', 'overseas.glut', 'overseas.normal', 'overseas.thin_purse',
    'overseas.barter', 'freight.full', 'freight.free',
    'lend.loan', 'lend.call', 'lend.resume', 'bank.phase', 'bank.panic', 'bank.calm', 'bank.contagion', 'bank.fail', 'bank.recap',
    'bank.run', 'bank.return', 'bank.crisis', 'invest.build', 'invest.shrink', 'invest.hold', 'invest.finish', 'invest.stall',
    'invest.resume', 'invest.abandon', 'default.missed', 'default.bankrupt', 'default.sold', 'default.foreclose', 'default.mothball', 'default.scrap', 'default.downsize',
    'central.rate', 'central.limit', 'central.lolr', 'central.lolr_repaid', 'bond.issue', 'bond.reschedule',
    'bond.partial_default', 'bond.default', 'fx.era', 'fx.float'];
  for (const k of need) {
    assert.ok(TEMPLATES[k], `template for ${k}`);
    const [kind, act] = k.split('.');
    const r = reasonText({ week: 3, kind, act, actor: { type: 'nation', id: 't5_a' }, target: { type: 'good', id: 'grain' }, amount: 0.5, where: { from: 'a', to: 'b' } });
    assert.ok(r.text && !BAD.test(r.text), `${k}: "${r.text}"`);
    assert.doesNotThrow(() => tone(r.tone, { icon: r.icon }));
  }
  assert.deepEqual(reasonText({ kind: 'mystery', act: 'thing' }), { icon: 'info', text: 'mystery thing', tone: 'info' });
});

test('fmt: one money rule, percentages, signs with U+2212, never NaN text', () => {
  assert.equal(money(0.314), '£0.31'); assert.equal(money(9.999), '£10.00'); assert.equal(money(12.4), '£12');
  assert.equal(money(1234), '£1.2k'); assert.equal(money(15400), '£15k'); assert.equal(money(3.4e6), '£3.4M');
  assert.equal(money(-2.5), `${MINUS}£2.50`);
  assert.equal(pct(0.075), '7.5%'); assert.equal(pct(0.42), '42%');
  assert.equal(signed(pct, 0.05), '+5.0%'); assert.equal(signed(pct, -0.2), `${MINUS}20%`); assert.equal(signed(pct, 0), '±0');
  for (const v of [NaN, undefined, null, Infinity, -Infinity, 'x']) {
    for (const f of [money, pct, num]) assert.ok(!BAD.test(f(v)), `${f.name}(${v})`);
  }
  assert.equal(move(110, 100).tone, 'neutral');
  assert.equal(move(110, 100, false).tone, 'neg');
  assert.equal(move(90, 100, false).tone, 'pos');
  assert.equal(move(100, 100).text, '±0');
  assert.equal(clean('a NaN b undefined'), 'a — b —');
});

test('tone: colour needs a pair (R5); neutral does not', () => {
  assert.throws(() => tone('neg'), /icon, a sign or a word/);
  assert.equal(tone('neg', { icon: 'warning' }).cls, 'tn tn-neg');
  assert.equal(tone('warn', { word: 'idle' }).pair, 'idle');
  assert.doesNotThrow(() => tone('neutral'));
  assert.throws(() => tone('purple', { word: 'x' }));
  for (const p of PHASE_IDS) assert.ok(PHASE_TONE[p], `phase ${p} has a token`);
});

test('icons: every icon has role=img and an aria-label; tiers; missing ids are listed', () => {
  const svg = icon('lock');
  assert.match(svg, /role="img"/); assert.match(svg, /aria-label="lock"/);
  assert.equal(iconTier('lock'), 'svg'); assert.equal(iconTier('ship'), 'svg'); assert.equal(iconTier('hurdle'), 'glyph'); // night 3: ship is a line drawing now
  icon('no-such-icon');
  assert.ok(missingIcons().includes('no-such-icon'));
});

test('chips: absent values show — + lock "not yet" (R8); toned values carry their pair', () => {
  assert.match(value(undefined, 'money'), /not yet/);
  assert.match(value(NaN, 'pct'), /not yet/);
  assert.match(notYet(), /—/);
  assert.match(value(3.2, 'money', { explain: 'price:a:b' }), /data-explain="price:a:b"/);
  assert.throws(() => value(0.1, 'pct', { tone: 'neg' }), /icon, a sign or a word/);
  assert.match(value(0.1, 'pct', { tone: 'neg', arrow: '▼' }), /▼/);
  assert.match(delta(110, 100), /▲/);
  assert.match(capacityBar(100, 100), /capacity 100 of 100 built/);
  assert.ok(!BAD.test(table({ cols: [{ key: 'a', label: 'A' }], rows: [] })));
  assert.match(spark([1, null, 3, 2]), /<path/);
});

test('tooltip: at most 12 lines, at most 8 ledger lines, the rest "in the drawer"', () => {
  const lines = Array.from({ length: 11 }, (_, i) => ({ key: `k${i}`, label: `line ${i}`, icon: 'coin', value: 1, sign: 1 }));
  const html = tipHtml({ id: 'x', title: 'Test', icon: 'coin', unit: 'money', value: 11, sum: true, lines, hint: 'a hint', bandBar: { lo: 1, hi: 2, at: 1.5 } });
  const rows = (html.match(/class="tip-(h|r|more|band|hint)/g) ?? []).length;
  assert.ok(rows <= MAX_TIP_LINES, `${rows} lines`);
  assert.equal((html.match(/class="tip-r/g) ?? []).length, 8);
  assert.match(html, /more in the drawer/);
  assert.match(tipHtml({ id: 'rp:a', title: 'RP', pending: true }), /not yet/);
});

test('gauge: dial phase word + icon; strain triangle iff strain > 0; floor notch grey iff panic', () => {
  for (const ph of PHASE_IDS) assert.match(dial({ conf: 50, phase: ph }), new RegExp(`data-phase="${ph}"`));
  assert.match(dial({ conf: 50, phase: 'expansion', strain: 3 }), /class="strain"/);
  assert.doesNotMatch(dial({ conf: 50, phase: 'expansion', strain: 0 }), /class="strain"/);
  assert.match(dial({ conf: 15, phase: 'panic', panic: 1 }), /class="notch off"/);
  assert.doesNotMatch(dial({ conf: 50, phase: 'expansion', panic: 0 }), /notch off/);
  assert.match(ratioGauge({ x: 0.59 }), /bonds get dearer/);
  assert.match(ratioGauge({ x: 0.85 }), /tax crisis risk/);
  assert.match(ratioGauge({ x: 0.43 }), /tn-neutral/);
});

test('store and bus: snapshot fields read with absent -> undefined; bus logs events', () => {
  const s = createStore();
  const ready = { me: 1, dims: { nStates: 2, nNations: 2, nGoods: 3 }, static: { ids: { states: ['a', 'b'], services: ['h'], professions: ['p', 'q'] } },
    full: { week: 0, date: { year: 1836, month: 0 }, arrays: { price: Float64Array.of(1, 2, 3, 4, 5, 6) } }, month: { banks: [] } };
  let seen = 0;
  s.subscribe(() => seen++);
  s.ready(ready);
  assert.equal(s.me, 1);
  assert.equal(s.at('price', 'C', 1, 2), 6);
  assert.equal(s.get('pWage'), undefined);
  s.snapshot({ week: 1, date: { year: 1836, month: 0 }, arrays: { price: Float64Array.of(0, 0, 0, 0, 0, 7) }, lists: { buildings: [] } });
  assert.equal(s.at('price', 'C', 1, 2), 7);
  assert.deepEqual(s.month, { banks: [] }, 'month kept until a new one comes');
  assert.equal(seen, 2);
  const b = createBus();
  const got = [];
  b.on('open', (p) => got.push(p.screen));
  b.emit('open', { screen: 'market' });
  assert.deepEqual(got, ['market']);
  assert.equal(b.recent('open').length, 1);
  assert.ok(BUS_EVENTS.includes('whyLink'));
});

test('screen registry: every screen module has the fixed interface (stubs until their package builds them)', async () => {
  const ids = new Set();
  for (const def of SCREENS) {
    const m = await def.load();
    assert.equal(m.id, def.id, `${def.id}: id`);
    for (const f of ['mount', 'update', 'unmount']) assert.equal(typeof m[f], 'function', `${def.id}.${f}`);
    ids.add(def.id);
  }
  for (const id of ['topbar', 'map', 'state', 'market', 'trade', 'money', 'laws', 'techtree', 'drawer', 'verdict', 'saves']) assert.ok(ids.has(id), id);
});
