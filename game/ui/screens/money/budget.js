// Money tab 1: Budget (P9 s.8 T8, P5 data). Taxes this week by kind (flows.taxWeek, N x 6, slot 5 = tariffs),
// spending this week by line (flows.spendWeek, N x 11, budget table order), the treasury and its weekly change,
// the cash band (M3) and the works programme switch (P5 `set_works`). Absent P5 fields -> "— not yet" (R8).

import { icon } from '../../kit/icons.js';
import { esc } from '../../kit/html.js';
import { value, notYet, chip, delta, lockChip } from '../../kit/chips.js';
import { TAX_TECH } from '../../../core/research/gates.js';
import { RATE, BAND_IDS, DUTY_GOODS } from '../../../core/fiscal/consts.js';
import { table, rowsFromHtml } from '../../kit/table.js';
import { kvHtml, cardHtml, actButton, pvSlot, noteHtml, numInput, statusHtml, openBtn, tabBtn, jumpBtn, rowHtml, stepHtml, cmdAttrs, sortHead, sortedBy } from './index.js';
import { money as fmtMoney, pct as fmtPct } from '../../kit/fmt.js';
import { treemap } from '../../kit/treemap.js';

export const id = 'budget';
export const name = 'Overview';   // Victoria 3's first Budget tab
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
  ['state_works', 'Government construction', 'building'], ['relief', 'Welfare', 'life-ring'], ['works', 'Works programme', 'shovel-rail'],
  ['interest', 'Interest on bonds', 'scroll'], ['repay', 'Debt repayment', 'scroll'],
  ['food_guarantee', 'Food guarantees', 'grain'], ['export_subsidy', 'Subventions', 'push-arrow'],
  ['politics', 'Politics: campaigns, patronage, press, settlements', 'scroll'], ['buyout', 'Buy-out of private owners', 'building'],
  ['assisted_passage', 'Assisted passage fares', 'ship'], ['bank_rescue', 'Bank rescues', 'broken-bank'], ['licences', 'Patent licences', 'book']]);
/** Obligation lines (no slider), from this index of LINES: what sets each. */
const OBLIGATION_FROM = 11;
const OBLIGATION_NOTE = Object.freeze({ food_guarantee: 'set by your trade orders', export_subsidy: 'set by your trade orders',
  politics: 'set by your law campaigns, press bureau and events', buyout: 'set by the Planned-economy buy-out',
  assisted_passage: 'set by the Assisted passage law and arrivals', bank_rescue: 'set by bank failures you rescue', licences: 'set by the licences you buy' });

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

/**
 * cashChartHtml(values, lo, hi) -> bible s.9.1 "52-week chart with the cash band as a shaded zone": the treasury each week
 * (oldest left), the band lo..hi in £ (weeks of this week's spending) shaded, and the zero line when the range crosses it.
 * '' with under 3 weeks of history.
 */
