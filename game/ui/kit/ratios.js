// Victoria 3's building figures (Raymond 17 Dec: no "return"; docs/ledger/design/ai-and-ui.md). Shown on building rows, building-type
// rows, the Registry and the building page. Pure; no new simulation data.
//
//   Revenue          = sales, £ a week
//   Balance          = revenue − inputs − wages, £ a week (the profit the sim already records)
//   Productivity     = (revenue − inputs) ÷ workers × 52, £ a year per 1,000 workers (the game's wage unit: bWage is per 1,000 a week)
//   Profitability    = Productivity ÷ the worker-weighted average Productivity of the same type in the world − 1 (±%)
//   Profitability (all) = the same against every building in the world
//
//   productivityOf(revenueWeek, inputsWeek, staff) -> Productivity, or null (staff in heads)
//   ratiosOf({ profitWeek, revenueWeek, inputsWeek, staff, typeAvg, allAvg }) -> { revenue, balance, productivity, profitability, profitabilityAll }
//   ratioCells(r) -> the same keys as HTML (signed, with the arrow, for rows)
//   RATIO_COLS    [{ key, label, unit, title }] the three row columns, in row order: profitability, profitabilityAll, productivity

import { esc } from './html.js';
import { money, pct, ok, ARROW, DASH, MINUS } from './fmt.js';

export const WEEKS_A_YEAR = 52;
const pos = (x) => ok(x) && x > 0;

export const productivityOf = (rev, inp, staff) => (ok(rev) && ok(inp) && pos(staff) ? (rev - inp) * WEEKS_A_YEAR * 1000 / staff : null);

export function ratiosOf({ profitWeek, revenueWeek, inputsWeek, staff, typeAvg, allAvg } = {}) {
  const productivity = productivityOf(revenueWeek, inputsWeek, staff);
  const rel = (a) => (ok(productivity) && pos(a) ? productivity / a - 1 : null);
  return { revenue: ok(revenueWeek) ? revenueWeek : null, balance: ok(profitWeek) ? profitWeek : null, productivity,
    profitability: rel(typeAvg), profitabilityAll: rel(allAvg) };
}

export const RATIO_COLS = Object.freeze([
  { key: 'profitability', label: 'Profitability', unit: '%', title: 'Profitability (as in Victoria 3): its Productivity against the average building of the same type in the world. +25% = a quarter above.' },
  { key: 'profitabilityAll', label: 'vs all', unit: '%', title: 'Profitability against every building in the world.' },
  { key: 'productivity', label: 'Productivity', unit: '/yr', title: 'Productivity (as in Victoria 3) = (revenue − inputs) ÷ workers × 52: the value 1,000 workers add in a year. Set it against their wages.' },
]);

/** BALANCE_TITLE / balanceTip(revenue) -> the Balance cell's tooltip, with the revenue it comes from. */
export const BALANCE_TITLE = 'Balance a week = revenue − inputs − wages, plus subsidies received, minus licence fees.';
export const balanceTip = (revenue) => `${BALANCE_TITLE}${ok(revenue) ? ` Revenue ${money(revenue)} a week.` : ''}`;

const signed = (txt, v) => `<span class="rt ${v > 0 ? 'rt-up' : v < 0 ? 'rt-down' : 'rt-flat'}"><b class="ar">${v > 0 ? ARROW.up : v < 0 ? ARROW.down : ARROW.flat}</b>${esc(txt)}</span>`;
const none = `<span class="rt rt-none">${DASH}</span>`;
const sp = (v) => `${v >= 0 ? '+' : MINUS}${pct(Math.abs(v))}`;

export function ratioCells(r = {}) {
  return {
    profitability: ok(r.profitability) ? signed(sp(r.profitability), r.profitability) : none,
    profitabilityAll: ok(r.profitabilityAll) ? signed(sp(r.profitabilityAll), r.profitabilityAll) : none,
    productivity: ok(r.productivity) ? signed(money(r.productivity), r.productivity) : none,
    balance: ok(r.balance) ? signed(money(r.balance), r.balance) : none,
    revenue: ok(r.revenue) ? `<span class="rt">${esc(money(r.revenue))}</span>` : none,
  };
}
