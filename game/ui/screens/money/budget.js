// Money tab 1: Budget (P9 s.8 T8, P5 data). Taxes this week by kind (flows.taxWeek, N x 6, slot 5 = tariffs),
// spending this week by line (flows.spendWeek, N x 11, budget table order), the treasury and its weekly change,
// the cash band (M3) and the works programme switch (P5 `set_works`). Absent P5 fields -> "— not yet" (R8).

import { icon } from '../../kit/icons.js';
import { esc } from '../../kit/html.js';
import { value, notYet, lockChip, chip, delta } from '../../kit/chips.js';
import { table } from '../../kit/table.js';
import { kvHtml, cardHtml, actButton, pvSlot, noteHtml } from './index.js';

export const id = 'budget';
export const name = 'Budget';
const ICON = 'treasury';
export { ICON as icon };

/** Tax slots of flows.taxWeek (P5-budget s.2: TAX_IDS + slot 5 tariffs). Static labels. */
export const TAX_SLOTS = Object.freeze([
  ['head', 'Head tax', 'tax'], ['land', 'Land tax', 'tax'], ['duty', 'Duties', 'tax'], ['profit', 'Profit tax', 'tax'],
  ['income', 'Income tax', 'tax'], ['tariffs', 'Tariffs', 'trade']]);
/** Budget lines of flows.spendWeek (P5-budget LINE_IDS order). Static labels. */
export const LINES = Object.freeze([
  ['admin', 'Administration', 'scroll'], ['education', 'Education', 'book'], ['health', 'Health', 'bandage'],
  ['police', 'Police', 'shield'], ['subsidies', 'Subsidies', 'coin'], ['infra', 'Infrastructure', 'rail'],
  ['state_works', 'State works', 'building'], ['relief', 'Poor relief', 'life-ring'], ['works', 'Works programme', 'shovel-rail'],
  ['interest', 'Interest on bonds', 'scroll'], ['repay', 'Debt repayment', 'scroll']]);

/** M3 cash band: 13-26 weeks of spending x the archetype factor (P7 `cashBand`; test maps: granary_crown = 1). */
export const CASH_BAND = Object.freeze({ LO: 13, HI: 26 });

/**
 * cashBand(treasury, spendWeek, factor = 1) -> { weeks, lo, hi, k: 'in' | 'low' | 'high' | null }.
 * weeks = treasury ÷ this week's spending; k null when there is no spending to measure against.
 */
export function cashBand(treasury, spendWeek, factor = 1) {
  const lo = CASH_BAND.LO * factor, hi = CASH_BAND.HI * factor;
  if (!(typeof treasury === 'number' && Number.isFinite(treasury)) || !(spendWeek > 0)) return { weeks: null, lo, hi, k: null };
  const weeks = treasury / spendWeek;
  return { weeks, lo, hi, k: weeks < lo ? 'low' : weeks > hi ? 'high' : 'in' };
}

/** cashBandHtml(cb) -> chip: outside the band --warn + word (M3), inside neutral. */
export function cashBandHtml(cb) {
  if (cb.k == null) return `${notYet('no spending this week')}`;
  const txt = `${Math.round(cb.weeks)} weeks of spending (band ${Math.round(cb.lo)}–${Math.round(cb.hi)})`;
  if (cb.k === 'in') return chip('neutral', txt, { icon: 'check' });
  return chip('warn', `${txt}: ${cb.k === 'low' ? 'below the band' : 'above the band'}`, { icon: 'warning' });
}

/** factorOf(m) -> archetype cash-band factor from the tables (static), else 1 with a note. */
function factorOf(m) {
  const arch = m.tables?.nations?.rows?.[m.me]?.archetype;
  const row = arch ? m.tables?.archetypes?.rows?.find((r) => r.id === arch) : null;
  return typeof row?.cashBand === 'number' ? { f: row.cashBand, from: row.name ?? arch } : { f: 1, from: null };
}

export function wants(m) {
  return [{ key: `series:treasury:${m.me}`, what: 'series', args: { field: 'treasury', axis: 'N', index: m.me, weeks: 2 }, every: 1 }];
}