export function cashChartHtml(values, lo, hi) {
  const v = (values ?? []).filter((x) => typeof x === 'number' && Number.isFinite(x));
  if (v.length < 3) return '';
  const W = 420, H = 96, P = 4;
  const band = Number.isFinite(lo) && Number.isFinite(hi) && hi > lo;
  let min = Math.min(...v, 0), max = Math.max(...v, 0);
  if (band) { min = Math.min(min, lo); max = Math.max(max, hi); }
  if (max - min < 1e-9) max = min + 1;
  const y = (x) => P + (H - 2 * P) * (1 - (x - min) / (max - min));
  const x = (i) => P + (W - 2 * P) * (i / (v.length - 1));
  const path = v.map((val, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(val).toFixed(1)}`).join('');
  const zone = band ? `<rect x="${P}" y="${y(hi).toFixed(1)}" width="${W - 2 * P}" height="${(y(lo) - y(hi)).toFixed(1)}" fill="var(--pos)" opacity="0.14"><title>cash band: ${esc(fmtMoney(lo))} to ${esc(fmtMoney(hi))}</title></rect>` : '';
  const zero = min < 0 && max > 0 ? `<line x1="${P}" x2="${W - P}" y1="${y(0).toFixed(1)}" y2="${y(0).toFixed(1)}" stroke="var(--neg)" stroke-dasharray="3 3" stroke-width="1"/>` : '';
  const label = `treasury over the last ${v.length} weeks: ${fmtMoney(v[0])} to ${fmtMoney(v[v.length - 1])}${band ? `; shaded: the cash band ${fmtMoney(lo)} to ${fmtMoney(hi)}` : ''}${zero ? '; dashed: zero' : ''}`;
  return `<figure class="cash-chart"><svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" role="img" aria-label="${esc(label)}" preserveAspectRatio="none">${zone}${zero}`
    + `<path d="${path}" fill="none" stroke="currentColor" stroke-width="1.6" vector-effect="non-scaling-stroke"/></svg>`
    + `<figcaption><small>${esc(`Treasury, last ${v.length} weeks`)}${band ? ' · shaded: the cash band' : ''}${zero ? ' · dashed: £0' : ''}</small></figcaption></figure>`;
}

/** spanText(weeks) -> "18 weeks", "3 years" from 104 weeks, "over 10 years" from 520 (night 3: "16,605 wks"). */
export function spanText(weeks, short = false) {
  if (!Number.isFinite(weeks)) return '—';
  if (weeks >= 520) return short ? '10+ yrs' : 'over 10 years';
  if (weeks >= 104) return `${Math.round(weeks / 52)} ${short ? 'yrs' : 'years'}`;
  return `${Math.round(weeks)} ${short ? 'wks' : 'weeks'}`;
}

/** cashBandHtml(cb) -> chip: outside the band --warn + word (M3), inside neutral. */
export function cashBandHtml(cb) {
  if (cb.k == null) return `<span class="na">—</span> <small class="dim">no spending yet</small>`;
  if (cb.weeks < 0) return chip('neg', 'overdrawn: the treasury owes money', { icon: 'warning' });
  const txt = `${spanText(cb.weeks)} of spending (band ${Math.round(cb.lo)}–${Math.round(cb.hi)} weeks)`;
  if (cb.k === 'in') return chip('neutral', txt, { icon: 'check' });
  return chip('warn', `${txt}: ${cb.k === 'low' ? 'below the band' : 'above the band'}`, { icon: 'warning' });
}

/** factorOf(m) -> archetype cash-band factor from the tables (static), else 1 with a note. */
export function factorOf(m) {
  const arch = m.tables?.nations?.rows?.[m.me]?.archetype;
  const row = arch ? m.tables?.archetypes?.rows?.find((r) => r.id === arch) : null;
  return typeof row?.cashBand === 'number' ? { f: row.cashBand, from: row.name ?? arch } : { f: 1, from: null };
}

/** Tax rate ranges (core/fiscal/consts.js RATE; head tax is money a head a year, the rest shares). */
export const TAX_RANGE = Object.freeze({ head: [0, 1.5], land: [0, 0.25], profit: [0, 0.2] });
/** Budget lines the player sets (set_spending: lines 0-7). */
export const SETTABLE = 8;
export const CHANGE_WEEKS = 9;   // "what changed": this week against 8 weeks ago

export function wants(m) {
  const nT = TAX_SLOTS.length, nL = LINES.length;
  return [{ key: 'stateWorks', what: 'buildPlan', every: 1 }, { key: `series:treasury:${m.me}`, what: 'series', args: { field: 'treasury', axis: 'N', index: m.me, weeks: 52 }, every: 1 },   // night 3: 52 for the cash chart
    { key: `series:taxWeek:${m.me}`, what: 'series', args: { field: 'taxWeek', indices: TAX_SLOTS.map((_, k) => m.me * nT + k), weeks: CHANGE_WEEKS }, every: 1 },   // night 3: the headline 4-week average reads the last 3 weeks
    { key: `series:spendWeek:${m.me}`, what: 'series', args: { field: 'spendWeek', indices: LINES.map((_, k) => m.me * nL + k), weeks: CHANGE_WEEKS }, every: 1 },   // night 3: the headline 4-week average reads the last 3 weeks
    { key: 'levies', what: 'levies', every: 1 }];
}

/** changes(series, list) -> [{ k, label, ic, then, now, d }] this week against the oldest week held, largest move first. */
export function changes(ser, list) {
  const v = ser?.values;
  if (!v?.length) return [];
  return list.map(([k, label, ic], i) => {
    const row = (v[i] ?? []).filter((x) => x != null);
    if (row.length < 2) return null;
    const then = row[0], now = row[row.length - 1];
    return { k, label, ic, then, now, d: now - then };
  }).filter((x) => x && Math.abs(x.d) > 1e-6).sort((a, b) => Math.abs(b.d) - Math.abs(a.d));
}

/** budgetAdvice(m, ...) -> the advice block: deficit or surplus, why (largest moves, largest lines), levers. */
/**
 * avg4(ser, week, now) -> the mean weekly total over this week (`now`, the live total) and the 3 weeks before it (from
 * the series, values[line][k] = week fromWeek + k), or null when those weeks are not in the series. The series is
 * fetched every few weeks, so its own last value can be a week or more old: only weeks before this one are read from it.
 */
export function avg4(ser, week, now) {
  const v = ser?.values, f = ser?.fromWeek ?? 0;
  if (!v?.length || !Number.isFinite(week) || !Number.isFinite(now)) return null;
  let s = now;
  for (let w = week - 3; w < week; w++) {
    const k = w - f;
    if (k < 0) return null;
    for (const row of v) { const x = row?.[k]; if (x == null) return null; s += x; }
  }
  return s / 4;
}

export function budgetAdvice(m, { tTax, tSpend, cb, taxes, spend, tMint = 0 }) {
  if (tTax == null || tSpend == null) return '';
  const week1 = tTax + tMint - tSpend;   // minting is income (this week's, steady week to week)
  // night 3: land and profit tax come at the month end, so a single week swings: week 26 read "Surplus £6.42 a week"
  // and week 25 "Deficit £0.93". The headline is the last 4 weeks' mean (one month end), this week beside it.
  const taxSer = m.get(`series:taxWeek:${m.me}`), spSer = m.get(`series:spendWeek:${m.me}`);
  const wk = m.week ?? m.snap?.week, t4 = avg4(taxSer, wk, tTax), s4 = avg4(spSer, wk, tSpend);
  const avg = t4 != null && s4 != null, bal = avg ? t4 + tMint - s4 : week1;
  const thisWeek = avg && Math.abs(week1 - bal) > 0.005 ? ` (4-week average; this week ${week1 >= 0 ? '+' : '−'}${fmtMoney(Math.abs(week1))})` : '';   // plain text: adviceHtml escapes the title
  const taxCh = changes(taxSer, TAX_SLOTS), spCh = changes(spSer, LINES);
  const why = [];
  const moves = [...taxCh.map((x) => ({ ...x, side: 'tax' })), ...spCh.map((x) => ({ ...x, side: 'spend' }))]
    .sort((a, b) => Math.abs(b.d) - Math.abs(a.d)).slice(0, 4);
  for (const x of moves) {
    const good = x.side === 'tax' ? x.d > 0 : x.d < 0;
    why.push(`${icon(x.ic, { size: 13 })}${esc(x.label)} ${x.side === 'tax' ? 'brings in' : 'costs'} <b class="${good ? 'chg-up' : 'chg-dn'}">${esc(fmtMoney(Math.abs(x.d)))} a week ${x.d > 0 ? 'more' : 'less'}</b> than ${CHANGE_WEEKS - 1} weeks ago (${esc(fmtMoney(x.then))} → ${esc(fmtMoney(x.now))}).`);
  }
  if (spend && tSpend > 0) {
    const top = LINES.map(([k, label, ic], i) => ({ label, ic, v: spend[i] })).filter((x) => x.v > 0).sort((a, b) => b.v - a.v).slice(0, 2);
    if (top.length) why.push(`Largest costs: ${top.map((x) => `${esc(x.label)} ${esc(fmtPct(x.v / tSpend))}`).join(', ')} of spending.`);
  }
  if (!moves.length) why.push(`${icon('timer', { size: 13 })}No change in the last weeks yet (history fills week by week).`);
  const works = m.v('works') === 1;
  // night 3: in a default spell no bond sells (finance/bonds.js), so borrowing is not offered as a fix
  const debtLink = m.v('spell') === 1 ? tabBtn('debt', 'Open Assets (no bonds sell in a default)', 'cracked-coin') : tabBtn('debt', 'Open Assets to issue bonds', 'scroll');
  let tone, title, meaning, todo;
  if (bal < 0) {
    tone = cb.k === 'low' ? 'neg' : 'warn';
    title = `Deficit of ${fmtMoney(-bal)} a week${thisWeek}`;
    meaning = `You spend more than taxes and minting bring in. ${cb.weeks == null ? '' : cb.weeks < 0 ? 'The treasury is already overdrawn: every week adds to what it owes.' : `The treasury covers ${spanText(cb.weeks)} of spending${cb.k === 'low' ? `, below the ${Math.round(cb.lo)}-week band: act soon` : ''}.`}`;
    const on = m.row('taxOn', m.me, 5), open = m.row('taxOpen', m.me, 5);
    // night 3: a tax whose technology is not known cannot be switched on: not offered as the fix
    const offTaxes = on ? TAX_SLOTS.slice(0, 5).filter(([k], t) => !on[t] && k !== 'income' && k !== 'duty' && (!open || open[t])) : [];
    const cuttable = spend ? spend.slice(0, SETTABLE).some((x) => x > 0) : true;
    if (offTaxes.length) why.push(`${icon('tax', { size: 13 })}Not collected: ${offTaxes.map(([, l]) => esc(l.toLowerCase())).join(', ')}.`);
    // night 3: taxes that are on and below their maximum (head, land, profit; duty and income are set elsewhere)
    const rates = m.row('taxRate', m.me, 5);
    const raisable = on && rates ? TAX_SLOTS.slice(0, 5).filter(([k], t) => on[t] && TAX_RANGE[k] && rates[t] < TAX_RANGE[k][1] - 1e-9) : null;
    const atMax = on && rates ? TAX_SLOTS.slice(0, 5).filter(([k], t) => on[t] && TAX_RANGE[k] && !(rates[t] < TAX_RANGE[k][1] - 1e-9)) : [];
    if (!offTaxes.length && raisable && !raisable.length && atMax.length) why.push(`${icon('tax', { size: 13 })}${esc(atMax.map(([, l]) => l).join(' and '))} ${atMax.length > 1 ? 'are' : 'is'} at the maximum: new taxes come with technology and tax laws.`);
    if (spend && !cuttable) why.push(`${icon('coin', { size: 13 })}Only bond interest and repayment are spent: there is nothing left to cut.`);
    todo = [offTaxes.length ? jumpBtn('taxes', `Switch on the ${offTaxes[0][1].toLowerCase()}`, 'tax') : raisable && !raisable.length ? '' : jumpBtn('taxes', 'Raise a tax', 'tax'),
      cuttable ? jumpBtn('spending', 'Cut a spending line', 'coin') : '', debtLink,
      works ? actButton({ cmd: 'set_works', args: { on: false }, label: 'Stop the works programme', icon: 'shovel-rail', slot: 'works' }) : '',
      openBtn('laws', { tab: 'laws' }, 'Open Laws to add taxes', 'laws')].filter(Boolean);
  } else {
    tone = cb.k === 'high' ? 'info' : 'pos';
    title = bal > 0 ? `Surplus of ${fmtMoney(bal)} a week${thisWeek}` : `Budget balanced${thisWeek}`;
    meaning = `Taxes cover spending. ${cb.k === 'high' ? `The treasury holds ${spanText(cb.weeks)} of spending, above the band: idle money could work for you.` : ''}`;
    todo = cb.k === 'high'
      ? [jumpBtn('spending', 'Raise spending', 'book'), jumpBtn('taxes', 'Cut a tax', 'tax'), tabBtn('debt', 'Open Assets to repay early', 'scroll'), openBtn('planner', { type: 'railway', plan: true }, 'Build a railway', 'building')]
      : [jumpBtn('spending', 'Change spending', 'coin'), jumpBtn('taxes', 'Change taxes', 'tax')];
  }
  return statusHtml({ tone, title, meaning, why, todo });
}

/** taxLockHtml(m, k) -> night 3: a locked chip naming the technology a tax needs (core/research/gates.js TAX_TECH). */
export function taxLockHtml(m, k) {
  const tid = TAX_TECH[k], name = String(m.tables?.techs?.rows?.find((r) => r.id === tid)?.name ?? tid ?? 'a technology').replace(/\s*\[[^\]]*\]/g, '');   // the bracket is a designers' note
  return `${lockChip(`needs ${name}`)} ${openBtn('techtree', { tech: tid }, 'Open Technology', 'rp')}`;
}

