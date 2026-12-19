// Ledger log (P9 U2; s.8 T21; UI s.17), in Victoria 3's journal feel: every decision and note as one line with its date, a chip row of
// kinds to filter by, a click on a line to unfold it (full text, kind, Why?). Decisions are the
// reason records the worker keeps (`detail reasons`, the last 4,000; at most 200 a request); notes are the alerts the
// alerts bar has seen this session (asked for on the bus: 'alertsFeed', so the screens never import each other).
// A reason row has a Why? link (reason:<week>:<i>), an alert row its alert:<index> link.
//
//   logRows(reasons, alerts, { filter, mineOnly, me, meId, name, startYear }) -> rows (pure; tests)
//   weekText(week, startYear) -> 'wk 5 1837'

import { esc, attrs } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { vpState, vpTile, vpHead, vpStrip, vpRow, vpSorted, vpBind, vpEmpty, vpCss } from '../kit/vpanel.js';
import { reasonText, reasonNamer } from '../kit/reasons.js';
import { walksBack } from '../../worker/why-kinds.js';

export const id = 'log';

const TONE_ICON = { pos: 'check', neg: 'warning', warn: 'timer', info: 'info', fame: 'laurel', neutral: null };
const SEV_TONE = { red: 'neg', amber: 'warn', blue: 'info' };

export const weekText = (w, startYear) => (Number.isFinite(w) ? `wk ${(w % 52) + 1} ${startYear + Math.floor(w / 52)}` : '—');

const actorNation = (who) => (who && ['nation', 'bank', 'owners', 'central', 'trader'].includes(who.type) ? who.id : who?.nation ?? undefined);   // night 3: group actors carry their nation

/** kindWord(kind) -> the word a player reads for a reason kind. 'default' is the building lifecycle (missed payments,
 * bankruptcy, mothballing, scrapping), which read as a debt default next to 'bond' (night 3). */
export const KIND_WORDS = Object.freeze({ default: 'closures', ai: 'AI decisions', produce: 'production', ration: 'rationing' });
export const kindWord = (k) => KIND_WORDS[k] ?? k;

function nameFn(tables) { return reasonNamer(tables); }   // shared namer (buildings, groups, professions, laws)

/** logRows(...) -> [{ week, kind, icon, text, tone, ref, src: 'reason' | 'alert' }], newest first. */
export function logRows(reasons = [], alerts = [], { filter = 'all', mineOnly = false, me = 0, meId = null, name = null } = {}) {
  const rows = [];
  if (filter === 'all' || filter !== 'alerts') {
    for (const r of reasons) {
      if (filter !== 'all' && r.kind !== filter) continue;
      const n = actorNation(r.actor);
      if (mineOnly && !(n === me || (meId != null && n === meId))) continue;
      if (r.kind === 'ai' && n === 'unclaimed') continue;   // night 3: the unorganised land's treasury bands are not decisions (as the Gazette)
      const t = reasonText(r, { name });
      rows.push({ week: r.week, kind: r.kind, act: r.act, icon: t.icon, text: t.text, tone: t.tone, ref: r.i != null && walksBack(r) ? `reason:${r.week}:${r.i}` : null, src: 'reason', order: r.week * 1e5 + (r.i ?? 0) });
    }
  }
  if (filter === 'all' || filter === 'alerts') {
    for (const a of alerts) {
      if (mineOnly && a.mine === false) continue;
      rows.push({ week: a.week, kind: 'alert', act: a.kind, icon: a.info?.icon ?? 'info', text: a.info?.text ?? a.kind, tone: SEV_TONE[a.info?.sev] ?? 'info',
        ref: a.index != null ? `alert:${a.index}` : null, src: 'alert', order: (a.week ?? 0) * 1e5 + 99999 });
    }
  }
  return rows.sort((x, y) => y.order - x.order);
}

const TONE_CLS = { pos: 'tn-pos', neg: 'tn-neg', warn: 'tn-warn', info: 'tn-info', fame: 'tn-fame' };
const CSS = `
.lgx { display: flex; flex-direction: column; gap: 4px; } .lgx h2 { margin: 0; font-size: 18px; display: flex; gap: 6px; align-items: center; }
.lgx-chips { display: flex; flex-wrap: wrap; gap: 4px; margin: 4px 0 6px; } .lgx-chips button { font-size: 12px; padding: 1px 7px; } .lgx-chips button.on { outline: 1px solid var(--gold); background: #e2c27c22; }
.lgx-t { min-width: 0; white-space: normal; overflow-wrap: anywhere; }
.lgx .vp-more .lgx-full { white-space: normal; overflow-wrap: anywhere; }
`;
function injectCss() {
  if (typeof document === 'undefined' || document.getElementById('css-u2-log')) return;
  const s = document.createElement('style'); s.id = 'css-u2-log'; s.textContent = CSS; document.head.append(s);
  vpCss('css-vp-log');
}

let el = null, C = null, reasons = [], alerts = [], filter = 'all', mineOnly = false, lastWeek = null, pending = false, ST = vpState(null), unbind = null;
const known = new Set();   // every kind seen, so the chip row keeps its chips while one kind is selected

