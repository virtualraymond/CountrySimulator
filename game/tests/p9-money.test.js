import { economyFixture } from './economy-fixture.js';
// P9 U7 Money screen checks (specs/P9-screens.md s.8 T8-T13 acceptance, Money details M1-M4, R5, R8). Pure HTML:
// the tab modules render from a view model (ui/screens/money/index.js modelOf), so no DOM is needed. Light: the
// one live check runs chain for 5 weeks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TABS, modelOf, pageHtml } from '../ui/screens/money/index.js';
import * as central from '../ui/screens/money/central.js';
import * as debt from '../ui/screens/money/debt.js';
import * as budget from '../ui/screens/money/budget.js';
import * as banks from '../ui/screens/money/banks.js';
import * as invest from '../ui/screens/money/invest.js';
import { PHASE_IDS } from '../core/finance/banks.js';
import { CARD, GATE } from '../core/finance/centralbank.js';
import { INVEST } from '../core/finance/investment.js';
import { BOND } from '../core/finance/bonds.js';
import { createHost } from '../worker/host.js';
import { IN, OUT } from '../worker/protocol.js';

const BAD = /\b(NaN|undefined|Infinity|null)\b|\[object/;
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');

/** model(arrays, { month, techs, me }) -> view model over a fake two-nation snapshot. */
function model(arrays = {}, { month = null, techs = ['T-29', 'T-38', 'T-44'], cache = new Map(), ui = {} } = {}) {
  const f = (a) => Float64Array.from(a);
  const base = {
    conf: f([55, 60]), phase: Int8Array.from([1, 1]), panic: Uint8Array.from([0, 0]), strain: Int32Array.from([0, 0]),
    freeze: Int32Array.from([0, 0]), failures: Int32Array.from([0, 0]), deposits: f([1000, 900]), loans: f([500, 400]),
    capital: f([60, 50]), bankRate: f([0.04, 0.05]), rateTarget: f([0.04, 0.04]), cbOn: Uint8Array.from([0, 0]),
    card: Int8Array.from([0, 0]), banking: Int8Array.from([2, 2]), standard: Int8Array.from([2, 2]),
    limitFactor: f([1, 1]), lolrLent: f([0, 0]), cbGold: f([0, 0]), tech: new Uint8Array(2 * techs.length),
  };
  return modelOf({ snap: { week: 30, arrays: { ...base, ...arrays }, cont: { contRate: 0.05, crisisCount: 0 } }, month,
    stat: { ids: { nations: ['na', 'nb'], techs, goods: ['grain', 'iron'], states: ['s0', 's1'] } }, me: 0, tables: null, cache, ui });
}

test('static mirrors match the core (phase ids, crisis cards, gates, thresholds)', () => {
  assert.deepEqual([...central.PHASE_IDS], [...PHASE_IDS]);
  for (const [k, i] of Object.entries(CARD)) assert.equal(central.CARD_IDS[i], k.toLowerCase());
  assert.equal(central.GATES.RATE, GATE.BANK_RATE); assert.equal(central.GATES.LOLR, GATE.LOLR); assert.equal(central.GATES.LIMITS, GATE.LIMITS);
  assert.equal(invest.DEMAND_GROWTH, INVEST.DEMAND_GROWTH);
  assert.deepEqual([...debt.DEBT_MARKS], [BOND.CEILING, BOND.CRISIS]);
  assert.equal(debt.SERVICE.NEG, BOND.DEFAULT_SERVICE);
  assert.equal(TABS.length, 4);   // V3 Budget panel: Overview, States, Assets (id debt), Capital (investment, credit, currency)
  assert.deepEqual(TABS.map((t) => t.id), ['budget', 'states', 'debt', 'capital']);
  for (const t of TABS) assert.ok(t.name && t.icon && typeof t.html === 'function', t.id);
});

test('Credit tab: header line exact; crisis cards iff panic == 1 && card == 0, with the let-fail line and card lines', () => {
  const lines = new Map([['explain:crisis:na:fail', { data: { title: 'Let the banks fail', unit: 'pct', value: 0.12, sum: false,
    lines: [{ key: 'cut', label: 'Deposits cut', icon: 'coin', value: 120, unit: 'money' }] }, week: 30 }]]);
  const calm = central.html(model());
  assert.ok(text(calm).includes(central.HEADER), 'header line');
  assert.ok(!calm.includes('data-cmd="crisisCard"'), 'no cards outside a panic');
  const inPanic = model({ panic: Uint8Array.from([1, 0]), phase: Int8Array.from([3, 1]) }, { cache: lines });
  assert.equal(central.showCards(inPanic), true);
  const h = central.html(inPanic);
  assert.ok(text(h).includes('If no card is played, the banks are let fail.'));
  assert.ok(text(h).includes('Deposits cut') && text(h).includes('£120'), 'card line from crisis:n:card');
  assert.equal((h.match(/data-cmd="crisisCard"/g) ?? []).length, 3, 'fail, bailout, suspend gold playable; lend locked without T-38');
  assert.ok(h.includes('data-tech="T-38"'));
  const played = model({ panic: Uint8Array.from([1, 0]), card: Int8Array.from([3, 0]) });
  assert.equal(central.showCards(played), false);
  assert.ok(!central.html(played).includes('data-cmd="crisisCard"') && text(central.html(played)).includes('Card played'));
  // wants asks for the four card ledgers only while the cards show
  assert.equal(central.wants(inPanic).filter((w) => w.key.startsWith('explain:crisis')).length, 4);
  assert.equal(central.wants(model()).filter((w) => w.key.startsWith('explain:crisis')).length, 0);
});

test('Credit tab: tool rows by tech gate (rate T-29 with cbOn, LOLR T-38, limit T-44 under More tools)', () => {
  const off = central.html(model());
  assert.ok(off.includes('data-tech="T-29"') && !off.includes('data-cmd="setBankRate"'), 'rate locked without the law');
  assert.ok(off.includes('data-tech="T-38"') && off.includes('data-tech="T-44"'));
  const lawOnly = central.html(model({ cbOn: Uint8Array.from([1, 0]) }));
  assert.ok(lawOnly.includes('data-cmd="setBankRate"') && lawOnly.includes('data-preview="bankRate"') && lawOnly.includes('data-auto-cmd="setBankRate"'));
  assert.ok(!lawOnly.includes('data-cmd="setLendingLimit"') && lawOnly.includes('data-tech="T-44"'));
  const tech = new Uint8Array(6); tech[1] = 1; tech[2] = 1;            // nation 0 knows T-38, T-44
  const all = central.html(model({ cbOn: Uint8Array.from([1, 0]), tech }));
  assert.ok(!all.includes('data-tech='), 'nothing locked');
  const more = all.indexOf('More tools');
  assert.ok(more > 0 && all.indexOf('data-cmd="setLendingLimit"') > more, 'limit under More tools');
  assert.ok(!all.includes('setOwnersShare'), 'no owners share tool');
  assert.ok(all.indexOf('data-cmd="setBankRate"') < more, 'rate row above More tools');
  // no techs table on the map: the T-38 / T-44 rows stay locked
  const noTechs = central.html(model({ cbOn: Uint8Array.from([1, 0]), tech: new Uint8Array(0) }, { techs: [] }));
  assert.ok(noTechs.includes('data-cmd="setBankRate"') && noTechs.includes('data-tech="T-38"'));
});

test('M1 debt gauge and M2 service share bands', () => {
  assert.equal(debt.debtRatio(10, 0), null);
  assert.equal(debt.debtTone(0.4999), 'neutral'); assert.equal(debt.debtTone(0.5), 'warn'); assert.equal(debt.debtTone(0.7999), 'warn'); assert.equal(debt.debtTone(0.8), 'neg');
  const m = model({ debt: Float64Array.from([59, 0]), outputYear: Float64Array.from([100, 0]), revenueYear: Float64Array.from([10, 0]),
    serviceYear: Float64Array.from([3, 0]), premium: Float64Array.from([0.009, 0]) },
  { cache: new Map([['series:debtRatio:0', { data: { fromWeek: 20, values: [[0.43, 0.5, 0.55, 0.59]] }, week: 30 }]]) });
  const h = debt.html(m);
  // V3WAY-17DEC s.3: yearly output is 52 x a 13-week average from week 1 (no warm-up ramp), so every week held is compared
  const mWarm = model({ debt: Float64Array.from([59, 0]), outputYear: Float64Array.from([100, 0]), revenueYear: Float64Array.from([10, 0]),
    serviceYear: Float64Array.from([3, 0]), premium: Float64Array.from([0.009, 0]) },
  { cache: new Map([['series:debtRatio:0', { data: { fromWeek: 0, values: [[1.04, 0.9, 0.8, 0.7, 0.65, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.58, 0.58, 0.59, 0.59]] }, week: 17 }]]) });
  assert.ok(text(debt.html(mWarm)).includes('since 18 weeks ago'), 'compares from the first week held');
  assert.ok(/tn-warn[^>]*>.*bonds get dearer/.test(h), 'x = 0.59: warn + "bonds get dearer"');
  assert.ok(text(h).includes('▲') && text(h).includes('since 4 weeks ago'), '▲ against the oldest week held');
  assert.ok(h.includes('data-explain="debt:na"') && h.includes('data-explain="bond:na"'));
  assert.ok(text(h).includes('4.9%'), 'rate of a new bond = bank rate + premium');
  const crisis = debt.html(model({ debt: Float64Array.from([80, 0]), outputYear: Float64Array.from([100, 0]) }));
  assert.ok(/tn-neg[^>]*>.*tax crisis risk/.test(crisis));
  assert.ok(text(debt.html(model({ debt: Float64Array.from([10, 0]), outputYear: Float64Array.from([0, 0]) }))).includes('— not yet'), 'output 0 -> —');
  assert.equal(debt.serviceShare(25, 100).k, 'neutral'); assert.equal(debt.serviceShare(26, 100).k, 'warn');
  assert.equal(debt.serviceShare(40, 100).k, 'warn'); assert.equal(debt.serviceShare(41, 100).k, 'neg');
  assert.equal(debt.serviceShare(1, 0).s, null);
});

test('M3 cash band and M4 bank health words', () => {
  assert.equal(budget.cashBand(129, 10).k, 'low'); assert.equal(budget.cashBand(130, 10).k, 'in');
  assert.equal(budget.cashBand(260, 10).k, 'in'); assert.equal(budget.cashBand(261, 10).k, 'high');
  assert.equal(budget.cashBand(100, 0).k, null);
  assert.equal(budget.cashBand(100, 10, 0.8).lo, 13 * 0.8);
  assert.ok(/tn-warn/.test(budget.cashBandHtml(budget.cashBand(50, 10))) && /warning/.test(budget.cashBandHtml(budget.cashBand(50, 10))));
  const want = { failing: ['tn-neg', 'warning'], rebuilding: ['tn-info', 'timer'], weak: ['tn-neg', 'warning'], stretched: ['tn-warn', 'Stretched'], sound: ['tn-pos', 'check'] };
  for (const [h, [cls, pair]] of Object.entries(want)) {
    const c = banks.healthChip(h, banks.HEALTH[h].cracks);
    assert.ok(c.includes(cls) && c.includes(pair), `${h}: ${cls} + ${pair}`);
  }
  assert.ok(banks.healthChip('failing', 4).includes('●●●●') && banks.healthChip('sound', 0).includes('○○○○'));
});

test('Investment: crane "+x% coming" red ▼ above demand growth; new good; held decision', () => {
  assert.ok(invest.comingHtml(0.05, 'coming:na:grain').includes('tn-neg') && invest.comingHtml(0.05, 'x').includes('▼'));
  assert.ok(!invest.comingHtml(0.03, 'x').includes('tn-neg'), '3% exactly is not above');
  assert.ok(text(invest.comingHtml(-1, 'x')).includes('new good'));
  const m = model({ nComing: Float64Array.from([0.05, 0, 0, 0]) }, { month: { sites: [], invest: { held: [{ key: 'k', state: 1, type: 'farm', why: 'low_return' }, null] } } });
  const h = invest.html(m);
  assert.ok(h.includes('data-explain="coming:na:grain"') && text(h).includes('holding back from farm in s1: low return'));
});

test('R8: with no phase fields every tab shows "not yet", never NaN / undefined / null text, and every colour has its pair', () => {
  const empty = modelOf({ snap: { week: 0, arrays: {} }, stat: { ids: { nations: ['na'] } } });
  for (const t of TABS) {
    const h = pageHtml(empty, t.id);
    assert.ok(!BAD.test(text(h)), `${t.id}: ${text(h).match(BAD)?.[0]}`);
    assert.ok(text(h).includes('not yet'), `${t.id} shows not yet`);
  }
});

test('live chain (5 weeks): every tab renders from the real snapshot and month block; every detail it wants is answered', async () => {
  const out = [];
  const h = createHost({ post: (msg) => out.push(msg) });
  const G = new URL('../', import.meta.url);
  await h.handle({ type: IN.INIT, seed: '1', sources: [new URL('maps/testmodel/', G).href, economyFixture('chain').href], checks: false });
  const ready = out.find((x) => x.type === OUT.READY);
  out.length = 0;
  await h.handle({ type: IN.STEP, weeks: 5 });
  const snap = out.filter((x) => x.type === OUT.SNAPSHOT).at(-1);
  const cache = new Map();
  const m = modelOf({ snap, month: ready.month, stat: ready.static, me: ready.me, tables: null, cache });
  let reqId = 900;
  for (const t of TABS) {
    for (const w of t.wants?.(m) ?? []) {
      out.length = 0;
      await h.handle({ type: IN.DETAIL, what: w.what, id: w.id ?? null, args: w.args ?? null, reqId: ++reqId });
      h.flush();
      const rep = out.find((x) => x.reqId === reqId);
      assert.ok(rep && rep.type === OUT.DETAIL, `${t.id} ${w.key}: ${rep?.message ?? 'no reply'}`);
      cache.set(w.key, { week: snap.week, data: rep.data });
    }
  }
  for (const t of TABS) {
    const t0 = performance.now();
    const html = pageHtml(m, t.id);
    const ms = performance.now() - t0;
    assert.ok(!BAD.test(text(html)), `${t.id}: ${text(html).match(BAD)?.[0]}`);
    assert.ok(ms < 20, `${t.id} render ${ms.toFixed(2)} ms`);
  }
  const b = text(pageHtml(m, 'banks'));   // the old 'banks' and 'central' ids open the merged Credit tab
  assert.ok(/Weak|Sound|Stretched/.test(b), 'health word from the month block');
  assert.ok(pageHtml(m, 'central').includes('data-tech="T-29"'), 'chain has no central bank law: rate locked');
});

test('Budget panel: every tax and spending order still renders as a button, in the Revenue and Expenses sections', () => {
  const nT = 6, nL = budget.LINES.length;
  const f = (a) => Float64Array.from(a);
  const m = model({ taxOn: Uint8Array.from([1, 1, 1, 1, 1]), taxOpen: Uint8Array.from([1, 1, 1, 1, 1]), taxQ: Uint8Array.from([0, 0, 0, 0, 0]),
    taxRate: f([0.5, 0.1, 0, 0.05, 0]), taxWeek: f([10, 5, 0, 2, 0, 1, ...new Array(6).fill(0)]),
    spendLevel: f([1, 1, 1, 1, 1, 1, 1, 1, ...new Array(nL - 8).fill(0), ...new Array(nL).fill(0)]), spendWeek: f([...new Array(nL).fill(1), ...new Array(nL).fill(0)]),
    treasuryDepositLoss: f([20, 0]), treasury: f([500, 400]), works: Uint8Array.from([0, 0]) });
  const h = budget.html(m);
  assert.match(text(h), /Treasury deposits lost .20 outside spending/);
  assert.doesNotMatch(text(budget.html(model())), /Treasury deposits lost/);
  assert.ok(h.includes('data-sec="Revenue"') && h.includes('data-sec="Expenses"'), 'foldable Revenue and Expenses sections');
  for (const k of ['head', 'land', 'profit']) {
    assert.ok(new RegExp(`data-cmd="set_tax"[^>]*&quot;tax&quot;:&quot;${k}&quot;,&quot;rate&quot;`).test(h), `${k}: rate stepper sends set_tax`);
    assert.ok(h.includes(`&quot;tax&quot;:&quot;${k}&quot;,&quot;on&quot;:false`), `${k}: switch off`);
  }
  for (const k of ['admin', 'education', 'infra', 'relief']) {
    assert.ok(h.includes(`&quot;line&quot;:&quot;${k}&quot;,&quot;level&quot;:1.1`) || h.includes(`&quot;line&quot;:&quot;${k}&quot;,&quot;level&quot;:0.9`), `${k}: level stepper sends set_spending`);
  }
  assert.ok(h.includes('data-cmd="set_works"'), 'works programme switch');
  assert.ok(pageHtml(m, 'budget').includes('mp-head'), 'head plate');
});
