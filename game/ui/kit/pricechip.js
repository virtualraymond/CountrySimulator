// Price chip (UI rework s.2, docs/ledger/UI-REWORK.md "Price chip"; picture: reference/ui/mockups/market-goods.png, building-page.png).
// Every good, anywhere: [icon] £12.0 ▲75% with a small bar against its base price. Orange ▲ = more expensive than base, blue ▼ = cheaper
// (the colour always comes with the arrow and the percentage). Pure HTML strings (Node-testable); styles are in theme.css (.pc).
//
//   priceText(v)                        '£5.20' under £10, '£12.0' under £100, then money(): '£240', '£1.2k'
//   priceTone(price, base)              'cheap' | 'low' | 'normal' | 'high' | 'dear' | null (same bands as vsBase / the map)
//   priceChip(price, base, { good, name, explain, open = true, bar = true, icon = true })
//       good    id: shows the good's icon and, with open, a small ↗ that opens the good (Market, side panel from step 6)
//       state   state id: the ↗ opens the good's side panel at that state's market (the building page passes its own state)
//       explain an Explain id (e.g. price:<state>:<good>): hovering shows the one-level tooltip, clicking pins it
//               (the tooltip names the price at the market capital, base, balance and the top three drivers)
//       bar     the 0.25x..1.75x gauge with the base tick under the number

import { esc } from './html.js';
import { icon } from './icons.js';
import { DASH, ARROW, MINUS, money, ok } from './fmt.js';

export function priceText(v) {
  if (!ok(v)) return DASH;
  const a = Math.abs(v);
  if (a < 10) return money(v);
  if (a < 100) return `${v < 0 ? MINUS : ''}£${a.toFixed(1)}`;
  return money(v);
}

export function priceTone(price, base) {
  if (!ok(price) || !ok(base) || base <= 0) return null;
  const r = price / base;
  return r < 0.75 ? 'cheap' : r < 0.99 ? 'low' : r <= 1.01 ? 'normal' : r < 1.3 ? 'high' : 'dear';
}

export function priceChip(price, base, { good = null, name = null, explain = null, open = true, bar = true, icon: withIcon = true, state = null } = {}) {
  const tone = priceTone(price, base);
  const ic = good && withIcon ? icon(`g-${good}`, { size: 16, label: name ?? good }) : '';
  const attrs = explain ? ` data-explain="${esc(explain)}" tabindex="0"` : '';
  if (!tone) return `<span class="pc pc-none"${attrs}>${ic}<b class="pc-p">${ok(price) ? priceText(price) : DASH}</b></span>`;
  const r = price / base, d = r - 1, pctTxt = `${Math.round(Math.abs(d) * 100)}%`;
  const ar = tone === 'normal' ? '·' : d > 0 ? ARROW.up : ARROW.down;
  const dTxt = tone === 'normal' ? '±0%' : `${ar}${pctTxt}`;
  const x = Math.max(0, Math.min(100, 50 + 50 * (r - 1) / 0.75)), lo = Math.min(50, x), w = Math.abs(x - 50);
  const gauge = bar ? `<i class="pc-bar"><u class="pcf-${tone}" style="left:${lo.toFixed(1)}%;width:${w.toFixed(1)}%"></u><s></s></i>` : '';
  const go = good && open ? `<a class="pc-go" role="link" tabindex="0" data-open="${state ? 'good' : 'market'}" data-args="${esc(JSON.stringify(state ? { good, state } : { good }))}" title="open ${esc(name ?? good)}">↗</a>` : '';
  return `<span class="pc px-${tone}"${attrs} title="${esc(`${priceText(price)} against a base of ${priceText(base)}`)}">${ic}<b class="pc-p">${priceText(price)}</b><span class="pc-d">${dTxt}</span>${gauge}</span>${go}`;
}
