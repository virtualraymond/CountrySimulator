// Tooltips (P9 s.6 tooltip.js; R6): nested like V3 (rest on a tip and it locks; underlined terms inside open the next tip), at most 12 lines, built from an Explain entry (s.5.1): headline,
// at most 8 ledger lines (the rest "… in the drawer"), band bar, hint. Click / second tap -> ctx.pin(id).
//
//   tipHtml(entry) -> HTML string (pure; Node-testable)
//   entryLines(entry) -> { rows: [{ icon, label, text, sign }], total }  (exact-sum display, shared with the drawer)
//   attachTips(root, ctx)  browser only: hover / focus on [data-explain] shows the tip; click pins (drawer)
//   registerTip(prefix, fn)  a screen's own tips: data-explain="<prefix>:<rest>" shows fn(rest, el) -> tip HTML (or a promise of it), built in the UI
//     (no worker entry, nothing to pin: a click goes on to the element's own action)
//   registerTipSource(selector, idOf)  elements of a kind that carry no data-explain get the tip idOf(el) on hover / focus

import { esc } from './html.js';
import { icon } from './icons.js';
import { notYet } from './chips.js';
import { displayLines, fmtOf, MINUS, DASH, ok, band } from './fmt.js';
import { uiScale } from './scale.js';
import { spark } from './spark.js';

export const MAX_TIP_LINES = 12;

const LOCAL = new Map();
export const registerTip = (prefix, fn) => { LOCAL.set(prefix, fn); };
const localOf = (id, el) => { const i = String(id ?? '').indexOf(':'); const fn = i > 0 ? LOCAL.get(id.slice(0, i)) : null; return fn ? () => fn(id.slice(i + 1), el) : null; };
const SOURCES = [];
export const registerTipSource = (selector, idOf) => { if (!SOURCES.some((s) => s.selector === selector)) SOURCES.push({ selector, idOf }); };
/** tipEl(node) -> the nearest element that shows a tip: a data-explain, or one a tip source claims. */
const tipEl = (node) => node?.closest?.(['[data-explain]', ...SOURCES.map((s) => s.selector)].join(',')) ?? null;
const tipId = (el) => el.dataset.explain ?? SOURCES.find((s) => el.matches(s.selector))?.idOf(el) ?? null;
export const MAX_LEDGER_LINES = 8;

/** entryLines(entry) -> rows for display; ledger entries (sum: true) get the exact-sum treatment. */
export function entryLines(entry) {
  const unit = entry.unit ?? 'qty';
  const lines = entry.lines ?? [];
  if (entry.sum) {
    const extra = entry.extraInfo ?? 0;       // trailing information lines (not in the sum)
    // night 3: a worker 'rounding' residual that is float noise read "rounding ±£0"; the display makes its own rounding row
    const noise = (l) => l.key === 'rounding' && Math.abs(l.value ?? 0) <= 1e-9 * Math.max(1, Math.abs(entry.value ?? 0));
    const sumLines = (extra ? lines.slice(0, lines.length - extra) : lines).filter((l) => !noise(l));
    const d = displayLines(sumLines, entry.value, unit);
    // night 3: a part that rounds to nothing read "−£0.00" (building profit, "Other (interest, taxes, covers)")
    const sg = (p) => (!/[1-9]/.test(p.text) ? '±' : p.sign < 0 ? MINUS : p.sign > 0 ? '+' : '±');
    const rows = d.parts.map((p) => ({ key: p.key, icon: p.icon, label: p.label, text: `${sg(p)}${p.text}`, sign: p.sign, link: p.link }));
    if (d.rounding) rows.push({ key: 'rounding', icon: 'info', label: 'rounding', text: `${d.rounding.sign < 0 ? MINUS : '+'}${d.rounding.text}`, sign: d.rounding.sign });
    for (const l of lines.slice(lines.length - extra)) rows.push({ key: l.key, icon: l.icon, label: l.label, text: l.word ? '' : fmtOf(l.unit ?? unit)(l.value), sign: 0, info: true, link: l.link });
    return { rows, total: d.totalText };
  }
  return { rows: lines.map((l) => ({ key: l.key, icon: l.icon, label: l.label, sign: 0, link: l.link,
    text: l.word || l.value == null ? '' : fmtOf(l.unit ?? unit)(l.value) })), total: entry.value == null ? DASH : fmtOf(unit)(entry.value) };
}