/** balanceOf(m) -> the weekly balance for the head plate: { bal, html, title }. The 4-week mean when the series is held, else this week. */
export function balanceOf(m) {
  const taxes = m.row('taxWeek', m.me, TAX_SLOTS.length), spend = m.row('spendWeek', m.me, LINES.length);
  if (!taxes || !spend) return { bal: null, html: notYet(), title: 'Weekly balance: taxes and minting in, spending out' };
  const sum = (r) => r.reduce((s, x) => s + x, 0), tMint = m.v('mintWeek') ?? 0;
  const tTax = sum(taxes), tSpend = sum(spend), week1 = tTax + tMint - tSpend;
  const wk = m.week ?? m.snap?.week, t4 = avg4(m.get(`series:taxWeek:${m.me}`), wk, tTax), s4 = avg4(m.get(`series:spendWeek:${m.me}`), wk, tSpend);
  const bal = t4 != null && s4 != null ? t4 + tMint - s4 : week1;
  const k = bal > 0.005 ? 'pos' : bal < -0.005 ? 'neg' : 'neutral', sign = bal > 0.005 ? '▲' : bal < -0.005 ? '▼' : '±';
  const word = k === 'pos' ? 'surplus' : k === 'neg' ? 'deficit' : 'balanced';
  const text = `${bal > 0.005 ? '+' : bal < -0.005 ? '−' : ''}${fmtMoney(Math.abs(bal))}`;
  return { bal, week1, title: `${word}: taxes and minting in, spending out. ${t4 != null ? `Mean of the last 4 weeks (this week ${week1 >= 0 ? '+' : '−'}${fmtMoney(Math.abs(week1))}).` : 'This week.'}`,
    html: `<span class="tn tn-${k} ex" data-explain="balance:${esc(m.meId)}" tabindex="0"><b class="ar">${sign}</b>${esc(text)}</span><small>a week · ${word}</small>` };
}
/** headWants(m) -> the two series the head plate's 4-week balance reads (every tab). */
export const headWants = (m) => wants(m).filter((w) => /^series:(taxWeek|spendWeek):\d+$/.test(w.key));

