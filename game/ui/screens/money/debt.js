// Money tab 2: Debt (P9 s.8 T9; M1 debt gauge, M2 debt service share). Bonds from the month block (own nation's
// and those held by own banks), the rate of a new bond (`bond:n`), bond issue / early repayment (P5 commands
// `issue_bond { face, kind }`, `repay_now { amount }`, R26). Printing money is owed: locked (R4).

import { icon } from '../../kit/icons.js';
import { esc } from '../../kit/html.js';
import { value, notYet, lockChip, chip, delta } from '../../kit/chips.js';
import { table } from '../../kit/table.js';
import { ratioGauge } from '../../kit/gauge.js';
import { kvHtml, cardHtml, actButton, pvSlot, numInput, selectInput, noteHtml } from './index.js';

export const id = 'debt';
export const name = 'Debt';
const ICON = 'scroll';
export { ICON as icon };

/** M1 marks and words; M2 thresholds (BOND.DEFAULT_SERVICE = 40%). */
export const DEBT_MARKS = Object.freeze([0.5, 0.8]);
export const SERVICE = Object.freeze({ WARN: 0.25, NEG: 0.40 });
export const BOND_KINDS = Object.freeze([['10y', '10 years'], ['20y', '20 years'], ['perpetual', 'Perpetual']]);

const ok = (v) => typeof v === 'number' && Number.isFinite(v);

/** debtRatio(debt, outputYear) -> x, or null when output is 0 / absent (M1: shows —). */
export function debtRatio(d, out) { return ok(d) && ok(out) && out > 0 ? d / out : null; }

/** debtTone(x) -> 'neutral' | 'warn' | 'neg' (M1: < 0.5, 0.5 <= x < 0.8, >= 0.8). */
export function debtTone(x) { return !ok(x) ? null : x >= DEBT_MARKS[1] ? 'neg' : x >= DEBT_MARKS[0] ? 'warn' : 'neutral'; }

/** gaugeHtml(x, x0, fromWeek, week) -> M1 gauge with its explain id and ▲/▼ against 52 weeks ago (or the oldest held). */
export function gaugeHtml(m, x, x0, held) {
  if (!ok(x)) return `${notYet('no yearly output yet')}`;
  const arrow = ok(x0) ? `${delta(x, x0, { upIsGood: false })} <small>${held >= 52 ? 'vs 52 weeks ago' : `since ${held} weeks ago`}</small>` : '';
  return `<span data-explain="debt:${esc(m.meId)}" tabindex="0">${ratioGauge({ x, marks: DEBT_MARKS, max: 1.2 })}</span> ${arrow}`;
}

/** serviceShare(serviceYear, revenueYear) -> { s, k } (M2: > 25% warn, > 40% neg). */
export function serviceShare(svc, rev) {
  if (!ok(svc) || !ok(rev) || rev <= 0) return { s: null, k: null };
  const s = svc / rev;
  return { s, k: s > SERVICE.NEG ? 'neg' : s > SERVICE.WARN ? 'warn' : 'neutral' };
}

export function serviceHtml(sv) {
  if (sv.s == null) return notYet('no revenue yet');
  const pctTxt = value(sv.s, 'pct', { icon: null });
  if (sv.k === 'neg') return `${pctTxt} ${chip('neg', 'default risk (over 40%)', { icon: 'warning' })}`;
  if (sv.k === 'warn') return `${pctTxt} ${chip('warn', 'heavy (over 25%)', { icon: 'warning' })}`;
  return `${pctTxt} ${chip('neutral', 'manageable')}`;
}

export function wants(m) {
  return [{ key: `series:debtRatio:${m.me}`, what: 'series', args: { field: 'debtRatio', axis: 'N', index: m.me, weeks: 52 }, every: 4 }];
}

function holderText(m, b) {
  if (b.holderType === 'bank') return b.holder === m.me ? `${icon('bank')}our banks` : `${icon('bank')}banks of ${esc(m.nName(b.holder))}`;
  if (b.holderType === 'foreign') return `${icon('flag')}foreign holders`;
  if (b.holderType === 'owners') return `${icon('coin')}owners`;
  return `${icon('info')}${esc(b.holderType ?? '?')}`;
}

function bondRows(m, list) {
  return list.map((b) => ({ key: String(b.id), cells: {
    kind: `${icon('scroll')}${esc(BOND_KINDS.find(([k]) => k === b.kind)?.[1] ?? b.kind)}${b.issuer !== m.me ? ` <small>${esc(m.nName(b.issuer))}</small>` : ''}`,
    face: value(b.face, 'money'),
    rate: value(b.rate, 'pct', { icon: 'coin' }),
    start: `<span class="count">${icon('calendar')}week ${esc(b.start)}</span>`,
    term: b.kind === 'perpetual' || !ok(b.term) ? `<span class="count">${icon('timer')}no end</span>` : value(b.term / 52, 'qty', { icon: 'timer', word: 'years' }),
    holder: holderText(m, b) } }));
}

