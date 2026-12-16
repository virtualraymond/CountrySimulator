// Price cells, ceiling / floor flags and "being built" chips (P9 U5; specs/P9-screens.md s.8 T5, s.13 item 11).
// Pure HTML strings (Node-testable). Every price cell carries its Explain id, so hovering it shows the price tooltip
// (kit tooltip.js renders the worker's `price:s:g` entry: headline, <= 8 ledger lines, band bar, being built, hint)
// and clicking pins it in the drawer. Shared by the Market, State and Trade screens.
//
//   priceId(sid, gid) / spriceId(sid, kid)          explain ids
//   priceCell(price, last, { explain })              price + neutral ▲/▼ week change (prices: neutral tone, UI 0.1)
//   flagChip(b, { service })                         band[s,g] +1 -> lid "short" (ceiling); -1 -> pallet "glut" (floor)
//   comingChip(x, { explain, mark })                 nComing: −1 new good; > mark (3%) -> red ▼ crane "+x% coming"
//   goodName(tables, gid) / stateName(tables, sid)   static labels (R1)

import { esc } from './html.js';
import { icon } from './icons.js';
import { value, delta, chip } from './chips.js';
import { pct, ok, ARROW } from './fmt.js';

/** INVEST.DEMAND_GROWTH (core/finance/investment.js): demand growth expected over a build (s.8 T5, s.13 item 15). */
export const DEMAND_GROWTH = 0.03;

export const priceId = (sid, gid) => `price:${sid}:${gid}`;
export const spriceId = (sid, kid) => `sprice:${sid}:${kid}`;

/** priceCell(price, last, { explain }) -> price with the coin icon and its Explain id, then the week's change. */
export function priceCell(price, last = null, { explain = null } = {}) {
  const v = value(price, 'money', { explain });
  return ok(last) && ok(price) ? `${v} ${delta(price, last)}` : v;
}

/** flagChip(b) -> ceiling / floor flag of a market (band array: +1 ceiling, −1 floor, 0 none -> ''). */
export function flagChip(b, { service = false } = {}) {
  if (b > 0) return chip('neg', service ? 'at ceiling' : 'short', { icon: 'lid', title: 'at the price ceiling: rationed' });
  if (b < 0) return chip('info', service ? 'below cost' : 'glut', { icon: 'pallet', title: service ? 'running below cost (price floor)' : 'at the price floor' });
  return '';
}

/**
 * comingChip(x) -> "being built" chip for nComing (Σ pipeline ÷ Σ made, worker s.3.2):
 *   absent -> '' ; −1 -> "new: none made yet"; 0 -> ''; above `mark` -> red ▼ crane "+x% coming" (prices likely to fall);
 *   else neutral crane "+x% coming".
 */
export function comingChip(x, { explain = null, mark = DEMAND_GROWTH } = {}) {
  if (!ok(x) || x === 0) return '';
  if (x === -1) return chip('info', 'new: none made yet', { icon: 'crane', explain, title: 'being built; none made now' });
  if (x > mark) return `<span class="chip tn tn-neg coming"${explain ? ` data-explain="${esc(explain)}" tabindex="0"` : ''}>${icon('crane')}<b class="ar">${ARROW.down}</b>+${esc(pct(x))} coming</span>`;
  return `<span class="chip tn tn-neutral coming"${explain ? ` data-explain="${esc(explain)}" tabindex="0"` : ''}>${icon('crane')}+${esc(pct(x))} coming</span>`;
}

const rowOf = (tables, name, id) => tables?.[name]?.rows?.find((r) => r.id === id) ?? null;
export const goodName = (tables, gid) => rowOf(tables, 'goods', gid)?.name ?? rowOf(tables, 'services', gid)?.name ?? String(gid ?? '');
export const stateName = (tables, sid) => rowOf(tables, 'states', sid)?.name ?? String(sid ?? '');
export const nationName = (tables, nid) => rowOf(tables, 'nations', nid)?.name ?? String(nid ?? '');