const r4 = (x) => Math.round(x * 1e4) / 1e4;
/** signTone(amt, dir) -> value() options as in Victoria 3's budget: money in green with +, money out red with −, nothing grey. */
export const signTone = (amt, dir) => (Number.isFinite(amt) && amt > 0.005 ? { tone: dir > 0 ? 'pos' : 'neg', arrow: dir > 0 ? '+' : '−' } : {});
const dashCol = (t = '') => `<span class="dim">${esc(t)}</span>`;

/** taxControlsHtml(m, taxes) -> the Revenue section: one row per tax (rate stepper, £ a week); the rest unfolds from the row. */
export function taxControlsHtml(m, taxes) {
  const on = m.row('taxOn', m.me, 5), rate = m.row('taxRate', m.me, 5), open = m.row('taxOpen', m.me, 5);
  if (!on || !rate) return noteHtml('lock', 'Tax controls: not yet on this map.');
  const band = m.row('taxBand', m.me, BAND_IDS.length), nG = m.ids?.goods?.length ?? 0, duty = nG ? m.row('dutyRate', m.me, nG) : null;
  const tMint = m.v('mintWeek') ?? 0;
  const items = TAX_SLOTS.map(([k, label, ic], t) => {
    const amt = k === 'tariffs' ? taxes?.[5] : taxes?.[t];
    const cell = taxes && Number.isFinite(amt) ? value(amt, 'money', { icon: null, explain: k === 'tariffs' ? null : `taxrate:${m.meId}:${k}`, ...signTone(amt, 1) }) : notYet();
    if (k === 'tariffs') return { label, amt, rate: null, html: rowHtml({ key: 'tax:tariffs', name: `${icon(ic)}${esc(label)}`, cols: [dashCol('per good'), cell], title: 'Tariffs are set per good in the trade screen' }) };
    const off = !on[t] ? ` <small class="tn tn-neutral">off</small>` : '';
    const title = k === 'land' || k === 'profit' ? `${label}: paid at the month end.` : label;
    const name = `${icon(ic)}${esc(label)}${off}`;
    const sw = !on[t] && open && !open[t] ? `<div class="dl">${taxLockHtml(m, k)}</div>`
      : `<div class="dl">${actButton({ cmd: 'set_tax_on', args: { tax: k, on: !on[t] }, label: on[t] ? 'Switch off' : 'Switch on', icon: on[t] ? 'cross' : 'check', slot: `tax-${k}`,
        title: on[t] ? '' : 'The first time may need a budget act in parliament.' })}</div>`;
    if (k === 'duty' || k === 'income') {
      // one stepper a band (income) or a dutiable good (duty); set_tax { band } / set_duty { good }
      const sub = (lbl, r, lo, hi, cmd, args) => {
        const to = (d) => r4(Math.max(lo, Math.min(hi, r + d)));
        const mk = (d) => (to(d) === r4(r) ? null : cmdAttrs({ cmd, args: { ...args, rate: to(d) }, arg: 'rate', slot: `tax-${k}`, from: r, fmt: 'pct' }));
        return `<div class="dl"><span class="k">${esc(lbl)}</span><span class="ctl">${stepHtml({ down: mk(-0.005), up: mk(0.005), text: esc(fmtPct(r, 1)), title: `${fmtPct(lo, 0)} to ${fmtPct(hi, 0)}` })}</span></div>`;
      };
      const goodName = (gid) => m.tables?.goods?.rows?.find((r) => r.id === gid)?.name ?? gid;
      const subs = !on[t] ? '' : k === 'income'
        ? BAND_IDS.map((b, j) => sub(`${b[0].toUpperCase()}${b.slice(1)} incomes`, band?.[j] ?? 0, RATE.BAND_MIN[j], RATE.BAND_MAX[j], 'set_tax', { tax: 'income', band: b })).join('')
        : DUTY_GOODS.map((gid) => { const g = m.ids.goods.indexOf(gid); return g < 0 || !duty ? '' : sub(goodName(gid), duty[g], RATE.DUTY_MIN, RATE.DUTY_MAX, 'set_duty', { good: gid }); }).join('');
      return { label, amt, rate: null, html: rowHtml({ key: `tax:${k}`, name, title, cols: [dashCol(!on[t] ? 'off' : k === 'duty' ? 'per good' : 'by band'), cell], pv: pvSlot(`tax-${k}`), detail: subs + sw }) };
    }
    const head = k === 'head', [lo, hi] = TAX_RANGE[k] ?? [0, 1], r = rate[t];
    const txt = head ? fmtMoney(r) : fmtPct(r), step = head ? 0.05 : 0.005;
    const to = (d) => r4(Math.max(lo, Math.min(hi, r + d)));
    const mk = (d) => (to(d) === r4(r) ? null : cmdAttrs({ cmd: 'set_tax', args: { tax: k, rate: to(d) }, arg: 'rate', slot: `tax-${k}`, from: r, fmt: head ? 'money-head' : 'pct' }));
    const rateCol = !on[t] ? dashCol('off') : stepHtml({ down: mk(-step), up: mk(step), text: esc(txt), title: `${head ? 'A head a year' : 'Share'}; highest ${head ? fmtMoney(hi) : fmtPct(hi)}` });
    const shown = head ? r : r * 100;
    const input = numInput(m, `tax-${k}`, Math.round(shown * 100) / 100, { min: head ? lo : lo * 100, max: head ? hi : hi * 100, step: head ? 0.01 : 0.5, label: `${label} rate` });
    const exact = on[t] ? `<div class="dl"><span class="k">Exact rate</span><span class="ctl">${input}${head ? '' : '%'} ${actButton({ cmd: 'set_tax', args: { tax: k }, input: `tax-${k}`, arg: 'rate', scale: head ? 1 : 0.01, label: 'Set', icon: 'check', slot: `tax-${k}`,
      from: r, fmt: head ? 'money-head' : 'pct' })}</span></div>` : '';
    const lim = `<div class="dl"><span class="k">${head ? 'A head a year, highest' : 'Highest rate'}</span>${esc(head ? fmtMoney(hi) : fmtPct(hi))}</div>`;
    return { label, amt, rate: r, html: rowHtml({ key: `tax:${k}`, name, title, cols: [rateCol, cell], pv: pvSlot(`tax-${k}`), detail: lim + exact + sw }) };
  });
  if (tMint > 0 || taxes) items.push({ label: 'Minting', amt: tMint, rate: null, html: rowHtml({ key: 'tax:mint', name: `${icon('coin')}Minting`, cols: [dashCol(), value(tMint, 'money', { icon: null, explain: `mint:${m.meId}`, ...signTone(tMint, 1) })], title: 'Coin minted this week counts as income' }) });
  const rows = sortedBy('tax', items, { name: (i) => i.label, rate: (i) => i.rate, amt: (i) => i.amt }).map((i) => i.html).join('');
  return sortHead('tax', [['name', 'Tax'], ['rate', 'Rate'], ['amt', 'A week']]) + rows;
}

