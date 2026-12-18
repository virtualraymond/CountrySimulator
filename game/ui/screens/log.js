// Ledger log (P9 U2; s.8 T21; UI s.17): every decision and note with its date, filterable by kind. Decisions are the
// reason records the worker keeps (`detail reasons`, the last 4,000; at most 200 a request); notes are the alerts the
// alerts bar has seen this session (asked for on the bus: 'alertsFeed', so the screens never import each other).
// A reason row has a Why? link (reason:<week>:<i>), an alert row its alert:<index> link.
//
//   logRows(reasons, alerts, { filter, mineOnly, me, meId, name, startYear }) -> rows (pure; tests)
//   weekText(week, startYear) -> 'wk 5 1837'

import { esc, attrs } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { tone } from '../kit/tone.js';
import { table } from '../kit/table.js';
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

function toneCell(r) {
  const ic = TONE_ICON[r.tone] ?? null;
  const t = tone(r.tone ?? 'neutral', { icon: ic });
  return `<span class="chip ${t.cls}">${ic ? icon(ic) : ''}${esc(r.src === 'alert' ? 'note' : kindWord(r.kind))}</span>`;
}

const CSS = `
.lgx { display: flex; flex-direction: column; gap: 8px; }
.lgx-bar { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.lgx-bar h2 { margin: 0 12px 0 0; font-size: 18px; display: flex; gap: 6px; align-items: center; }
.lgx-tbl { overflow: auto; max-height: calc(var(--uih) * .75); }
.lgx-tbl td { white-space: normal !important; }
.lgx-empty { text-align: center; color: var(--dim, #8a8a8a); padding: 14px 0; font-size: 13px; }
`;
function injectCss() {
  if (typeof document === 'undefined' || document.getElementById('css-u2-log')) return;
  const s = document.createElement('style'); s.id = 'css-u2-log'; s.textContent = CSS; document.head.append(s);
}

let el = null, C = null, reasons = [], alerts = [], filter = 'all', mineOnly = false, lastWeek = null, pending = false;

function startYear() { const d = C?.store?.date; return d ? d.year - Math.floor((C.store.week ?? 0) / 52) : 1836; }

function render() {
  if (!el) return;
  const kinds = [...new Set(reasons.map((r) => r.kind))].sort();
  const sel = el.querySelector('.lgx-kind');
  const opts = ['all', 'alerts', ...kinds];
  if (sel && sel.dataset.k !== opts.join()) {
    sel.dataset.k = opts.join();
    sel.innerHTML = opts.map((k) => `<option value="${esc(k)}"${k === filter ? ' selected' : ''}>${esc(k === 'all' ? 'everything' : k === 'alerts' ? 'notes (alerts)' : kindWord(k))}</option>`).join('');
  }
  const y0 = startYear();
  const rows = logRows(reasons, alerts, { filter, mineOnly, me: C.me, meId: C.meId, name: nameFn(C.tables) }).slice(0, 400);
  el.querySelector('.lgx-tbl').innerHTML = !rows.length ? `<div class="lgx-empty">${icon('info')} Nothing recorded yet</div>` : table({ sortId: 'log',
    cols: [{ key: 'date', sort: true, label: 'Date', icon: 'calendar' }, { key: 'kind', sort: true, label: 'Kind', icon: 'log' }, { key: 'text', sort: true, label: 'What happened', icon: 'scroll' }, { key: 'why', label: 'Why?', icon: 'why' }],
    rows: rows.map((r) => ({ sv: { date: r.week }, cells: { date: `<span class="count">${esc(weekText(r.week, y0))}</span>`, kind: toneCell(r), text: `${icon(r.icon)} ${esc(r.text)}`,
      why: r.ref ? `<button type="button"${attrs({ 'data-why': r.ref })}>${icon('why')}Why?</button>` : '' } })),
    empty: 'Nothing recorded yet',
  });
  el.querySelector('.lgx-n').textContent = `${rows.length} shown · decisions kept: the last 200 of their kind`;
}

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
  C = ctx;
  el.innerHTML = `<section class="lgx" data-screen="log"><div class="lgx-bar"><h2>${icon('log', { size: 20 })}Ledger log</h2>`
    + `<label>${icon('scales')} Show <select class="lgx-kind" aria-label="kind"></select></label>`
    + `<label><input type="checkbox" class="lgx-mine"> ${icon('flag')} yours only</label><small class="lgx-n count"></small></div><div class="lgx-tbl"></div></section>`;
  el.querySelector('.lgx-kind').addEventListener('change', (e) => { filter = e.target.value; refresh(); });
  el.querySelector('.lgx-mine').addEventListener('change', (e) => { mineOnly = e.target.checked; refresh(); });
  el.addEventListener('click', (e) => {
    const w = e.target.closest('[data-why]');
    if (w) { ctx.bus.emit('whyLink', { ref: w.dataset.why }); ctx.why(w.dataset.why); }
  });
  lastWeek = null;
  refresh();
}

export function update(snap) {
  if (!el || !snap) return;
  if (lastWeek == null || snap.week - lastWeek >= 4 || snap.week < lastWeek) { lastWeek = snap.week; refresh(); }
}

export function unmount() { el?.remove(); el = null; C = null; }
