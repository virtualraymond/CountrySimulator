// Money tab 2: States, as Victoria 3's Budget "States" tab. Each own state's taxes paid and the money spent in it this week
// (flows.taxState / spendState, core/fiscal stateBook and bookSpend), then the taxes lost there: tax waste (due but not asked
// for: the collection rate) and uncollected (asked, not paid: payers short of cash). The lever is the collection rate:
// 0.60 + 0.35 x min(1, tax-office points / need points) (core/fiscal/taxes.js collection), so each row offers tax offices.

import { icon } from '../../kit/icons.js';
import { esc } from '../../kit/html.js';
import { value, notYet } from '../../kit/chips.js';
import { cardHtml, openBtn, noteHtml, v3Money, v3List } from './index.js';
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

const stateLink = (r) => `<a role="link" tabindex="0" data-open="state" data-args="${esc(JSON.stringify({ state: r.id }))}">${esc(r.name)}</a>`;

function detailOf(r) {
  return `<div class="dl">${icon('tax', { size: 13 })}${esc(collectionText(r))}</div>`
    + `<div class="dl"><span class="k">Tax waste</span>${esc(fmtMoney(r.waste))}<span class="k">Uncollected</span>${esc(fmtMoney(r.owed))}</div>`
    + `<div class="dl">${officeBtn(r)} ${openBtn('state', { state: r.id }, 'Open state', 'map')}</div>`;
}

/** full(r) -> true when the state's tax offices cover what the taxes on need (collection at its highest). */
const full = (r) => !(r.need > 0) || (fin(r.cap) && r.cap >= r.need - 1e-9);

/**
 * unrealizedSection(m) -> Victoria 3's Unrealized Taxes (Overview, under the expenses): State | Tax Waste | Uncollected,
 * states losing taxes, most first. Tax waste: due but not asked for (collection below full); uncollected: asked, not paid.
 */
export function unrealizedSection(m) {
  const b = stateBooks(m);
  if (!b?.rows.length) return '';
  const rows = b.rows.filter((r) => r.waste + r.owed > 0.005).sort((x, y) => (y.waste + y.owed) - (x.waste + x.owed));
  const lost = sum(rows.map((r) => r.waste + r.owed));
  const list = v3List({ cols: [['State', 'minmax(0, 1fr)'], ['Tax Waste', '96px'], ['Uncollected', '140px']],
    rows: rows.map((r) => {
      const due = r.tax + r.waste + r.owed, share = due > 0 ? r.owed / due : 0;
      return { key: `sw:${r.id}`, detail: detailOf(r), title: 'Tax waste: due but not asked for, as collection is below full. Uncollected: asked for, but the payers had not the cash.',
        cells: [stateLink(r), v3Money(r.waste, -1), `${v3Money(r.owed, -1)}${r.owed > 0.005 ? ` <span class="v3m v3m-neg">(−${esc(fmtPct(share, 1))})</span>` : ''}`] };
    }), empty: noteHtml('check', 'No state lost taxes this week.') });
  return cardHtml('Unrealized Taxes', 'warning', list, 'v3b', { key: 'TaxWaste', anchor: 'waste', total: v3Money(lost, -1) });
}

/** html(m) -> the States tab: State | Collection (✓ at its highest, ✗ short) | Expenses | Taxes, a plate per state. */
export function html(m) {
  const b = stateBooks(m);
  if (!b) return noteHtml('lock', 'State books: not yet (they fill from the first week).');
  if (!b.rows.length) return noteHtml('info', 'This nation holds no states.');
  const rows = [...b.rows].sort((x, y) => y.tax - x.tax || y.spend - x.spend).map((r) => ({
    key: `st:${r.id}`, detail: detailOf(r), title: `${r.name}: paid ${fmtMoney(r.tax)} in taxes, received ${fmtMoney(r.spend)} of spending this week. ${collectionText(r)}`,
    cells: [stateLink(r), fin(r.collect) ? `${esc(fmtPct(r.collect))}<b class="ok-x ${full(r) ? 'y' : 'n'}" aria-label="${full(r) ? 'at its highest' : 'short of tax offices'}">${full(r) ? '✓' : '✗'}</b>` : '—',
      v3Money(r.spend, -1), v3Money(r.tax, 1)] }));
  rows.push({ key: 'st:nation', title: 'Not paid in one state: income tax on owners\' payouts and tariffs; bond interest, repayment and bank rescues',
    cells: ['<i>Nation-wide</i>', '', v3Money(b.rest.spend, -1), v3Money(b.rest.tax, 1)] });
  return v3List({ big: true, cols: [['State', 'minmax(0, 1fr)'], ['Collection', '92px'], ['Expenses', '84px'], ['Taxes', '84px']], rows })
    + noteHtml('timer', 'This week. Land and profit taxes are paid at the month end, so a state swings week to week.');
}
