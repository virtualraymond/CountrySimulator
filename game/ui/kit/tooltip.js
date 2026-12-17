// Tooltips (P9 s.6 tooltip.js; R6): nested like V3 (rest on a tip and it locks; underlined terms inside open the next tip), at most 12 lines, built from an Explain entry (s.5.1): headline,
// at most 8 ledger lines (the rest "… in the drawer"), band bar, hint. Click / second tap -> ctx.pin(id).
//
//   tipHtml(entry) -> HTML string (pure; Node-testable)
//   entryLines(entry) -> { rows: [{ icon, label, text, sign }], total }  (exact-sum display, shared with the drawer)
//   attachTips(root, ctx)  browser only: hover / focus on [data-explain] shows the tip; click pins (drawer)

import { esc } from './html.js';
import { icon } from './icons.js';
import { notYet } from './chips.js';
import { displayLines, fmtOf, MINUS, DASH, ok } from './fmt.js';
import { uiScale } from './scale.js';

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
  for (const r of show) {
    const lab = typeof r.link === 'string' && r.link ? `<span class="tip-l" data-explain="${esc(r.link)}">${esc(r.label)}</span>` : `<span>${esc(r.label)}</span>`;
    out.push(`<div class="tip-r${r.info ? ' info' : ''}">${icon(r.icon ?? 'info')}${lab}<b>${esc(r.text)}</b></div>`);
  }
  budget -= show.length;
  if (rows.length > show.length && budget > 0) { out.push(`<div class="tip-more">… ${rows.length - show.length} more in the drawer</div>`); budget--; }
  if (entry.bandBar && ok(entry.bandBar.at)) out.push(`<div class="tip-band">${icon('scales')}${esc(fmtOf(entry.unit)(entry.bandBar.lo))} … ${esc(fmtOf(entry.unit)(entry.bandBar.hi))}: now ${esc(fmtOf(entry.unit)(entry.bandBar.at))}</div>`);
  if (entry.hint) out.push(`<div class="tip-hint">${icon('info')}${esc(entry.hint)}</div>`);
  return `<div class="tip">${out.slice(0, MAX_TIP_LINES).join('')}<div class="tip-foot">${icon('pin')}click to pin</div></div>`;
}

export const LOCK_MS = 650;      // resting this long on a tip's source locks the tip (V3 "Locked")
export const MAX_DEPTH = 4;

