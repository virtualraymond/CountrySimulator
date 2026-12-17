// History chart (UI rework s.2, docs/ledger/UI-REWORK.md "History chart"; picture: reference/ui/mockups/building-page.png, market-goods.png).
// A 52-week line with a base line, min/max, and a hover crosshair that reads the date and the value; up to three series.
// Replaces V3's "No historical data": building profit, output and staff; good price, supply and demand; (later) state GDP.
// Data comes from the worker's history rings (worker/history.js): ctx.detail('series', null, { field, index, weeks: 52 }) ->
// { fromWeek, values: [[...]] } (fields: price / supply / demand index state x nGoods + good; bProfit / bMade / bEmp index = building).
//
//   histChart(series, { fromWeek, startYear = 1836, base, width = 380, height = 110, title, fmt = money, id }) -> HTML string
//       series: [{ label, values: (number|null)[], color?, fmt? }]  (up to 3). One series, or series with `shared: true`
//       in the options, draw on one scale; otherwise each series is scaled to its own min/max (supply, demand, price differ in unit).
//       base: a number (drawn as a dashed line, one series or shared scale only).
//   bindHistCharts(root) -> hover crosshair for every .hc in root (one pointermove handler); returns an unbind function
//   seriesOf(ctx, field, indices, weeks = 52) -> Promise<{ fromWeek, values }>  (ctx.detail wrapper)
//   weekLabel(week, startYear) -> 'Wk 3 Mar 1837' (the 4-4-5 calendar of core/state.js)

import { esc } from './html.js';
import { money, ok, DASH } from './fmt.js';

export const HC_COLORS = Object.freeze(['#e3c36a', '#d98fb0', '#78b4e6']);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_WEEKS = [4, 4, 5, 4, 4, 5, 4, 4, 5, 4, 4, 5];

export function weekLabel(week, startYear = 1836) {
  const year = startYear + Math.floor(week / 52), wy = ((week % 52) + 52) % 52;
  let m = 0, acc = 0;
  while (m < 11 && acc + MONTH_WEEKS[m] <= wy) { acc += MONTH_WEEKS[m]; m++; }
  return `Wk ${wy - acc + 1} ${MONTHS[m]} ${year}`;
}

export const seriesOf = (ctx, field, indices, weeks = 52) => ctx.detail('series', null, { field, indices: Array.isArray(indices) ? indices : [indices], weeks });