/** revenueSection(m, taxes, tIn) -> the foldable Revenue section with its total on the header line. */
export function revenueSection(m, taxes, tIn) {
  return cardHtml('National Revenue', 'tax', taxControlsHtml(m, taxes), 'v3b', { key: 'Revenue', anchor: 'taxes', total: tIn == null ? '' : `${value(tIn, 'money', { icon: null, ...signTone(tIn, 1) })}<small> a week</small>` });
}

/**
 * lineEffect(k, f) -> { text, tone } plain words for what level f does (bible s.9.1 "one plain-words effect"), from the
 * engine rules: core/fiscal/budget.js runCaps (admin / education / health and public infrastructure run at most f), payBonus
 * (f > 1: (f - 1) x wages as a pay bonus), payRelief (f x the relief owed), research.js (speed 0.5 + 0.5 x min(1, f)). Police and Subsidies: no engine
 * rule reads their level yet (reported to the owner). Pure.
 */
export function lineEffect(k, f) {
  if (!(f >= 0)) return { text: '', tone: 'neutral' };
  const p = (x) => `${Math.round(x * 100)}%`, under = f < 1 - 1e-9, over = f > 1 + 1e-9;
  const bonus = over ? `; staff get a ${p(f - 1)} pay bonus` : '';
  const run = (what) => (!(f > 0) ? `${what} are shut: no money to run them` : under ? `${what} run at ${p(f)} at most` : `${what} run in full`) + bonus;
  const rt = under ? (f > 0 ? 'warn' : 'neg') : 'neutral';
  switch (k) {
    case 'admin': return { text: run('Tax offices and ministries'), tone: rt };
    case 'education': return { text: `${run('Schools and universities')}; research at ${p(0.5 + 0.5 * Math.min(1, f))} speed`, tone: rt };
    case 'health': return { text: run('Hospitals and sanitation'), tone: rt };
    case 'infra': {
      if (!under) return { text: 'Railways, ports and telegraphs kept up in full', tone: 'neutral' };
      const yr = (d) => 1 - Math.pow(1 - d * (1 - f), 12);
      return { text: `Unkept: telegraphs lose about ${p(yr(0.004))} of capacity a year, railways and ports ${p(yr(0.0025))}`, tone: 'neg' };
    }
    case 'relief': return { text: f > 0 ? `Pays ${p(f)} of the relief the unemployed are owed` : 'No relief paid to the unemployed', tone: f < 0.5 ? 'warn' : 'neutral' };
    case 'police': return { text: 'No effect in this build yet', tone: 'neutral' };
    // core/fiscal/levies.js runFullSubsidies: a full subsidy pays each subsidised building's whole weekly loss; the level is not read
    case 'subsidies': return { text: 'Pays the whole weekly loss of every building type you subsidise. The level does not change it: stop a subsidy in the breakdown below', tone: 'neutral' };
    default: return { text: '', tone: 'neutral' };
  }
}

