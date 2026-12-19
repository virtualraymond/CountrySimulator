// Money tab 2: States, as Victoria 3's Budget "States" tab. Each own state's taxes paid and the money spent in it this week
// (flows.taxState / spendState, core/fiscal stateBook and bookSpend), then the taxes lost there: tax waste (due but not asked
// for: the collection rate) and uncollected (asked, not paid: payers short of cash). The lever is the collection rate:
// 0.60 + 0.35 x min(1, tax-office points / need points) (core/fiscal/taxes.js collection), so each row offers tax offices.

import { icon } from '../../kit/icons.js';
import { esc } from '../../kit/html.js';
import { value, notYet } from '../../kit/chips.js';
import { cardHtml, rowHtml, openBtn, noteHtml } from './index.js';
import { money as fmtMoney, pct as fmtPct } from '../../kit/fmt.js';
import { TAX_SLOTS, LINES, signTone } from './budget.js';

export const id = 'states';
export const name = 'States';
const ICON = 'map';
export { ICON as icon };

/** Collection rate rule (core/fiscal/consts.js COLLECT_BASE, COLLECT_SPAN): the floor and the most tax offices add. */
export const COLLECT = Object.freeze({ BASE: 0.60, SPAN: 0.35 });

const fin = (x) => typeof x === 'number' && Number.isFinite(x);
const sum = (r) => (r ? r.reduce((s, x) => s + (fin(x) ? x : 0), 0) : 0);

/**
 * stateBooks(m) -> { rows, rest } for the player's states: rows [{ s, id, name, tax, spend, waste, owed, collect, cap, need }];
 * rest = { tax, spend }: what was not booked to a state (upper-band income tax, tariffs; bond interest, repayment, bank
 * rescues ...). null when the game sends no state books (an older save before its first week, or the budget off).
 */
export function stateBooks(m) {
  if (!m.has('taxState') && !m.has('spendState') && !m.has('collect')) return null;
  const owner = m.stat?.stateNation ?? [], ids = m.ids?.states ?? [];
  const rows = [];
  for (let s = 0; s < owner.length; s++) {
    if (owner[s] !== m.me) continue;
    rows.push({ s, id: ids[s] ?? String(s), name: m.sName(s), tax: m.v('taxState', s) ?? 0, spend: m.v('spendState', s) ?? 0,
      waste: m.v('wasteState', s) ?? 0, owed: m.v('owedState', s) ?? 0, collect: m.v('collect', s), cap: m.v('collectCap', s), need: m.v('collectNeed', s) });
  }
  const tTax = sum(m.row('taxWeek', m.me, TAX_SLOTS.length)), tSpend = sum(m.row('spendWeek', m.me, LINES.length));
  const rest = { tax: Math.max(0, tTax - sum(rows.map((r) => r.tax))), spend: Math.max(0, tSpend - sum(rows.map((r) => r.spend))) };
  return { rows, rest };
}

/** collectionText(r) -> plain words for a state's collection rate and what tax offices would add. */
export function collectionText(r) {
  if (!fin(r.collect)) return 'Collection rate not known yet.';
  const top = COLLECT.BASE + COLLECT.SPAN;
  if (!(r.need > 0)) return `Collection ${fmtPct(r.collect)}: no tax is on here that needs tax offices.`;
  const have = fin(r.cap) ? r.cap : 0;
  if (have >= r.need - 1e-9) return `Collection ${fmtPct(r.collect)}, the highest: tax offices give ${have.toFixed(1)} points, the taxes on need ${r.need.toFixed(1)}.`;
  return `Collection ${fmtPct(r.collect)} of ${fmtPct(top)} possible: tax offices give ${have.toFixed(1)} points of the ${r.need.toFixed(1)} the taxes on need. `
    + `Each point short costs ${fmtPct(COLLECT.SPAN / r.need, 1)} of every tax here.`;
}

/** officeBtn(r) -> 'Build tax offices' into the planner for this state, or '' when the state is at the highest rate. */
function officeBtn(r) {
  if (!(r.need > 0) || (fin(r.cap) && r.cap >= r.need - 1e-9)) return '';
  return openBtn('planner', { state: r.id, type: 'tax_offices', plan: true }, 'Build tax offices here', 'building');
}