/** attachTips(root, ctx): delegated hover / focus / tap on [data-explain], nested tips. Returns detach(). Browser only. */
export function attachTips(root, ctx) {
  if (typeof document === 'undefined') return () => {};
  const stack = [];               // [{ box, el, id, locked, timer }]
  let touch = false, closeTimer = null, seq = 0;
  const mkBox = () => { const b = document.createElement('div'); b.className = 'tipbox'; b.setAttribute('role', 'tooltip'); document.body.append(b); return b; };
  const place = (box, el, depth) => {
    // viewport px; the box has zoom: var(--ui), so its left / top are divided by the scale
    const z = uiScale(), r = el.getBoundingClientRect(), w = box.getBoundingClientRect().width || 340 * z, h = box.getBoundingClientRect().height;
    let left = depth ? r.right + 8 : r.left, top = depth ? r.top - 6 : r.bottom + 6;
    if (left + w > window.innerWidth - 4) left = depth ? Math.max(4, r.left - w - 8) : window.innerWidth - w - 4;
    box.style.left = `${Math.max(4, left) / z}px`;
    box.style.top = `${Math.max(4, Math.min(window.innerHeight - h - 4, top)) / z}px`;
  };
  const closeFrom = (depth) => { while (stack.length > depth) { const t = stack.pop(); clearTimeout(t.timer); t.box.remove(); } };
  const levelOf = (node) => stack.findIndex((t) => t.box.contains(node));
  const show = async (el, depth) => {
    const id = el.dataset.explain;
    if (stack[depth]?.el === el) return;
    closeFrom(depth);
    const my = ++seq;
    const t = { box: mkBox(), el, id, locked: false, timer: null };
    t.box.style.zIndex = String(50 + depth);
    t.box.hidden = true;
    stack[depth] = t;
    let html;
    try { html = tipHtml(await ctx.detail('explain', id)); }
    catch { html = `<div class="tip"><div class="tip-h">${icon('info')}${esc(id)}</div><div class="tip-r">${notYet()}</div></div>`; }
    if (stack[depth] !== t || my !== seq && !stack.includes(t)) return;
    t.box.innerHTML = html; t.box.hidden = false; place(t.box, el, depth);
    if (!touch) t.timer = setTimeout(() => { t.locked = true; t.box.classList.add('locked'); }, LOCK_MS);
    ctx.bus?.emit('tip', { explainId: id, depth });
  };
  const hideAll = () => { clearTimeout(closeTimer); closeFrom(0); };
  // a screen that redraws under a tip removes its source: close that tip (and deeper) unless the pointer is inside one
  const sweep = setInterval(() => {
    if (!stack.length) return;
    // safety net: nothing under the pointer or focused (a missed pointerout, a screen that opened) -> close every tip
    if (!touch && !stack.some((t) => t.box.matches(':hover') || t.el.matches(':hover') || t.el.matches(':focus'))) { closeFrom(0); return; }
    const k = stack.findIndex((t) => !t.el.isConnected);
    if (k < 0) return;
    if (stack.some((t, i) => i >= k && t.box.matches(':hover'))) return;
    closeFrom(k);
  }, 400);
  // closing: keep every locked tip the pointer is in (and its parents); close the rest after a short grace
  const scheduleClose = (node) => {
    clearTimeout(closeTimer);
    closeTimer = setTimeout(() => {
      const lv = node ? levelOf(node) : -1;
      if (lv >= 0) { closeFrom(lv + 1 + (stack[lv + 1]?.el && stack[lv].box.contains(stack[lv + 1].el) && stack[lv + 1].el.matches(':hover') ? 1 : 0)); return; }
      const src = stack.findIndex((t) => t.el.matches(':hover'));
      closeFrom(src >= 0 ? src + 1 : 0);
    }, 220);
  };
  const over = (e) => {
    if (touch) return;
    clearTimeout(closeTimer);
    const lv = levelOf(e.target);
    const el = e.target.closest?.('[data-explain]');
    if (lv >= 0) {                                    // inside a tip: only a locked tip opens nested ones
      if (el && stack[lv].box.contains(el) && stack[lv].locked && stack.length <= MAX_DEPTH) show(el, lv + 1);
      return;
    }
    if (el && root.contains(el)) show(el, 0);
  };
  const out = (e) => { if (!touch) scheduleClose(e.relatedTarget); };
  const docOver = (e) => { if (stack.length && levelOf(e.target) >= 0) over(e); };
  const docOut = (e) => { if (stack.length && levelOf(e.target) >= 0) scheduleClose(e.relatedTarget); };
  const click = (e) => {
    const el = e.target.closest?.('[data-explain]');
    if (!el) return;
    const inTip = levelOf(el) >= 0;
    if (!inTip && !root.contains(el)) return;
    if (touch && !stack.some((t) => t.el === el)) { show(el, inTip ? levelOf(el) + 1 : 0); return; }   // touch: tap shows, second tap pins (R6)
    hideAll(); ctx.pin(el.dataset.explain);
  };
  const ts = () => { touch = true; };
  const key = (e) => { if (e.key === 'Escape' && stack.length) hideAll(); };
  root.addEventListener('pointerover', over); root.addEventListener('pointerout', out);
  root.addEventListener('focusin', over); root.addEventListener('focusout', out);
  root.addEventListener('click', click); root.addEventListener('touchstart', ts, { passive: true });
  document.addEventListener('pointerover', docOver); document.addEventListener('pointerout', docOut); document.addEventListener('click', click, true);
  document.addEventListener('keydown', key);
  const offOpen = ctx.bus?.on?.('open', hideAll);   // a screen opening closes every tip (a locked tip used to stay over the new screen)
  return () => {
    clearInterval(sweep); hideAll(); offOpen?.();
    root.removeEventListener('pointerover', over); root.removeEventListener('pointerout', out);
    root.removeEventListener('focusin', over); root.removeEventListener('focusout', out);
    root.removeEventListener('click', click); root.removeEventListener('touchstart', ts);
    document.removeEventListener('pointerover', docOver); document.removeEventListener('pointerout', docOut); document.removeEventListener('click', click, true);
    document.removeEventListener('keydown', key);
  };
}
