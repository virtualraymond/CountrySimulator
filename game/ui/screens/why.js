// Why? index (P9 U11; specs/P9-screens.md s.7; AIUI s.9). Main screen, not in the nav: opened with
// ctx.open('why', { ref }) or from the drawer. The trail itself is drawn in the Explain drawer (one place for trails):
// with args.ref this screen asks for it (ctx.why(ref)) and lists the recent records the player can ask "Why?" about,
// newest first, own nation's first (`reasons` detail; text and icons from the kit's reason templates).
// Every number is a worker value (R2); records come from the worker's reason ring (not saved: restarts after a load).

import { esc } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { notYet } from '../kit/chips.js';
import { reasonText, reasonNamer } from '../kit/reasons.js';
import { tone } from '../kit/tone.js';
import { clean } from '../kit/fmt.js';

export const id = 'why';
const OWN = 25, ELSEWHERE = 15;

const CSS = `
.why { max-width: 820px; display: flex; flex-direction: column; gap: 10px; padding: 12px; }
.why h2 { margin: 0; display: flex; gap: 8px; align-items: center; font-size: 18px; }
.why p { margin: 0; color: var(--dim); display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.why ol { margin: 0; padding-left: 0; list-style: none; display: flex; flex-direction: column; gap: 3px; }
.why li { display: flex; gap: 8px; align-items: center; padding: 3px 6px; background: var(--card); border-radius: 6px; flex-wrap: wrap; }
.why li .tx { flex: 1; min-width: 200px; }
.why li small { color: var(--dim); }
.why h3 { margin: 6px 0 2px; font-size: 13px; color: var(--dim); display: flex; gap: 6px; align-items: center; text-transform: uppercase; letter-spacing: .05em; }
`;

let el = null, ctxRef = null, lastWeek = null, busy = false;

function injectCss() {
  if (typeof document === 'undefined' || document.getElementById('why-css')) return;
  const s = document.createElement('style'); s.id = 'why-css'; s.textContent = CSS; document.head.append(s);
}

// night 3: your banks, central bank, owners and Interest groups are yours too
const ownerOf = (a) => (!a ? undefined : a.type == null || ['nation', 'bank', 'central', 'owners', 'trader'].includes(a.type) ? a.id : a.nation);
const isMine = (rec, ctx) => { const n = ownerOf(rec.actor); return n != null && (n === ctx.me || n === ctx.meId); };

function rowHtml(rec) {
  const t = reasonText(rec, { name: reasonNamer(ctxRef?.tables) });
  const tn = t.tone && t.tone !== 'neutral' ? tone(t.tone, { icon: t.icon }).cls : 'tn tn-neutral';
  const ref = `reason:${rec.week}:${rec.i}`;
  return `<li><span class="${tn}">${icon(t.icon)}</span><span class="tx">${esc(clean(t.text))}</span><small>week ${esc(rec.week)}</small>`
    + `<button type="button" data-why="${esc(ref)}" title="follow the cause back">${icon('why')}Why?</button></li>`;
}

async function refresh() {
  if (!el || busy) return;
  busy = true;
  try {
    const recs = await ctxRef.detail('reasons', null, { limit: 200 });
    // night 3: the latest 200 of the whole continent are mostly building cash notes, so "Your nation" read "Nothing recorded"
    // while your debt was being rescheduled; ask for your own actors directly and merge them, newest first
    const own = [];
    if (ctxRef.meId != null) {
      for (const type of ['nation', 'bank', 'central', 'owners']) {
        try { own.push(...(await ctxRef.detail('reasons', null, { actor: { type, id: ctxRef.meId }, limit: OWN }))); } catch { /* keep the rest */ }
      }
    }
    if (!el) return;
    const seen = new Set();
    const mine = [...own, ...recs.filter((r) => isMine(r, ctxRef))]
      .filter((r) => { const k = `${r.week}:${r.i}`; if (seen.has(k)) return false; seen.add(k); return true; })
      .sort((a, b) => b.week - a.week || (b.i ?? 0) - (a.i ?? 0)).slice(0, OWN);
    const other = recs.filter((r) => !isMine(r, ctxRef)).slice(0, ELSEWHERE);
    const list = el.querySelector('.why-list');
    list.innerHTML = !recs.length ? `<p>${icon('info')}No records held yet: they start with the first week run (and again after a load).</p>`
      : `<h3>${icon('flag')}Your nation</h3>${mine.length ? `<ol>${mine.map(rowHtml).join('')}</ol>` : `<p>${icon('info')}Nothing recorded for your nation lately.</p>`}`
        + `<h3>${icon('map')}Elsewhere</h3>${other.length ? `<ol>${other.map(rowHtml).join('')}</ol>` : `<p>${icon('info')}Nothing else recorded lately.</p>`}`;
  } catch (e) {
    if (el && !/busy/.test(e.message)) el.querySelector('.why-list').innerHTML = `<p>${notYet()} ${esc(clean(e.message))}</p>`;
  } finally { busy = false; }
}

function onClick(e) {
  const b = e.target.closest('[data-why]');
  if (b && el?.contains(b)) ctxRef.why(b.dataset.why);
}

export function mount(target, ctx) {
  el = target; ctxRef = ctx; lastWeek = null;
  injectCss();
  el.innerHTML = `<section class="why" data-screen="why"><h2>${icon('why', { size: 20 })}Why?</h2>`
    + `<p>${icon('info')}Pick a record to follow its cause back, at most five links; the trail opens in the Explain drawer.</p>`
    + `<div class="why-list"><p>${icon('timer')}…</p></div></section>`;
  el.addEventListener('click', onClick);
  if (ctx.args?.ref != null) ctx.why(ctx.args.ref);
  refresh();
}

/** update: the list is re-read every 4 weeks (the reason ring moves weekly; one request, not one per row). */
export function update(snap) {
  if (!el || snap?.week == null) return;
  if (lastWeek != null && snap.week - lastWeek < 4) return;
  lastWeek = snap.week;
  refresh();
}

export function unmount() {
  el?.removeEventListener('click', onClick);
  if (el) el.innerHTML = '';
  el = null;
}