/** spendControlsHtml(m, spend) -> the Expenses rows: level stepper (‹ 100% › = the -10 / +10 orders) and £ a week; the rest unfolds. */
export function spendControlsHtml(m, spend, funding = null) {
  const lvl = m.row('spendLevel', m.me, LINES.length), cap = m.v('spendCap'), forced = m.v('forcedBudget') === 1;
  if (!lvl) return noteHtml('lock', 'Spending controls: not yet on this map.');
  const top = forced ? 0.8 : (Number.isFinite(cap) ? cap : 1);
  const cellOf = (i, k) => (spend ? value(spend[i], 'money', { icon: null, explain: `spend:${m.meId}:${k}`, ...signTone(spend[i], -1) }) : notYet());
  const items = LINES.map(([k, label, ic], i) => {
    const amt = spend?.[i];
    if (i >= OBLIGATION_FROM) return { label, amt, lv: null, html: rowHtml({ key: `sp:${k}`, name: `${icon(ic)}${esc(label)}`, cols: [dashCol(), cellOf(i, k)], title: `${label}: ${OBLIGATION_NOTE[k] ?? 'set by your orders'}` }) };
    if (k === 'state_works') {
      const plan = funding?.cap ? `<div class="dl"><span class="k">Construction queue</span>${funding.queue.length} waiting</div><div class="dl">${funding.queue.map((q) => `<button type="button" data-open="planner" data-args="${esc(JSON.stringify({ state: q.state, type: q.type, plan: true }))}">${esc(m.tables?.buildings?.rows?.find((b) => b.id === q.type)?.name ?? q.type)} · ${esc(m.tables?.states?.rows?.find((s) => s.id === q.state)?.name ?? q.state)} × ${q.size}</button>`).join(' ')}</div>` : '';
      return { label, amt, lv: null, html: rowHtml({ key: `sp:${k}`, name: `${icon(ic)}${esc(label)}`, cols: [dashCol(), cellOf(i, k)], title: 'Paid week by week as government sites buy their construction points and materials. No level to set: pause projects in the construction queue.',
        detail: plan || `<div class="dl"><span class="k">${openBtn('works', {}, 'Open the construction queue', 'crane')}</span></div>` }) };
    }
    const L = lvl[i], eff = { ...lineEffect(k, L) };
    if (!(L > 0) && spend && spend[i] > 0.005) eff.text += `. This week's ${fmtMoney(spend[i])} paid the losses and debts of its state buildings, not their running`;
    const flag = eff.tone === 'warn' || eff.tone === 'neg' ? ` <span class="tn tn-${eff.tone}">${icon('warning', { size: 13, label: 'below full' })}</span>` : '';
    const to = (d) => Math.max(0, Math.min(top, Math.round((L + d) * 100) / 100));
    const mk = (d) => (to(d) === L ? null : cmdAttrs({ cmd: 'set_spending', args: { line: k, level: to(d) }, slot: `sp-${k}` }));
    const lvCol = k === 'subsidies' ? `<span title="A full subsidy pays each subsidised building's whole loss; the level is not read">${esc(fmtPct(L))}</span>` : stepHtml({ down: mk(-0.1), up: mk(0.1), text: esc(fmtPct(L)), title: `Level; your laws allow up to ${fmtPct(top)}${forced ? ' (a forced budget caps every line at 80%)' : ''}` });
    const detail = `<div class="dl">${esc(eff.text)}</div>` + (k === 'subsidies' ? subsidyBreakdownHtml(m) : '');
    return { label, amt, lv: L, html: rowHtml({ key: `sp:${k}`, name: `${icon(ic)}${esc(label)}${flag}`, cols: [lvCol, cellOf(i, k)], title: eff.text, pv: pvSlot(`sp-${k}`), detail }) };
  });
  const rows = sortedBy('spend', items, { name: (i) => i.label, rate: (i) => i.lv, amt: (i) => i.amt }).map((i) => i.html).join('');
  // night 3: core/fiscal/budget.js capToRevenue scales lines 0-7 at each month end to what the month's taxes plus the treasury cover
  const over = m.v('treasury') < 0 ? `<p class="note" title="At each month end every line is cut to what that month's taxes cover after bond interest, less the overdraft. Raise taxes first; bonds sell only outside a default spell and under the credit limit.">${icon('warning')}Overdrawn: a raise lasts only until the month end.</p>` : '';
  return sortHead('spend', [['name', 'Line'], ['rate', 'Level'], ['amt', 'A week']]) + rows + over;
}

export function expensesSection(m, spend, tSpend, funding) {
  return cardHtml('National Expenses', 'coin', spendControlsHtml(m, spend, funding), 'v3b', { key: 'Expenses', anchor: 'spending', total: tSpend == null ? '' : `${value(tSpend, 'money', { icon: null, ...signTone(tSpend, -1) })}<small> a week</small>` });
}


/**
 * subsidyBreakdownHtml(m) -> the Subsidies line by building (Raymond, 17 Dec 2026: "subsidies have no breakdown"): one group
 * per subsidised type with this week's total and a Stop button (nudge subsidy off, as on the building page), then each
 * building with its state, levels and what the treasury paid it (levies detail, worker/detail.js; bd.subsidyWeek).
 */
export function subsidyBreakdownHtml(m) {
  const L = m.get('levies');
  if (!L?.subsidyTypes?.length) return '';
  const groups = L.subsidyTypes.map((t) => {
    const bs = (L.subsidised ?? []).filter((b) => b.type === t.type).sort((a, b) => b.paid - a.paid);
    return { ...t, bs, paid: bs.reduce((a, b) => a + b.paid, 0), levels: bs.reduce((a, b) => a + (b.level || 0), 0) };
  }).sort((a, b) => b.paid - a.paid);
  const total = groups.reduce((a, g) => a + g.paid, 0);
  const rows = groups.map((g) => {
    const stop = actButton({ cmd: 'nudge', args: { kind: 'subsidy', type: g.type, on: false, buildingName: g.typeName }, label: 'Stop subsidy', icon: 'cross', slot: `sub-${g.type}`,
      title: 'Stopping it makes them cut wages or lay off when they lose money.' });
    const head = `<tr class="sub-type"><td>${icon(`b-${g.type}`, { size: 16, label: g.typeName })}<b>${esc(g.typeName)}</b> <small class="lw-dim">${g.bs.length} building${g.bs.length === 1 ? '' : 's'}, ${g.levels} level${g.levels === 1 ? '' : 's'}</small></td><td class="n"><b>${esc(fmtMoney(g.paid))}</b></td><td>${stop}${pvSlot(`sub-${g.type}`)}</td></tr>`;
    const each = g.bs.map((b) => `<tr><td style="padding-left:28px"><a class="lk" role="link" tabindex="0" data-open="building" data-args="${esc(JSON.stringify({ building: b.id }))}">${esc(b.stateName)}</a> <small class="lw-dim">${b.level} level${b.level === 1 ? '' : 's'}</small></td><td class="n">${b.paid > 0.005 ? esc(fmtMoney(b.paid)) : '<small class="lw-dim">no loss</small>'}</td><td></td></tr>`).join('');
    return head + each;
  }).join('');
  return `<details class="sub-break" data-anchor="subsidies" data-ui="subBreak"${(m.ui.subBreak ?? true) ? ' open' : ''} style="margin-top:8px"><summary><b>${icon('coin')}Subsidies this week: ${esc(fmtMoney(total))}, by building</b></summary>
    <p class="note">The treasury pays each subsidised building's whole loss every week, so it never cuts wages or lays off. Stopping a subsidy saves this money; those buildings may then shrink.</p>
    <table class="ctl-tab"><thead><tr><th>Building</th><th class="n">Paid this week</th><th></th></tr></thead><tbody>${rows}</tbody></table></details>`;
}

