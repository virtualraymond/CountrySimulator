// Stocks as weeks of cover (design/markets-trade.md "Prices and stocks"). Pure HTML strings.
//
//   coverWeeks(stock, perWeek)        -> weeks the stock lasts at perWeek (null when nothing is wanted)
//   coverKind(weeks)                  -> 'neg' under 1 week, 'warn' under 3, 'neutral' otherwise
//   coverChip(weeks, { title })       -> '[timer] 4.2 wk' toned, with a warning icon when short (colour paired with an icon)
//   stockSplit({ shelf, inStock, store, spoiled }) -> the hover lines: where the stock sits and what spoiled this week

import { esc } from './html.js';
import { icon } from './icons.js';
import { tone } from './tone.js';
import { ok, qtyText, DASH } from './fmt.js';

export const COVER_SHORT = 1, COVER_LOW = 3;

export const coverWeeks = (stock, perWeek) => (ok(stock) && ok(perWeek) && perWeek > 1e-9 ? Math.max(0, stock) / perWeek : null);

export const coverKind = (w) => (!ok(w) ? 'neutral' : w < COVER_SHORT ? 'neg' : w < COVER_LOW ? 'warn' : 'neutral');

export const weeksText = (w) => (!ok(w) ? DASH : w >= 99 ? '99+ wk' : `${w < 10 ? w.toFixed(1) : Math.round(w)} wk`);

export function coverChip(w, { title = null } = {}) {
  if (!ok(w)) return `<span class="num na"${title ? ` title="${esc(title)}"` : ''}>${DASH}</span>`;
  const k = coverKind(w), t = tone(k, { icon: k === 'neutral' ? 'timer' : 'warning' });
  return `<span class="num ${t.cls}"${title ? ` title="${esc(title)}"` : ''}>${icon(k === 'neutral' ? 'timer' : 'warning')}${esc(weeksText(w))}</span>`;
}

export function stockSplit({ shelf, inStock, store, spoiled } = {}) {
  const l = [];
  if (ok(shelf)) l.push(`Unsold, on sellers' shelves and with traders: ${qtyText(shelf)}`);
  if (ok(inStock)) l.push(`In buildings' input stocks: ${qtyText(inStock)}`);
  if (ok(store)) l.push(`State stores: ${qtyText(store)}`);
  if (ok(spoiled) && spoiled > 0) l.push(`Spoiled this week: ${qtyText(spoiled)}`);
  return l.join('\n');
}