const stateLink = (r) => `<a class="lk" role="link" tabindex="0" data-open="state" data-args="${esc(JSON.stringify({ state: r.id }))}">${esc(r.name)}</a>`;
const money = (x, dir) => value(x, 'money', { icon: null, ...signTone(x, dir) });

function detailOf(r) {
  const lost = r.waste + r.owed;
  return `<div class="dl">${icon('tax', { size: 13 })}${esc(collectionText(r))}</div>`
    + `<div class="dl"><span class="k">Tax waste</span>${esc(fmtMoney(r.waste))}<span class="k">Uncollected</span>${esc(fmtMoney(r.owed))}${lost > 0.005 ? `<span class="k">Net of both</span>${esc(fmtMoney(r.tax - r.spend))}` : ''}</div>`
    + `<div class="dl">${officeBtn(r)} ${openBtn('state', { state: r.id }, 'Open state', 'map')}</div>`;
}

/** booksSection(b) -> the States section: a row per state (expenses, taxes), largest taxpayer first, then nation-wide. */
export function booksSection(b) {
  const rows = [...b.rows].sort((x, y) => y.tax - x.tax || y.spend - x.spend);
  const head = `<div class="mr-hd v3hd"><span class="mr-n">State</span><span class="mr-c n">Expenses</span><span class="mr-c n">Taxes</span></div>`;
  const body = rows.map((r) => rowHtml({ key: `st:${r.id}`, name: stateLink(r), cols: [money(r.spend, -1), money(r.tax, 1)], detail: detailOf(r),
    title: `${r.name}: paid ${fmtMoney(r.tax)} in taxes, received ${fmtMoney(r.spend)} of spending this week` })).join('');
  const rest = rowHtml({ key: 'st:nation', name: `${icon('flag', { size: 14 })}<i>Nation-wide</i>`, cols: [money(b.rest.spend, -1), money(b.rest.tax, 1)],
    title: 'Not paid in one state: income tax on owners\' payouts and tariffs; bond interest, repayment and bank rescues' });
  const tot = sum(rows.map((r) => r.tax)) + b.rest.tax - sum(rows.map((r) => r.spend)) - b.rest.spend;
  return cardHtml('States', 'map', head + body + rest + noteHtml('timer', 'This week. Land and profit taxes are paid at the month end, so a state swings week to week.'), 'v3b',
    { key: 'StateBooks', total: `${value(tot, 'money', { icon: null, ...signTone(Math.abs(tot), tot >= 0 ? 1 : -1) })}<small> a week</small>` });
}

/** wasteSection(b) -> V3's Tax Waste list: states losing taxes, most first; the uncollected share of what was due. */
export function wasteSection(b) {
  const rows = b.rows.filter((r) => r.waste + r.owed > 0.005).sort((x, y) => (y.waste + y.owed) - (x.waste + x.owed));
  const lost = sum(rows.map((r) => r.waste + r.owed));
  const head = `<div class="mr-hd v3hd"><span class="mr-n">State</span><span class="mr-c n">Tax waste</span><span class="mr-c n">Uncollected</span></div>`;
  const body = rows.length ? rows.map((r) => {
    const due = r.tax + r.waste + r.owed, share = due > 0 ? r.owed / due : 0;
    const owed = r.owed > 0.005 ? `<span class="tn tn-neg">−${esc(fmtMoney(r.owed))} <small>(${esc(fmtPct(share, 1))})</small></span>` : `<span class="dim">${esc(fmtMoney(0))}</span>`;
    return rowHtml({ key: `sw:${r.id}`, name: stateLink(r), cols: [money(r.waste, -1), owed], detail: detailOf(r),
      title: 'Tax waste: due but not asked for, as the collection rate is below full. Uncollected: asked for, but the payers had not the cash.' });
  }).join('') : noteHtml('check', 'No state lost taxes this week.');
  return cardHtml('Tax waste', 'warning', head + body, 'v3b', { key: 'TaxWaste', total: lost > 0.005 ? `${value(lost, 'money', { icon: null, tone: 'neg', arrow: '−' })}<small> a week</small>` : '' });
}

export function html(m) {
  const b = stateBooks(m);
  if (!b) return cardHtml('States', 'map', notYet(), 'v3b', { key: 'StateBooks' });
  if (!b.rows.length) return cardHtml('States', 'map', noteHtml('info', 'This nation holds no states.'), 'v3b', { key: 'StateBooks' });
  return booksSection(b) + wasteSection(b);
}
