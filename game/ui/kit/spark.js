// Sparkline (P9 s.6): an inline SVG of up to 52 weekly values; stroke = --px-* of the latest band (or a given colour).
// Null values are gaps. Says "since <week>" when the history is shorter than asked (rings restart after a load).
//
//   spark(values, { width = 80, height = 20, band = 'normal', label, fromWeek, fill }) -> HTML string
//     fill: true -> a soft area under the line (same colour)

import { esc } from './html.js';

export function spark(values, { width = 80, height = 20, band = 'normal', label = 'trend', stroke = null, fill = false } = {}) {
  const v = (values ?? []).map((x) => (typeof x === 'number' && Number.isFinite(x) ? x : null));
  const have = v.filter((x) => x != null);
  if (have.length < 2) return `<span class="spark-empty" aria-label="${esc(label)}">·· too few weeks</span>`;
  let lo = Math.min(...have), hi = Math.max(...have);
  if (hi === lo) { hi += 1; lo -= 1; }
  const dx = width / Math.max(1, v.length - 1);
  let d = '', pen = false, area = '', x0 = null, xl = 0;
  v.forEach((x, i) => {
    if (x == null) { if (pen && fill) area += `L${xl.toFixed(1)} ${height}L${x0.toFixed(1)} ${height}Z`; pen = false; return; }
    const y = height - 1 - ((x - lo) / (hi - lo)) * (height - 2);
    const px = i * dx;
    d += `${pen ? 'L' : 'M'}${px.toFixed(1)} ${y.toFixed(1)}`;
    if (fill) { if (!pen) { x0 = px; area += `M${px.toFixed(1)} ${height}L${px.toFixed(1)} ${y.toFixed(1)}`; } else area += `L${px.toFixed(1)} ${y.toFixed(1)}`; }
    xl = px; pen = true;
  });
  if (pen && fill) area += `L${xl.toFixed(1)} ${height}L${x0.toFixed(1)} ${height}Z`;
  const col = stroke ?? `var(--px-${band === 'normal' ? 'norm' : band})`;
  return `<svg class="spark" role="img" aria-label="${esc(label)}" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${fill && area ? `<path d="${area}" fill="${col}" fill-opacity=".18"/>` : ''}<path d="${d}" fill="none" stroke="${col}" stroke-width="1.5"/></svg>`;
}