/**
 * outlook(treasury, bal, week, year) -> the bible s.9.1 5-year line, "if nothing changes": this week's taxes less spending
 * carried forward with no growth, no new bonds and no interest change. { kind:'runs-out', weeks, when } when the cash
 * would hit zero inside 5 years, else { kind:'cash', in5 } (the cash after 260 weeks). null when not known.
 */
export function outlook(treasury, bal, week, year) {
  if (!Number.isFinite(treasury) || !Number.isFinite(bal)) return null;
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  if (bal < 0 && treasury > 0 && treasury / -bal < 260) {
    const weeks = Math.floor(treasury / -bal), at = (Number.isFinite(week) ? week : 0) + weeks;
    const y0 = Number.isFinite(year) && Number.isFinite(week) ? year - Math.floor(week / 52) : 1836;
    return { kind: 'runs-out', weeks, when: `${MONTHS[Math.min(11, Math.floor(((at % 52) / 52) * 12))]} ${y0 + Math.floor(at / 52)}` };
  }
  return { kind: 'cash', in5: treasury + 260 * bal };
}

function outlookHtml(o) {
  if (!o) return notYet();
  if (o.kind === 'runs-out') return `${chip('neg', `cash runs out in ${o.weeks} weeks (${o.when})`, { icon: 'timer' })}`;
  return value(o.in5, 'money', { tone: o.in5 < 0 ? 'neg' : 'pos', word: 'in 5 years' });
}

/** compositionItems(list, arr) -> treemap items (£ a week) for the tax slots or budget lines, with their icon; null / empty when the row is missing. */
export function compositionItems(list, arr) {
  if (!arr) return [];
  return list.map(([k, label, ic], i) => ({ label, icon: ic, value: arr[i] })).filter((x) => Number.isFinite(x.value) && x.value > 0);
}

/** budgetTreemapsHtml(taxes, spend) -> UI rework s.10: where the money comes from and where it goes, as two composition treemaps. */
export function budgetTreemapsHtml(taxes, spend, mint = 0) {
  const tm = (items, title) => treemap(items, { w: 220, h: 150, top: 5, fmt: fmtMoney, title });
  return `<div class="grid">${cardHtml('Revenue by tax', 'tax', tm([...compositionItems(TAX_SLOTS, taxes), ...(mint > 0 ? [{ label: 'Minting', icon: 'coin', value: mint }] : [])], 'Income this week'))}${cardHtml('Spending by line', 'coin', tm(compositionItems(LINES, spend), 'Spending this week'))}</div>`;
}

