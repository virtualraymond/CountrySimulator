// Chips and inline numbers (P9 s.6; VL d). Pure HTML strings. Every toned chip carries its pair (R5).
//
//   chip(kind, text, { icon, sign, word, explain, title }) -> toned chip (tone() enforces the pair)
//   notYet(what?)            '—' + neutral lock chip "not yet" (R8)
//   lockChip(text, tech?)    neutral lock chip for owed commands / tech gates (R4)
//   value(v, unit, { icon, explain, tone, arrow }) -> number with its unit icon (G6); absent -> notYet()
//   delta(now, before, { upIsGood, unit })          -> '▲ +4%' (neutral for prices)
//   bandChip(r)              price band word + ▲/▼ with --px-* colour
//   goodChip(id, name, { cat, amount })

import { esc, attrs } from './html.js';
import { icon } from './icons.js';
import { tone } from './tone.js';
import { DASH, fmtOf, move, band, ok } from './fmt.js';

const UNIT_ICON = { money: 'coin', pct: null, qty: null, ratio: null, weeks: 'timer', word: null };

export function chip(kind, text, { icon: ic = null, sign = null, word = null, explain = null, title = null } = {}) {
  const t = tone(kind, { icon: ic, sign, word: word ?? (ic || sign ? null : text) });
  return `<span${attrs({ class: `chip ${t.cls}`, 'data-explain': explain, title })}>${ic ? icon(ic) : ''}${sign ? `<b class="sg">${esc(sign)}</b>` : ''}${esc(text)}</span>`;
}

export const lockChip = (text = 'not yet', tech = null) =>
  `<span class="chip tn tn-neutral lock"${tech ? ` data-tech="${esc(tech)}"` : ''}>${icon('lock', { label: 'locked' })}${esc(text)}${tech ? ` <small>${esc(tech)}</small>` : ''}</span>`;

export const notYet = (what = null) => `<span class="na">${DASH}</span>${lockChip(what ? `not yet: ${what}` : 'not yet')}`;

/** value(v, unit, opts) -> '<span class="num">[icon] text</span>'; a missing value shows notYet() (R8). */
export function value(v, unit = 'qty', { icon: ic, explain = null, tone: tk = null, arrow = null, word = null } = {}) {
  if (v === undefined || v === null || (typeof v === 'number' && !Number.isFinite(v))) return notYet();
  const text = fmtOf(unit)(v);
  const unitIcon = ic === undefined ? UNIT_ICON[unit] : ic;
  const t = tk ? tone(tk, { sign: arrow, word, icon: arrow || word ? null : unitIcon }) : null;
  const cls = `num${t ? ` ${t.cls}` : ''}${explain ? ' ex' : ''}`;
  return `<span${attrs({ class: cls, 'data-explain': explain, tabindex: explain ? 0 : null })}>${unitIcon ? icon(unitIcon) : ''}${arrow ? `<b class="ar">${esc(arrow)}</b>` : ''}${esc(text)}${word ? ` <small>${esc(word)}</small>` : ''}</span>`;
}

/** delta(now, before, { upIsGood }) -> arrow + signed % (prices: neutral colour with the arrow). */
export function delta(now, before, { upIsGood = null } = {}) {
  const m = move(now, before, upIsGood);
  if (m.ratio == null) return `<span class="dl tn tn-neutral">${DASH}</span>`;
  const t = tone(m.tone, { sign: m.arrow || '±' });
  // night 3: no change printed "±±0" (the arrow and the text both carry the sign)
  return `<span class="dl ${t.cls}">${m.text.startsWith(m.arrow) ? '' : `<b class="ar">${esc(m.arrow)}</b>`}${esc(m.text)}</span>`;
}

/** bandChip(r) -> '<span class="chip px px-dear">▲ dear</span>' (band word + arrow; colour from --px-*). */
export function bandChip(r) {
  const b = band(r);
  if (b.k === 'none') return `<span class="chip px px-none">${DASH} no market</span>`;
  return `<span class="chip px ${b.cls}">${b.arrow ? `<b class="ar">${b.arrow}</b>` : '·'} ${esc(b.word)}</span>`;
}

/** goodChip(id, name, { cat, amount, unit }) -> chip with the good icon and its category ring colour. */
export function goodChip(id, name, { cat = null, amount = null, unit = 'qty' } = {}) {
  return `<span class="gchip"${cat ? ` style="--gc:var(--gc-${esc(cat)})"` : ''}>${icon(`g-${id}`, { label: name ?? id })}${esc(name ?? id)}${amount != null ? ` <b>${esc(ok(amount) ? fmtOf(unit)(amount) : DASH)}</b>` : ''}</span>`;
}