export function html(m) {
  const me = m.me, nid = m.meId;
  const treasury = m.v('treasury');
  const ser = m.get(`series:treasury:${me}`)?.values?.[0];
  const before = ser && ser.length >= 2 ? ser[ser.length - 2] : null;
  const taxes = m.row('taxWeek', me, TAX_SLOTS.length);
  const spend = m.row('spendWeek', me, LINES.length);
  const sum = (r) => (r ? r.reduce((s, x) => s + x, 0) : null);
  const tTax = sum(taxes), tSpend = sum(spend);

  // --- treasury card
  let balHtml = notYet();
  if (tTax != null && tSpend != null) {
    const bal = tTax - tSpend;
    const k = bal > 0 ? 'pos' : bal < 0 ? 'neg' : 'neutral';
    balHtml = value(bal, 'money', { explain: `balance:${nid}`, tone: k, arrow: bal > 0 ? '▲' : bal < 0 ? '▼' : '±', word: bal > 0 ? 'surplus' : bal < 0 ? 'deficit' : 'even' });
  }
  const fac = factorOf(m);
  const cb = cashBand(treasury, tSpend, fac.f);
  const top = cardHtml('Treasury', 'treasury', kvHtml([
    ['treasury', 'Cash in the treasury', `${value(treasury, 'money', { explain: `cashband:${nid}` })} ${ok(before) && ok(treasury) ? delta(treasury, before, { upIsGood: true }) : ''}`],
    ['coin', 'This week: taxes in − spending out', balHtml],
    ['timer', 'Cash band', `${cashBandHtml(cb)}`],
  ]) + noteHtml('info', fac.from ? `Band factor ${fac.f} (${fac.from}).` : 'Band factor 1 (no archetype on this map).'));

  // --- works programme (P5)
  const works = m.v('works');
  let worksBody;
  if (works === undefined) worksBody = kvHtml([['shovel-rail', 'Works programme', notYet()]]);
  else {
    const on = works === 1;
    worksBody = kvHtml([
      ['shovel-rail', 'Works programme', on ? chip('info', 'on: hiring the jobless', { icon: 'shovel-rail' }) : chip('neutral', 'off', { icon: 'shovel-rail' })],
      ['coin', 'Spent on it this week', value(m.v('worksWeek'), 'money', { explain: `works:${nid}` })],
    ]) + `<div class="ctl" style="margin-top:8px">${actButton({ cmd: 'set_works', args: { on: !on }, label: on ? 'Stop the works programme' : 'Start the works programme', icon: 'shovel-rail', slot: 'works' })}</div>${pvSlot('works')}`
      + noteHtml('info', 'Jobs in a slump come from the works programme, not from the bank rate.');
  }

  // --- taxes and spending tables
  const rowsOf = (list, arr, explainOf) => list.map(([k, label, ic], i) => ({ key: k, cells: {
    what: `${icon(ic)}${esc(label)}`,
    week: arr ? value(arr[i], 'money', { explain: explainOf(k) }) : notYet() } }));
  const cols = [{ key: 'what', label: 'Kind' }, { key: 'week', label: 'This week', num: true, icon: 'coin' }];
  const taxRows = rowsOf(TAX_SLOTS, taxes, (k) => (k === 'tariffs' ? null : `taxrate:${nid}:${k}`));
  if (taxes) taxRows.push({ key: 'total', cls: 'total', cells: { what: `${icon('coin')}<b>Total taxes</b>`, week: value(tTax, 'money') } });
  const spendRows = rowsOf(LINES, spend, (k) => `spend:${nid}:${k}`);
  if (spend) spendRows.push({ key: 'total', cls: 'total', cells: { what: `${icon('coin')}<b>Total spending</b>`, week: value(tSpend, 'money') } });

  const levers = `<p class="note">${lockChip('not yet')} Tax rates and spending levels: the snapshot does not carry them yet (owed), so they cannot be shown or changed here.</p>`;

  return `<p class="lede">${icon('info')}Money in from taxes, out on the budget lines, this week. Hover an underlined number for its ledger.</p>`
    + `<div class="grid">${top}${cardHtml('Works programme', 'shovel-rail', worksBody)}</div>`
    + `<div class="grid">${cardHtml('Taxes', 'tax', table({ cols, rows: taxRows, empty: 'No taxes' }))}${cardHtml('Spending', 'coin', table({ cols, rows: spendRows, empty: 'No spending' }))}</div>`
    + levers;
}

const ok = (v) => typeof v === 'number' && Number.isFinite(v);
