// Composition treemap (UI rework s.2, docs/ledger/UI-REWORK.md "Composition treemap"; picture: reference/ui/mockups/trade-overview.png,
// market-goods.png). A square treemap with a legend of the top 5 (label, %, £) and "+n more". Used for GDP by good, exports, imports,
// surplus, deficit, trade partners, population by profession. Pure: the layout is the squarified algorithm; HTML strings out; styles .tm.
//
//   treemapLayout(items, w, h) -> [{ ...item, x, y, w, h }]  (items with value > 0, biggest first; rectangles tile w x h exactly)
//   treemap(items, { w = 240, h = 170, top = 5, fmt = money, title = '' })
//       items: [{ label, value, icon?, color?, href? }]  (icon is an icon id; href an { open, args } link target for the legend)
//       The legend shows the top `top` items as: swatch, label, share of the total, value; then "+n more" with the rest summed.
//       The rectangles for the items past `top` are drawn in grey, merged as one block, so the picture matches the legend.

import { esc } from './html.js';
import { icon } from './icons.js';
import { money, pct, ok, DASH } from './fmt.js';

export const TM_COLORS = Object.freeze(['#6fa8d6', '#e0b25a', '#8fc477', '#c97f6a', '#a68fd0', '#5fb7a8']);
const REST_COLOR = '#7b8087';

/** worst(row, side) aspect ratio of a row of areas laid along a side of length `side` (Bruls et al.). */
function worst(row, side) {
  const s = row.reduce((a, b) => a + b, 0), mx = Math.max(...row), mn = Math.min(...row);
  return Math.max((side * side * mx) / (s * s), (s * s) / (side * side * mn));
}

export function treemapLayout(items, w, h) {
  const list = (items ?? []).filter((i) => ok(i.value) && i.value > 0).sort((a, b) => b.value - a.value);
  const total = list.reduce((a, i) => a + i.value, 0);
  if (!list.length || !(w > 0) || !(h > 0)) return [];
  const area = w * h, out = [];
  const sized = list.map((i) => ({ i, a: (i.value / total) * area }));
  let x = 0, y = 0, rw = w, rh = h, k = 0;
  while (k < sized.length) {
    const side = Math.min(rw, rh), row = [];
    let j = k;
    while (j < sized.length) {
      const next = [...row.map((r) => r.a), sized[j].a];
      if (row.length && worst(next, side) > worst(row.map((r) => r.a), side)) break;
      row.push(sized[j]); j++;
    }
    const sum = row.reduce((a, r) => a + r.a, 0);
    const last = j >= sized.length;
    if (rw >= rh) {   // lay the row as a column on the left
      const cw = last ? rw : sum / rh;
      let cy = y;
      row.forEach((r, n) => { const ch = n === row.length - 1 ? y + rh - cy : r.a / cw; out.push({ ...r.i, x, y: cy, w: cw, h: ch }); cy += ch; });
      x += cw; rw -= cw;
    } else {          // as a row along the top
      const ch = last ? rh : sum / rw;
      let cx = x;
      row.forEach((r, n) => { const cw = n === row.length - 1 ? x + rw - cx : r.a / ch; out.push({ ...r.i, x: cx, y, w: cw, h: ch }); cx += cw; });
      y += ch; rh -= ch;
    }
    k = j;
  }
  return out;
}

export function treemap(items, { w = 240, h = 170, top = 5, fmt = money, title = '' } = {}) {
  const list = (items ?? []).filter((i) => ok(i.value) && i.value > 0).sort((a, b) => b.value - a.value);
  const total = list.reduce((a, i) => a + i.value, 0);
  if (!list.length) return `<div class="tm tm-empty">${esc(title ? `${title}: ` : '')}nothing to show</div>`;
  const head = list.slice(0, top).map((i, n) => ({ ...i, color: i.color ?? TM_COLORS[n % TM_COLORS.length] }));
  const rest = list.slice(top);
  const restSum = rest.reduce((a, i) => a + i.value, 0);
  const drawn = restSum > 0 ? [...head, { label: `+${rest.length} more`, value: restSum, color: REST_COLOR, rest: true }] : head;
  const rects = treemapLayout(drawn, w, h).map((r) => {
    const big = r.w > 54 && r.h > 30;
    return `<g><rect x="${r.x.toFixed(1)}" y="${r.y.toFixed(1)}" width="${Math.max(0, r.w - 1.5).toFixed(1)}" height="${Math.max(0, r.h - 1.5).toFixed(1)}" fill="${esc(r.color)}"><title>${esc(r.label)}: ${esc(fmt(r.value))} (${esc(pct(r.value / total))})</title></rect>`
      + (big ? `<text x="${(r.x + 5).toFixed(1)}" y="${(r.y + 15).toFixed(1)}" class="tm-t">${esc(r.label)}</text><text x="${(r.x + 5).toFixed(1)}" y="${(r.y + 28).toFixed(1)}" class="tm-v">${esc(pct(r.value / total))}</text>` : '') + '</g>';
  }).join('');
  const li = (i) => `<li><i class="tm-sw" style="background:${esc(i.color)}"></i>${i.icon ? icon(i.icon, { size: 14, label: i.label }) : ''}`
    + `${i.href ? `<a class="lk" role="link" tabindex="0" data-open="${esc(i.href.open)}" data-args="${esc(JSON.stringify(i.href.args ?? {}))}">${esc(i.label)}</a>` : `<span class="tm-l">${esc(i.label)}</span>`}`
    + `<b class="tm-p">${esc(pct(i.value / total))}</b><span class="tm-n">${esc(fmt(i.value))}</span></li>`;
  const legend = head.map(li).join('') + (rest.length ? `<li class="tm-more"><i class="tm-sw" style="background:${REST_COLOR}"></i><span class="tm-l">+${rest.length} more</span><b class="tm-p">${esc(pct(restSum / total))}</b><span class="tm-n">${esc(fmt(restSum))}</span></li>` : '');
  return `<div class="tm" role="group" aria-label="${esc(title || 'composition')}">${title ? `<div class="tm-h">${esc(title)} <small>${esc(fmt(total))}</small></div>` : ''}`
    + `<svg class="tm-svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(title || 'treemap')}">${rects}</svg><ul class="tm-lg">${legend}</ul></div>`;
}