export function histChart(series, { fromWeek = 0, startYear = 1836, base = null, width = 380, height = 110, title = '', fmt = money, shared = false, id = '' } = {}) {
  const S = (series ?? []).slice(0, 3).map((s, n) => ({ ...s, color: s.color ?? HC_COLORS[n], values: (s.values ?? []).map((v) => (ok(v) ? v : null)) }));
  const n = Math.max(0, ...S.map((s) => s.values.length));
  const have = S.map((s) => s.values.filter((v) => v != null));
  if (!S.length || !have.some((h) => h.length >= 2)) {
    return `<div class="hc hc-empty">${title ? `<div class="hc-h"><b>${esc(title)}</b></div>` : ''}<span class="hc-na">Too few weeks yet: the chart fills in as the game runs.</span></div>`;
  }
  const one = S.length === 1 || shared;
  const all = have.flat();
  const lo0 = Math.min(...all, ...(one && ok(base) ? [base] : [])), hi0 = Math.max(...all, ...(one && ok(base) ? [base] : []));
  const padL = 4, padR = 4, padT = 6, padB = 6, W = width, H = height;
  const x = (i) => padL + (n > 1 ? (i / (n - 1)) * (W - padL - padR) : 0);
  const scale = (vals) => {
    const hv = vals.filter((v) => v != null);
    let lo = one ? lo0 : Math.min(...hv), hi = one ? hi0 : Math.max(...hv);
    if (hi === lo) { hi += Math.abs(hi) * 0.05 || 1; lo -= Math.abs(lo) * 0.05 || 1; }
    return (v) => H - padB - ((v - lo) / (hi - lo)) * (H - padT - padB);
  };
  const paths = S.map((s) => {
    const y = scale(s.values); let d = '', pen = false;
    s.values.forEach((v, i) => { if (v == null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`; pen = true; });
    return `<path d="${d}" fill="none" stroke="${esc(s.color)}" stroke-width="1.8" stroke-linejoin="round"/>`;
  }).join('');
  const baseLine = one && ok(base) ? (() => { const y = scale(all)(base); return `<line x1="${padL}" x2="${W - padR}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}" class="hc-base"/><text x="${W - padR - 2}" y="${(y - 3).toFixed(1)}" class="hc-bt" text-anchor="end">base</text>`; })() : '';
  const legend = S.map((s, k) => `<span class="hc-k"><i style="background:${esc(s.color)}"></i>${esc(s.label ?? '')}${one ? '' : ` <small>${esc((s.fmt ?? fmt)(Math.min(...have[k])))}–${esc((s.fmt ?? fmt)(Math.max(...have[k])))}</small>`}</span>`).join('');
  const stat = one ? ` <small>${n} weeks · min ${esc(fmt(Math.min(...all)))} · max ${esc(fmt(Math.max(...all)))}</small>` : ` <small>${n} weeks</small>`;
  const labels = Array.from({ length: n }, (_, i) => weekLabel(fromWeek + i, startYear));
  const data = esc(JSON.stringify({ w: W, pl: padL, pr: padR, n, l: labels, s: S.map((s) => ({ k: s.label ?? '', v: s.values.map((v) => (v == null ? null : +v.toPrecision(5))), t: s.values.map((v) => (v == null ? DASH : (s.fmt ?? fmt)(v))), c: s.color })) }));
  return `<div class="hc" ${id ? `id="${esc(id)}" ` : ''}data-hc="${data}">`
    + `<div class="hc-h">${title ? `<b>${esc(title)}</b>` : ''}${stat}<span class="hc-lg">${legend}</span></div>`
    + `<svg class="hc-svg" width="100%" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(title || 'history')}" style="height:${H}px">${baseLine}${paths}<line class="hc-x" x1="0" x2="0" y1="0" y2="${H}" visibility="hidden"/></svg>`
    + `<div class="hc-read" aria-live="off"></div></div>`;
}

/** Hover: a vertical crosshair and a readout with the date and every series' value. */
export function bindHistCharts(root) {
  const move = (e) => {
    const box = e.target.closest?.('.hc[data-hc]');
    if (!box || !root.contains(box)) return;
    let d = box._d; if (!d) { try { d = box._d = JSON.parse(box.dataset.hc); } catch { return; } }
    const svg = box.querySelector('.hc-svg'), r = svg.getBoundingClientRect();
    if (!(r.width > 0) || d.n < 1) return;
    const u = ((e.clientX - r.left) / r.width) * d.w;
    const i = Math.max(0, Math.min(d.n - 1, Math.round(((u - d.pl) / (d.w - d.pl - d.pr)) * (d.n - 1))));
    const xx = d.pl + (d.n > 1 ? (i / (d.n - 1)) * (d.w - d.pl - d.pr) : 0);
    const ln = svg.querySelector('.hc-x'); ln.setAttribute('x1', xx); ln.setAttribute('x2', xx); ln.setAttribute('visibility', 'visible');
    box.querySelector('.hc-read').innerHTML = `<b>${esc(d.l[i])}</b> ` + d.s.map((s) => `<span class="hc-rv"><i style="background:${esc(s.c)}"></i>${esc(s.k)} ${esc(s.t[i])}</span>`).join('');
  };
  const leave = (e) => {
    const box = e.target.closest?.('.hc[data-hc]'); if (!box) return;
    box.querySelector('.hc-x')?.setAttribute('visibility', 'hidden'); const rd = box.querySelector('.hc-read'); if (rd) rd.innerHTML = '';
  };
  root.addEventListener('pointermove', move); root.addEventListener('pointerleave', leave, true);
  return () => { root.removeEventListener('pointermove', move); root.removeEventListener('pointerleave', leave, true); };
}