export function html(m) {
  const me = m.me, nid = m.meId;
  const treasury = m.v('treasury');
  const ser = m.get(`series:treasury:${me}`)?.values?.[0];
  const before = ser && ser.length >= 2 ? ser[ser.length - 2] : null;
  const taxes = m.row('taxWeek', me, TAX_SLOTS.length);
  const spend = m.row('spendWeek', me, LINES.length);
  const sum = (r) => (r ? r.reduce((s, x) => s + x, 0) : null);
  const tMint = m.v('mintWeek') ?? 0;   // minting this week: income beside the taxes
  const tTax = sum(taxes), tSpend = sum(spend), tIn = tTax == null ? null : tTax + tMint;

  // --- treasury (folded: the head plate carries the cash figure)
  let balHtml = notYet();
  if (tTax != null && tSpend != null) {
    const bal = tIn - tSpend;
    const k = bal > 0 ? 'pos' : bal < 0 ? 'neg' : 'neutral';
    balHtml = value(bal, 'money', { explain: `balance:${nid}`, tone: k, arrow: bal > 0 ? '▲' : bal < 0 ? '▼' : '±', word: bal > 0 ? 'surplus' : bal < 0 ? 'deficit' : 'even' });
  }
  const fac = factorOf(m);
  const cb = cashBand(treasury, tSpend, fac.f);
  const bandTip = `The cash band is ${CASH_BAND.LO}-${CASH_BAND.HI} weeks of spending${fac.f !== 1 ? ` x ${fac.f}${fac.from ? ` for ${fac.from}` : ''}` : ''}. "If nothing changes" carries a year's average revenue less this week's spending forward 5 years: no growth, no new bonds.`;
  const top = cardHtml('Treasury and outlook', 'treasury', `<div title="${esc(bandTip)}">` + kvHtml([
    ['treasury', 'Cash in the treasury', `${value(treasury, 'money', { explain: `cashband:${nid}` })} ${ok(before) && ok(treasury) ? delta(treasury, before, { upIsGood: true }) : ''}`],
    ['coin', 'This week: in − out', balHtml],
    ['timer', 'Cash band', `${cashBandHtml(cb)}`],
    ['trend', 'If nothing changes', outlookHtml(tSpend != null && ok(m.v('revenueYear')) ? outlook(treasury, m.v('revenueYear') / 52 - tSpend, m.week, m.date?.year) : null)],
  ]) + (() => { const s = avg4(m.get(`series:spendWeek:${me}`), m.week, tSpend) ?? tSpend ?? NaN; return cashChartHtml(ser, cb.lo * s, cb.hi * s); })() + '</div>', '', { shut: true });

  // --- works programme (P5) and the auto-budget
  const works = m.v('works');
  let worksBody;
  if (works === undefined) worksBody = kvHtml([['shovel-rail', 'Works programme', notYet()]]);
  else {
    const on = works === 1;
    worksBody = kvHtml([
      ['shovel-rail', 'Works programme (jobs for the unemployed)', on ? chip('info', 'on: hiring the unemployed', { icon: 'shovel-rail' }) : chip('neutral', 'off', { icon: 'shovel-rail' })],
      ['coin', 'Spent on it this week', value(m.v('worksWeek'), 'money', { explain: `works:${nid}` })],
    ]) + `<div class="ctl" style="margin-top:8px" title="Jobs in a slump come from the works programme, not from the bank rate.">${actButton({ cmd: 'set_works', args: { on: !on }, label: on ? 'Stop the works programme' : 'Start the works programme', icon: 'shovel-rail', slot: 'works' })}</div>${pvSlot('works')}`;
  }
  // bible s.9.1 "turn on the optional auto-budget (same fiscal rule as the AI, including the 7% / 5.5% works trigger)"
  const auto = m.v('autoBudget');
  if (auto !== undefined) {
    const aOn = auto === 1;
    worksBody += `<h4 class="sub">${icon('treasury', { size: 14 })}Auto-budget</h4>` + kvHtml([
      ['treasury', 'Auto-budget', aOn ? chip('info', 'on: the treasury desk runs your budget', { icon: 'check' }) : chip('neutral', 'off: you set every tax and line')],
    ]) + `<div class="ctl" style="margin-top:8px">${actButton({ cmd: 'set_auto_budget', args: { on: !aOn }, label: aOn ? 'Take the budget back' : 'Hand the budget to the treasury desk', icon: aOn ? 'cross' : 'check', slot: 'autobudget',
      title: aOn ? '' : 'The desk follows the AI nations\' rule each week: it holds the cash band by changing taxes and spending lines (one step a quarter), sets the repayment pace and starts or stops the works programme at 7% / 5.5% unemployment. It never changes the tariff, lends abroad or answers event cards. You can take it back at any time.' })}</div>${pvSlot('autobudget')}`.replace('<div class="ctl"', `<div class="ctl" title="${esc(aOn ? 'Your own changes still go through, and the desk may undo them at its next step. Each change it makes is recorded in the Ledger log with its reasons.' : 'Off by default. The desk works in the same quarterly steps as the AI nations, so it is slow to react.')}"`);
  }

  const funding = m.get('stateWorks');
  return budgetAdvice(m, { tTax, tSpend, cb, taxes, spend, tMint })
    + revenueSection(m, taxes, tIn)
    + expensesSection(m, spend, tSpend, funding)
    + stampHtml(m)
    + cardHtml('Public works and auto-budget', 'shovel-rail', worksBody, '', { shut: true, anchor: 'works' })
    + top;
}

const ok = (v) => typeof v === 'number' && Number.isFinite(v);

/** Stamp duties (bible s.9.1 Actions "set the stamp duty", core/fiscal/levies.js): words per kind. */
const STAMP_TEXT = {
  shares: ['scroll', 'On share issues', 'A cut of every new share issue. Collects nothing until companies issue shares.'],
  building: ['crane', 'On new private building', 'Paid once when a private site starts: cools late booms and spares banks; it will not stop a crash.'],
};

/** stampHtml(m) -> the Stamp duties section: a row per duty (rate stepper, collected so far); exact rate, the tech lock and the words unfold. */
export function stampHtml(m) {
  const L = m.get('levies');
  if (!L) return '';
  if (!L.on) return cardHtml('Stamp duties', 'scroll', notYet('budget'), '', { shut: true });
  const rows = L.stamp.map((s) => {
    const [ic, label, what] = STAMP_TEXT[s.kind] ?? ['scroll', s.kind, ''];
    const key = `stamp_${s.kind}`;
    const to = (d) => r4(Math.max(0, Math.min(s.max, s.rate + d)));
    const mk = (d) => (to(d) === r4(s.rate) ? null : cmdAttrs({ cmd: 'set_stamp', args: { kind: s.kind, rate: to(d) }, arg: 'rate', slot: `stamp-${s.kind}` }));
    const lock = chip('neutral', `needs ${String(s.tech ?? '').replace(/\s*\[[^\]]*\]/g, '')}`, { icon: 'lock' });
    const rateCol = !s.open ? lock : stepHtml({ down: mk(-0.005), up: mk(0.005), text: esc(fmtPct(s.rate, 1)), title: `0 to ${fmtPct(s.max, 0)}` });
    const exact = s.open ? `<div class="dl"><span class="k">Exact rate</span><span class="ctl">${numInput(m, key, +(100 * s.rate).toFixed(1), { min: 0, max: 100 * s.max, step: 0.5, label: `${label} %` })} % `
      + `${actButton({ cmd: 'set_stamp', args: { kind: s.kind }, input: key, arg: 'rate', scale: 0.01, label: 'Set', icon: 'check', slot: `stamp-${s.kind}` })}</span></div>` : '';
    return rowHtml({ key: `stamp:${s.kind}`, name: `${icon(ic, { size: 14 })}${esc(label)}`, title: what, cols: [rateCol, s.open ? esc(fmtMoney(s.collected)) : '—'], pv: pvSlot(`stamp-${s.kind}`),
      detail: `<div class="dl"><span class="k">Allowed</span>0 to ${esc(fmtPct(s.max, 0))}</div><div class="dl"><span class="k">Collected so far</span>${s.open ? esc(fmtMoney(s.collected)) : '—'}</div>${exact}` });
  }).join('');
  return cardHtml('Stamp duties', 'scroll', `<div class="mr-hd"><span>Duty</span><span class="n">Rate</span><span class="n">Collected</span></div>${rows}`, '', { shut: true, anchor: 'stamp' });
}