function startYear() { const d = C?.store?.date; return d ? d.year - Math.floor((C.store.week ?? 0) / 52) : 1836; }

const SHORT = (w, y0) => (Number.isFinite(w) ? `wk ${(w % 52) + 1} \u2019${String(y0 + Math.floor(w / 52)).slice(-2)}` : '—');

function render() {
  if (!el) return;
  for (const r of reasons) known.add(r.kind);
  const y0 = startYear();
  const rows = logRows(reasons, alerts, { filter, mineOnly, me: C.me, meId: C.meId, name: nameFn(C.tables) }).slice(0, 200);
  const chips = [['all', 'Everything'], ['alerts', 'Notes'], ...[...known].sort().map((k) => [k, cap(kindWord(k))])]
    .map(([k, l]) => `<button type="button" data-lgf="${esc(k)}" class="${k === filter ? 'on' : ''}" aria-pressed="${k === filter}">${esc(l)}</button>`).join('')
    + `<button type="button" data-lgmine class="${mineOnly ? 'on' : ''}" aria-pressed="${mineOnly}" title="Only what your nation did or met">${icon('flag', { size: 12 })}Yours only</button>`;
  const sorted = vpSorted(rows.map((r, i) => ({ r, i })), 'log', ST, { date: (x) => x.r.week, what: (x) => x.r.text, kind: (x) => (x.r.src === 'alert' ? 'note' : kindWord(x.r.kind)) });
  const body = !rows.length ? vpEmpty(`${icon('info')}Nothing recorded yet.`) : vpStrip('log', [{ key: 'what', label: 'What happened', num: false }, { key: 'date', label: 'Date' }], ST)
    + sorted.map(({ r, i }) => {
      const kw = r.src === 'alert' ? 'note' : kindWord(r.kind);
      return vpRow(ST, { id: `${r.src}:${r.order}:${i}`, name: `${icon(r.icon, { size: 14 })}<span class="lgx-t">${esc(r.text)}</span>`, tip: `${kw} · ${weekText(r.week, y0)}: ${r.text}`,
        cols: [`<span class="count" title="${esc(weekText(r.week, y0))}">${esc(SHORT(r.week, y0))}</span>`],
        more: `<div class="lgx-full ${TONE_CLS[r.tone] ? `tn ${TONE_CLS[r.tone]}` : ''}">${TONE_ICON[r.tone] ? icon(TONE_ICON[r.tone]) : ''}${esc(r.text)}</div>`
          + `<div class="vp-kv"><span class="k">${esc(cap(kw))}</span><small>${esc(weekText(r.week, y0))}</small>${r.ref ? ` <button type="button"${attrs({ 'data-why': r.ref })}>${icon('why')}Why?</button>` : ''}</div>` });
    }).join('');
  const notes = rows.filter((r) => r.src === 'alert').length;
  el.querySelector('.lgx-body').innerHTML = vpHead({ ic: 'log', big: esc(String(rows.length)), label: 'entries shown', tip: 'Decisions are the last 200 of their kind; notes are the alerts seen this session.' },
    [vpTile('scroll', esc(String(rows.length - notes)), 'decisions', 'Decisions recorded, newest first'), vpTile('alert', esc(String(notes)), 'notes', 'Alerts seen this session')])
    + `<div class="lgx-chips" role="group" aria-label="filter">${chips}</div>${body}`;
}

const cap = (w) => String(w).charAt(0).toUpperCase() + String(w).slice(1);

async function refresh() {
  if (!C || pending) return;
  pending = true;
  try {
    const args = { limit: 200 };
    if (filter !== 'all' && filter !== 'alerts') args.kinds = [filter];
    reasons = filter === 'alerts' ? reasons : await C.detail('reasons', null, args);
  } catch { /* keep the last list */ }
  C?.bus.emit('alertsFeed', { reply: (list) => { alerts = list; } });
  pending = false;
  render();
}

export function mount(target, ctx) {
  injectCss();
  el = document.createElement('div');   // our own root: listeners go with it on unmount (#screen is shared)
  target.append(el);
  C = ctx; ST = vpState(null);
  el.innerHTML = `<section class="lgx" data-screen="log"><h2>${icon('log', { size: 20 })}Ledger log</h2><div class="lgx-body"></div></section>`;
  unbind = vpBind(el, ST, render);
  el.addEventListener('click', (e) => {
    const f = e.target.closest('[data-lgf]');
    if (f) { filter = f.dataset.lgf; refresh(); return; }
    if (e.target.closest('[data-lgmine]')) { mineOnly = !mineOnly; refresh(); return; }
    const w = e.target.closest('[data-why]');
    if (w) { ctx.bus.emit('whyLink', { ref: w.dataset.why }); ctx.why(w.dataset.why); }
  });
  lastWeek = null;
  render();
  refresh();
}

export function update(snap) {
  if (!el || !snap) return;
  if (lastWeek == null || snap.week - lastWeek >= 4 || snap.week < lastWeek) { lastWeek = snap.week; refresh(); }
}

export function unmount() { unbind?.(); unbind = null; el?.remove(); el = null; C = null; }
