// Bars (P9 s.6 bar.js). Pure HTML strings.
//
//   supplyDemand(supply, demand) -> two-tone bar: supply (pallet) against demand (basket), with the words
//   capacityBar(capacity, built) -> capacity with the lost part (built − capacity) hatched and "−x%"
//   pctBar(v, { max = 1, kind = 'neutral', marks = [] }) -> simple bar 0..max (tone needs its own pair outside)
//   balanceBar(supply, demand, { width }) -> diverging bar from a centre line: surplus (offered − wanted) green to the
//     right, shortage red to the left, length = |gap| ÷ max(offered, wanted); signed number under it (styles: pricetip KIT_CSS)

import { icon } from './icons.js';
import { DASH, num, pct, ok, MINUS } from './fmt.js';

export function supplyDemand(supply, demand) {
  if (!ok(supply) || !ok(demand)) return `<span class="sd na">${DASH}</span>`;
  const top = Math.max(supply, demand, 1e-9);
  return `<span class="sd" role="img" aria-label="supply ${num(supply)} against demand ${num(demand)}">`
    + `<span class="sd-row">${icon('supply', { label: 'offered' })}<span class="sd-bar"><i class="s" style="width:${(supply / top * 100).toFixed(1)}%"></i></span>${num(supply)}</span>`
    + `<span class="sd-row">${icon('demand', { label: 'wanted' })}<span class="sd-bar"><i class="d" style="width:${(demand / top * 100).toFixed(1)}%"></i></span>${num(demand)}</span></span>`;
}

export function capacityBar(capacity, built) {
  if (!ok(capacity) || !ok(built) || built <= 0) return `<span class="cap na">${DASH}</span>`;
  const lost = Math.max(0, built - capacity), share = lost / built;
  return `<span class="cap" role="img" aria-label="capacity ${num(capacity)} of ${num(built)} built">`
    + `<span class="cap-bar"><i class="ok" style="width:${((1 - share) * 100).toFixed(1)}%"></i><i class="lost" style="width:${(share * 100).toFixed(1)}%"></i></span>`
    + `${icon('gear-run')}${num(capacity)}${lost > 0 && /[1-9]/.test(pct(share)) ? ` <small class="tn tn-warn">${icon('wrench')}${MINUS}${pct(share)} worn</small>` : ''}</span>`;
}

export function pctBar(v, { max = 1, marks = [] } = {}) {
  if (!ok(v)) return `<span class="pb na">${DASH}</span>`;
  const w = Math.max(0, Math.min(100, (v / max) * 100));
  return `<span class="pb"><i style="width:${w.toFixed(1)}%"></i>${marks.map((m) => `<s style="left:${Math.min(100, m / max * 100).toFixed(1)}%"></s>`).join('')}</span>`;
}

export function balanceBar(supply, demand, { width = 120 } = {}) {
  if (!ok(supply) || !ok(demand)) return `<span class="bal na">${DASH}</span>`;
  const gap = supply - demand, top = Math.max(supply, demand, 1e-9);
  const w = Math.min(50, Math.abs(gap) / top * 50);
  const even = num(Math.abs(gap)) === num(0);
  const k = even ? 'even' : gap > 0 ? 'sur' : 'sho';
  const word = even ? 'balanced' : gap > 0 ? 'surplus' : 'shortage';
  const ic = even ? 'scales' : gap > 0 ? 'pallet' : 'basket';
  return `<span class="bal" role="img" aria-label="${word}: offered ${num(supply)} against wanted ${num(demand)}" title="offered ${num(supply)} · wanted ${num(demand)}">`
    + `<span class="bal-bar" style="width:${width}px">${even ? '' : `<i class="${k}" style="width:${w.toFixed(1)}%"></i>`}<s></s></span>`
    + `<span class="bal-n ${k}">${icon(ic, { size: 12, label: word })}${even ? '±0' : `${gap > 0 ? '+' : MINUS}${num(Math.abs(gap))}`}</span></span>`;
}