/** priceHeadline(entry) -> '<div class="tip-vs px-…">▼ normal · 4.4% below normal (£1.67)</div>' for a price entry with bandBar.base, else ''. Pure. */
export function priceHeadline(entry) {
  const b = entry?.bandBar;
  if (entry?.unit !== 'money' || !b || !(b.base > 0) || !ok(entry.value)) return '';
  const r = entry.value / b.base, d = r - 1, bd = band(r);
  const pc = Math.abs(d * 100), txt = pc < 0.5 ? 'at normal' : `${pc < 10 ? pc.toFixed(1) : pc.toFixed(0)}% ${d > 0 ? 'above' : 'below'} normal`;
  return `<div class="tip-vs ${esc(bd.cls)}"><b class="ar">${esc(bd.arrow ?? '')}</b> ${esc(bd.word)} · ${esc(txt)} (${esc(fmtOf('money')(b.base))})</div>`;
}

export function tipHtml(entry, series = null) {
  if (!entry) return '';
  if (entry.pending) return `<div class="tip"><div class="tip-h">${icon(entry.icon ?? 'lock')}${esc(entry.title)}</div><div class="tip-r">${notYet()}</div></div>`;
  const { rows, total } = entryLines(entry);
  const out = [`<div class="tip-h">${icon(entry.icon ?? 'info')}${esc(entry.title)} <b>${esc(total)}</b></div>`];
  // bible s.6.3 headline: ▲/▼ and % against normal, band word in --px-* (night 3)
  const vs = priceHeadline(entry);
  if (vs) out.push(vs);
  let budget = MAX_TIP_LINES - 1 - (vs ? 1 : 0) - (entry.bandBar ? 1 : 0) - (entry.hint ? 1 : 0);
  // Lead with the largest constituencies and the source of their strength. The pinned ledger keeps all states.
  const preview = entry.cloutPreview ? [
    ...rows.filter(r => r.key.startsWith('members_')).slice(0, 3),
    ...rows.filter(r => ['wealth','election'].includes(r.key)),
    ...rows.filter(r => r.key.startsWith('bonus_')),
    ...rows.filter(r => r.key.startsWith('effect_')),
    ...rows.filter(r => ['strength','national'].includes(r.key)),
  ] : rows;
  const show = preview.slice(0, Math.min(MAX_LEDGER_LINES, budget));
  for (const r of show) {
    const lab = typeof r.link === 'string' && r.link ? `<span class="tip-l" data-explain="${esc(r.link)}">${esc(r.label)}</span>` : `<span>${esc(r.label)}</span>`;
    out.push(`<div class="tip-r${r.info ? ' info' : ''}">${icon(r.icon ?? 'info')}${lab}<b>${esc(r.text)}</b></div>`);
  }
  budget -= show.length;
  if (rows.length > show.length && budget > 0) { out.push(`<div class="tip-more">… ${rows.length - show.length} more in the drawer</div>`); budget--; }
  if (entry.bandBar && ok(entry.bandBar.at)) out.push(`<div class="tip-band">${icon('scales')}${esc(fmtOf(entry.unit)(entry.bandBar.lo))} … ${esc(fmtOf(entry.unit)(entry.bandBar.hi))}: now ${esc(fmtOf(entry.unit)(entry.bandBar.at))}</div>`);
  const sv = series?.values?.[0]?.filter((x) => Number.isFinite(x));   // UI rework s.10: a 52-week line for entries that keep a history (top bar GDP, state output)
  if (entry.spark && sv && sv.length >= 2) out.push(`<div class="tip-spark">${icon('trend')}${spark(sv, { width: 200, height: 30, label: 'history' })}<small>${sv.length} weeks</small></div>`);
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
    const id = tipId(el);
    if (!id || stack[depth]?.el === el) return;
    closeFrom(depth);
    const my = ++seq;
    const t = { box: mkBox(), el, id, locked: false, timer: null };
    t.box.style.zIndex = String(70 + depth);   // above dialogs (60): a dialog's lines carry tips too
    t.box.hidden = true;
    stack[depth] = t;
    let html;
    const loc = localOf(id, el);
    if (loc) try { html = (await loc()) ?? ''; } catch { html = ''; }
    else try {
      const entry = await ctx.detail('explain', id);
      const ser = entry?.spark ? await ctx.detail('series', null, { field: entry.spark.field, axis: entry.spark.axis, index: entry.spark.index, weeks: 52 }).catch(() => null) : null;
      html = tipHtml(entry, ser);
    }
    catch { html = `<div class="tip"><div class="tip-h">${icon('info')}${esc(id)}</div><div class="tip-r">${notYet()}</div></div>`; }
    if (stack[depth] !== t || my !== seq && !stack.includes(t)) return;
    if (!html) { closeFrom(depth); return; }   // a tip with nothing to say (a local tip that returned null)
    t.box.innerHTML = html; t.box.hidden = false; place(t.box, el, depth);
    if (!touch) t.timer = setTimeout(() => { t.locked = true; t.box.classList.add('locked'); }, LOCK_MS);
    ctx.bus?.emit('tip', { explainId: id, depth });
  };
  // night 3: the 3D map's tip anchor (.mp-tipa, pointer-events none) sits under the pointer, never :hover itself;
  // data-anchor names the element whose hover counts as its own (the map view), or the safety net below shut every map ledger in 400 ms
  const isHovered = (el) => el.matches(':hover') || (!!el.dataset.anchor && !!el.closest(el.dataset.anchor)?.matches(':hover'));
  const hideAll = () => { clearTimeout(closeTimer); closeFrom(0); };
  // a screen that redraws under a tip removes its source: close that tip (and deeper) unless the pointer is inside one
  const sweep = setInterval(() => {
    if (!stack.length) return;
    // safety net: nothing under the pointer or focused (a missed pointerout, a screen that opened) -> close every tip
    if (!touch && !stack.some((t) => t.box.matches(':hover') || isHovered(t.el) || t.el.matches(':focus'))) { closeFrom(0); return; }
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
    const el = tipEl(e.target);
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
    hideAll(); if (!localOf(el.dataset.explain)) ctx.pin(el.dataset.explain);
  };
  const ts = () => { touch = true; };
  const key = (e) => { if (e.key === 'Escape' && stack.length) hideAll(); };
  // night 3: Enter on a focused ledger number pins it, as a click does (it opened the enclosing item's screen instead:
  // the top bar's figures sit inside data-open items). Standard activation of a focused control, not a new shortcut.
  const enter = (e) => {
    if (e.key !== 'Enter' || e.altKey || e.ctrlKey || e.metaKey) return;
    const el = document.activeElement?.closest?.('[data-explain]');
    if (!el || el !== document.activeElement || !(root.contains(el) || levelOf(el) >= 0)) return;
    if (localOf(el.dataset.explain)) return;
    e.preventDefault(); e.stopPropagation(); hideAll(); ctx.pin(el.dataset.explain);
  };
  root.addEventListener('pointerover', over); root.addEventListener('pointerout', out);
  root.addEventListener('focusin', over); root.addEventListener('focusout', out);
  root.addEventListener('click', click); root.addEventListener('touchstart', ts, { passive: true });
  document.addEventListener('pointerover', docOver); document.addEventListener('pointerout', docOut); document.addEventListener('click', click, true);
  document.addEventListener('keydown', key);
  document.addEventListener('keydown', enter, true);
  // night 3: every ledger number is reachable by keyboard (bible s.0.3: everything works by hover, click or focus).
  // Screens set tabindex on most, not all (Workforce jobless cells, law steps, mood chips); one observer covers the rest.
  // Inside a button or link the control itself already takes focus, so no second stop is added there.
  let tabQueued = false;
  const tabAll = () => {
    tabQueued = false;
    for (const el of root.querySelectorAll('[data-explain]:not([tabindex])')) if (!el.closest('button,a,input,select,textarea')) el.setAttribute('tabindex', '0');
  };
  const mo = typeof MutationObserver === 'function' ? new MutationObserver(() => { if (!tabQueued) { tabQueued = true; setTimeout(tabAll, 30); } }) : null;   // a timer, not rAF: rAF pauses in a hidden tab
  mo?.observe(root, { childList: true, subtree: true });
  tabAll();
  const offOpen = ctx.bus?.on?.('open', hideAll);   // a screen opening closes every tip (a locked tip used to stay over the new screen)
  return () => {
    clearInterval(sweep); hideAll(); offOpen?.(); mo?.disconnect();
    root.removeEventListener('pointerover', over); root.removeEventListener('pointerout', out);
    root.removeEventListener('focusin', over); root.removeEventListener('focusout', out);
    root.removeEventListener('click', click); root.removeEventListener('touchstart', ts);
    document.removeEventListener('pointerover', docOver); document.removeEventListener('pointerout', docOut); document.removeEventListener('click', click, true);
    document.removeEventListener('keydown', key);
    document.removeEventListener('keydown', enter, true);
  };
}