export function html(m) {
  const nid = m.meId;
  const d = m.v('debt'), out = m.v('outputYear');
  const x = debtRatio(d, out);
  const ser = m.get(`series:debtRatio:${m.me}`)?.values?.[0] ?? null;
  const held = ser?.length ?? 0;
  const x0 = held ? ser.find((v) => ok(v)) ?? null : null;
  const sv = serviceShare(m.v('serviceYear'), m.v('revenueYear'));
  const br = m.v('bankRate'), prem = m.v('premium');
  const newRate = ok(br) && ok(prem) ? br + prem : undefined;

  const gauge = cardHtml('Debt against yearly output', 'treasury', kvHtml([
    ['treasury', 'Debt ÷ yearly output', gaugeHtml(m, x, x0, held)],
    ['scroll', 'Bonds outstanding', value(d, 'money', { explain: `debt:${nid}` })],
    ['gdp', 'Yearly output', value(out, 'money')],
  ]) + noteHtml('info', 'Above 0.5 new bonds get dearer (1 point per 0.1); at 0.8 a tax crisis can come.'));

  const service = cardHtml('Paying for the debt', 'coin', kvHtml([
    ['coin', 'Interest a year', value(m.v('serviceYear'), 'money')],
    ['tax', 'Revenue a year', value(m.v('revenueYear'), 'money')],
    ['warning', 'Share of revenue', serviceHtml(sv)],
    ['scroll', 'Rate of a new bond', value(newRate, 'pct', { icon: 'coin', explain: `bond:${nid}` })],
  ]));

  const bonds = m.month?.bonds;
  const cols = [{ key: 'kind', label: 'Bond' }, { key: 'face', label: 'Face', num: true, icon: 'coin' }, { key: 'rate', label: 'Rate', num: true },
    { key: 'start', label: 'Issued', num: true }, { key: 'term', label: 'Term', num: true }, { key: 'holder', label: 'Held by' }];
  let bondsHtml;
  if (!Array.isArray(bonds)) bondsHtml = notYet();
  else {
    const own = bonds.filter((b) => b.issuer === m.me).sort((a, b) => b.face - a.face || a.id - b.id);
    const theirs = bonds.filter((b) => b.issuer !== m.me).sort((a, b) => b.face - a.face || a.id - b.id);
    bondsHtml = `<div class="tblwrap">${table({ cols, rows: bondRows(m, own.slice(0, 40)), empty: 'No bonds out', caption: own.length > 40 ? `40 largest of ${own.length}` : null })}</div>`
      + (theirs.length ? `<h3 style="margin-top:12px">${icon('bank')}Other nations' bonds held by our banks</h3><div class="tblwrap">${table({ cols, rows: bondRows(m, theirs.slice(0, 20)), empty: 'None' })}</div>` : '')
      + noteHtml('timer', 'Bond list as of the last month end.');
  }

  const fiscalOn = m.has('taxWeek');
  const issue = `<div class="tool first"><div class="nm">${icon('scroll')}Issue bonds</div><div class="ctl">`
    + `${numInput(m, 'bondFace', 1000, { min: 1, step: 100, label: 'face value' })} ${selectInput(m, 'bondKind', BOND_KINDS, '20y', 'bond kind')}`
    + `${actButton({ preview: 'bondIssue', input: 'bondFace', arg: 'amount', slot: 'bond', label: 'Preview' })}`
    + `${actButton({ cmd: 'issue_bond', input: 'bondFace', arg: 'face', input2: 'bondKind', arg2: 'kind', slot: 'bond', label: 'Issue', icon: 'scroll', disabled: !fiscalOn })}`
    + `${fiscalOn ? '' : lockChip('not yet: budget')}</div>${pvSlot('bond')}</div>`;
  const repay = `<div class="tool"><div class="nm">${icon('coin')}Repay early</div><div class="ctl">`
    + `${numInput(m, 'repayAmt', 1000, { min: 1, step: 100, label: 'amount' })}`
    + `${actButton({ cmd: 'repay_now', input: 'repayAmt', arg: 'amount', slot: 'repay', label: 'Repay at the month end', icon: 'coin', disabled: !fiscalOn })}`
    + `${fiscalOn ? '' : lockChip('not yet: budget')}</div>${pvSlot('repay')}</div>`;
  const print = `<div class="tool"><div class="nm">${icon('coin')}Print money</div><div class="ctl">${lockChip('not yet')}<span class="note">No printing command exists yet (owed).</span></div></div>`;

  return `<p class="lede">${icon('info')}Government bonds: how much is owed, what it costs, and what a new loan would cost.</p>`
    + `<div class="grid">${gauge}${service}</div>`
    + cardHtml('Borrow and repay', 'scroll', issue + repay + print)
    + cardHtml('Bonds', 'scroll', bondsHtml);
}
