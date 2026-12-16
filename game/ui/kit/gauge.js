// Credit dial (P9 s.6 gauge.js; T1 acceptance): confidence 0–100 on a half circle, the phase word + icon under it,
// the floor notch at 20 greyed while `panic`, a strain triangle when `strain > 0`. Also a plain ratio gauge with
// marks (debt ÷ output, M1). Pure HTML / SVG strings.
//
//   dial({ conf, phase, panic, strain, size }) -> HTML
//   ratioGauge({ x, marks: [0.5, 0.8], max = 1.2, words }) -> HTML

import { esc } from './html.js';
import { icon } from './icons.js';
import { PHASE_TONE, PHASE_ICON, tone } from './tone.js';
import { DASH, num, ok } from './fmt.js';

const CONF_FLOOR = 20;
const pt = (cx, cy, r, f) => { const a = Math.PI * (1 - f); return [cx + r * Math.cos(a), cy - r * Math.sin(a)]; };

export function dial({ conf, phase, panic = 0, strain = 0, size = 64 } = {}) {
  const w = size, hgt = Math.round(size * 0.62), cx = w / 2, cy = hgt - 4, r = w / 2 - 5;
  const have = ok(conf);
  const f = have ? Math.max(0, Math.min(1, conf / 100)) : 0;
  const [x0, y0] = pt(cx, cy, r, 0), [x1, y1] = pt(cx, cy, r, 1), [xf, yf] = pt(cx, cy, r, f);
  const [nx0, ny0] = pt(cx, cy, r - 4, CONF_FLOOR / 100), [nx1, ny1] = pt(cx, cy, r + 3, CONF_FLOOR / 100);
  const ph = phase ?? null;
  const tk = PHASE_TONE[ph] ?? 'neutral';
  const t = tone(tk, { icon: PHASE_ICON[ph] ?? 'gauge' });
  const svg = `<svg class="dial" role="img" aria-label="credit confidence ${have ? Math.round(conf) : 'unknown'}" width="${w}" height="${hgt}" viewBox="0 0 ${w} ${hgt}">`
    + `<path d="M${x0} ${y0}A${r} ${r} 0 0 1 ${x1} ${y1}" fill="none" stroke="var(--line)" stroke-width="5"/>`
    + (have ? `<path d="M${x0} ${y0}A${r} ${r} 0 0 1 ${xf.toFixed(1)} ${yf.toFixed(1)}" fill="none" stroke="var(--ph-${esc(ph ?? 'none')}, var(--neutral))" stroke-width="5"/>` : '')
    + `<line class="notch${panic ? ' off' : ''}" x1="${nx0.toFixed(1)}" y1="${ny0.toFixed(1)}" x2="${nx1.toFixed(1)}" y2="${ny1.toFixed(1)}" stroke="${panic ? 'var(--dim)' : 'var(--ink)'}" stroke-width="2"/>`
    + (have ? `<line x1="${cx}" y1="${cy}" x2="${xf.toFixed(1)}" y2="${yf.toFixed(1)}" stroke="var(--ink)" stroke-width="1.5"/>` : '')
    + (strain > 0 ? `<path class="strain" d="M${w - 12} ${hgt - 2}l5 -9l5 9z" fill="var(--warn)"><title>strain: ${strain} weeks left</title></path>` : '')
    + `</svg>`;
  return `<span class="dialw ${t.cls}" data-phase="${esc(ph ?? '')}" data-panic="${panic ? 1 : 0}" data-strain="${strain > 0 ? 1 : 0}">${svg}`
    + `<span class="dialw-t">${icon(PHASE_ICON[ph] ?? 'gauge')}${esc(ph ?? DASH)} <b>${have ? num(conf, 0) : DASH}</b>${strain > 0 ? ` ${icon('warning', { label: 'strain' })}` : ''}</span></span>`;
}

/** ratioGauge: x on a bar with marks; tone from the mark words (M1: < 0.5 neutral, < 0.8 warn, else neg). */
export function ratioGauge({ x, marks = [0.5, 0.8], max = 1.2, words = ['', 'bonds get dearer', 'tax crisis risk'] } = {}) {
  if (!ok(x)) return `<span class="rg na">${DASH}</span>`;
  const k = marks.filter((m) => x >= m).length;
  const kind = k === 0 ? 'neutral' : k === 1 ? 'warn' : 'neg';
  const t = tone(kind, { icon: k ? 'warning' : null, word: words[k] || null });
  const pos = (v) => `${Math.min(100, (v / max) * 100).toFixed(1)}%`;
  return `<span class="rg ${t.cls}"><span class="rg-bar"><i style="width:${pos(x)}"></i>${marks.map((m) => `<s style="left:${pos(m)}" title="${m}"></s>`).join('')}</span>`
    + `${k ? icon('warning') : ''}<b>${num(x, 2)}</b>${words[k] ? ` <small>${esc(words[k])}</small>` : ''}</span>`;
}
