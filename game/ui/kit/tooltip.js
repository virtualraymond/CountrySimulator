// Tooltips (P9 s.6 tooltip.js; R6): one level, at most 12 lines, built from an Explain entry (s.5.1): headline,
// at most 8 ledger lines (the rest "… in the drawer"), band bar, hint. Click / second tap -> ctx.pin(id).
//
//   tipHtml(entry) -> HTML string (pure; Node-testable)
//   entryLines(entry) -> { rows: [{ icon, label, text, sign }], total }  (exact-sum display, shared with the drawer)
//   attachTips(root, ctx)  browser only: hover / focus on [data-explain] shows the tip; click pins (drawer)

import { esc } from './html.js';
import { icon } from './icons.js';
import { notYet } from './chips.js';
import { displayLines, fmtOf, MINUS, DASH, ok } from './fmt.js';

export const MAX_TIP_LINES = 12;
export const MAX_LEDGER_LINES = 8;

/** entryLines(entry) -> rows for display; ledger entries (sum: true) get the exact-sum treatment. */
export function entryLines(entry) {
  const unit = entry.unit ?? 'qty';
  const lines = entry.lines ?? [];
  if (entry.sum) {
    const extra = entry.extraInfo ?? 0;       // trailing information lines (not in the sum)
    const sumLines = extra ? lines.slice(0, lines.length - extra) : lines;
    const d = displayLines(sumLines, entry.value, unit);
    const rows = d.parts.map((p) => ({ key: p.key, icon: p.icon, label: p.label, text: `${p.sign < 0 ? MINUS : p.sign > 0 ? '+' : '±'}${p.text}`, sign: p.sign, link: p.link }));
    if (d.rounding) rows.push({ key: 'rounding', icon: 'info', label: 'rounding', text: `${d.rounding.sign < 0 ? MINUS : '+'}${d.rounding.text}`, sign: d.rounding.sign });
    for (const l of lines.slice(lines.length - extra)) rows.push({ key: l.key, icon: l.icon, label: l.label, text: l.word ? '' : fmtOf(l.unit ?? unit)(l.value), sign: 0, info: true });
    return { rows, total: d.totalText };
  }
  return { rows: lines.map((l) => ({ key: l.key, icon: l.icon, label: l.label, sign: 0, link: l.link,
    text: l.word || l.value == null ? '' : fmtOf(l.unit ?? unit)(l.value) })), total: entry.value == null ? DASH : fmtOf(unit)(entry.value) };
}

export function tipHtml(entry) {
  if (!entry) return '';
  if (entry.pending) return `<div class="tip"><div class="tip-h">${icon(entry.icon ?? 'lock')}${esc(entry.title)}</div><div class="tip-r">${notYet()}</div></div>`;
  const { rows, total } = entryLines(entry);
  const out = [`<div class="tip-h">${icon(entry.icon ?? 'info')}${esc(entry.title)} <b>${esc(total)}</b></div>`];
  let budget = MAX_TIP_LINES - 1 - (entry.bandBar ? 1 : 0) - (entry.hint ? 1 : 0);
  const show = rows.slice(0, Math.min(MAX_LEDGER_LINES, budget));
  for (const r of show) out.push(`<div class="tip-r${r.info ? ' info' : ''}">${icon(r.icon ?? 'info')}<span>${esc(r.label)}</span><b>${esc(r.text)}</b></div>`);
  budget -= show.length;
  if (rows.length > show.length && budget > 0) { out.push(`<div class="tip-more">… ${rows.length - show.length} more in the drawer</div>`); budget--; }
  if (entry.bandBar && ok(entry.bandBar.at)) out.push(`<div class="tip-band">${icon('scales')}${esc(fmtOf(entry.unit)(entry.bandBar.lo))} … ${esc(fmtOf(entry.unit)(entry.bandBar.hi))}: now ${esc(fmtOf(entry.unit)(entry.bandBar.at))}</div>`);
  if (entry.hint) out.push(`<div class="tip-hint">${icon('info')}${esc(entry.hint)}</div>`);
  return `<div class="tip">${out.slice(0, MAX_TIP_LINES).join('')}<div class="tip-foot">${icon('pin')}click to pin</div></div>`;
}

/** attachTips(root, ctx): delegated hover / focus / tap on [data-explain]. Returns detach(). Browser only. */
export function attachTips(root, ctx) {
  if (typeof document === 'undefined') return () => {};
  let box = document.getElementById('tipbox');
  if (!box) { box = document.createElement('div'); box.id = 'tipbox'; box.setAttribute('role', 'tooltip'); box.hidden = true; document.body.append(box); }
  let current = null, shownFor = null, touch = false;
  const place = (el) => {
    const r = el.getBoundingClientRect();
    box.style.left = `${Math.min(window.innerWidth - 340, Math.max(4, r.left))}px`;
    box.style.top = `${Math.min(window.innerHeight - 40, r.bottom + 6)}px`;
  };
  const show = async (el) => {
    const id = el.dataset.explain;
    current = id;
    try {
      const entry = await ctx.detail('explain', id);
      if (current !== id) return;
      box.innerHTML = tipHtml(entry); box.hidden = false; place(el); shownFor = el;
      ctx.bus?.emit('tip', { explainId: id });
    } catch (e) {
      if (current !== id) return;
      box.innerHTML = `<div class="tip"><div class="tip-h">${icon('info')}${esc(id)}</div><div class="tip-r">${notYet()}</div></div>`; box.hidden = false; place(el);
    }
  };
  const hide = () => { current = null; shownFor = null; box.hidden = true; };
  const over = (e) => { const el = e.target.closest?.('[data-explain]'); if (el && root.contains(el) && !touch) show(el); };
  const out = (e) => { if (e.target.closest?.('[data-explain]')) hide(); };
  const click = (e) => {
    const el = e.target.closest?.('[data-explain]');
    if (!el || !root.contains(el)) return;
    if (touch && shownFor !== el) { show(el); return; }   // touch: tap shows, second tap pins (R6)
    hide(); ctx.pin(el.dataset.explain);
  };
  const ts = () => { touch = true; };
  root.addEventListener('pointerover', over); root.addEventListener('pointerout', out);
  root.addEventListener('focusin', over); root.addEventListener('focusout', out);
  root.addEventListener('click', click); root.addEventListener('touchstart', ts, { passive: true });
  return () => {
    root.removeEventListener('pointerover', over); root.removeEventListener('pointerout', out);
    root.removeEventListener('focusin', over); root.removeEventListener('focusout', out);
    root.removeEventListener('click', click); root.removeEventListener('touchstart', ts);
  };
}
