// Toasts (P9 U2; s.8 T21; UI s.17). Short notes built from the week's reason records (and the news-like alerts the bar
// leaves out: tech, AI). Typed by kind (good, bad, warn, build, tech, trade, dip, event, fame) with the kind icon and a
// 2 px left border in its colour; a toast about a rival has a Why? link to its reason record (reason:<week>:<i>).
// Text and icons come from the kit's reason templates (ui/kit/reasons.js). Victoria 3 style (Raymond, 18 Dec): small, bottom
// right, fade out on their own; at most 1 new toast a week, 3 on screen. Routine news (owners' sites, trade routes,
// interest-group moods, laws, rival diplomacy) stays in the log and outliner, never a toast.
//
//   toastOf(rec, { me, meId, name }) -> { kind, icon, text, rival, ref } | null   (pure; tests)
//   TOAST_KINDS  kind -> { tone, icon }

import { esc } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { tone } from '../kit/tone.js';
import { reasonText, reasonNamer } from '../kit/reasons.js';
import { alertInfo, names } from './alerts.js';
import { PAUSE_KINDS } from './cards.js';

export const id = 'toasts';

export const TOAST_KINDS = Object.freeze({
  good: { tone: 'pos', icon: 'check' }, bad: { tone: 'neg', icon: 'warning' }, warn: { tone: 'warn', icon: 'timer' },
  build: { tone: 'info', icon: 'crane' }, tech: { tone: 'info', icon: 'rp' }, trade: { tone: 'info', icon: 'trade' },
  dip: { tone: 'info', icon: 'diplomacy' }, event: { tone: 'info', icon: 'cards' }, fame: { tone: 'fame', icon: 'laurel' },
});

export const PER_WEEK = 1, ON_SCREEN = 3, LIFE_MS = 4000, LONG_MS = 8000;

/** notifyOf(alert, N) -> a Victoria 3 notification for one of the player's red alerts that does not pause the game
 * (famine, tax crisis, revolution, ...): { kind, icon, title, text, open, life } or null (pure). */
export function notifyOf(a, N = names(null)) {
  if (!a || PAUSE_KINDS.includes(a.kind)) return null;
  const info = alertInfo(a, N);
  if (info.sev !== 'red' || !info.bar) return null;
  const title = String(a.kind).replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase());
  return { kind: 'bad', icon: info.icon, title, text: info.text, open: info.levers[0] ?? null, life: LONG_MS, rival: false };
}

/** kind.act -> [toast kind, for whom: 'me' | 'all' | 'rival-too'] */
const PICK = {
  'invest.abandon': ['warn', 'me'],
  'bank.panic': ['bad', 'rival-too'], 'bank.fail': ['bad', 'rival-too'], 'bank.calm': ['good', 'me'], 'bank.run': ['bad', 'me'],
  'bank.return': ['good', 'me'], 'bank.contagion': ['bad', 'me'], 'bank.crisis': ['bad', 'all'], 'bank.recap': ['warn', 'me'],
  'lend.call': ['warn', 'me'], 'lend.resume': ['good', 'me'],
  'bond.issue': ['warn', 'me'], 'bond.default': ['bad', 'rival-too'], 'bond.partial_default': ['bad', 'rival-too'], 'bond.reschedule': ['warn', 'rival-too'],
  'central.rate': ['event', 'rival-too'], 'central.lolr': ['warn', 'me'],
  'default.bankrupt': ['bad', 'me'], 'default.foreclose': ['bad', 'me'], 'budget.works_autopause': ['warn', 'me'], 'default.mothball': ['warn', 'me'],
  'trade.blocked': ['bad', 'me'],
  'fx.era': ['event', 'all'], 'event.choose': ['event', 'me'], 'event.default': ['event', 'me'],
};
/** kinds of later phases: any record of these kinds toasts (rival ones with Why?) */
const KIND_PICK = { research: ['tech', 'me'], verdict: ['fame', 'me'] };

// night 3: group actors carry their nation ({ type: 'group', id, nation }); without it your own Interests' mood toasts never showed
const nationOf = (who) => (who && (who.type === 'nation' || who.type === 'bank' || who.type === 'owners' || who.type === 'central' || who.type === 'trader') ? who.id : who?.nation ?? undefined);

export function toastOf(rec, { me = 0, meId = null, name = null } = {}) {
  if (!rec) return null;
  const pick = PICK[`${rec.kind}.${rec.act}`] ?? KIND_PICK[rec.kind];
  if (!pick) return null;
  const [kind, who] = pick;
  const n = nationOf(rec.actor) ?? nationOf(rec.target);
  const mine = n === undefined ? null : n === me || (meId != null && n === meId);
  if (who === 'me' && mine !== true) return null;
  if (who === 'rival-too' && mine === null) return null;
  const r = reasonText(rec, { name });
  return { kind, icon: r.icon, text: r.text, rival: mine === false, ref: rec.i != null ? `reason:${rec.week}:${rec.i}` : null };
}

/** foldToasts(list) -> the week's toasts with 3+ of one key folded into the first: "… (and 8 more like it)" (pure). */
export function foldToasts(list) {
  const by = new Map();
  for (const t of list) { const k = t.key ?? t.text; if (!by.has(k)) by.set(k, []); by.get(k).push(t); }
  const out = [];
  for (const g of by.values()) out.push(...(g.length >= 3 ? [{ ...g[0], text: `${g[0].text} (and ${g.length - 1} more like it)` }] : g));
  return out;
}

/** toastHtml(t) -> one toast (pure). */
export function toastHtml(t) {
  const K = TOAST_KINDS[t.kind] ?? TOAST_KINDS.event;
  const tn = tone(K.tone, { icon: K.icon });
  const go = t.open ? ` data-go="${esc(t.open.screen)}" data-args="${esc(JSON.stringify(t.open.args ?? {}))}"` : '';
  return `<div class="toast ${tn.cls}${t.title ? ' nt' : ''}" role="status"${go} title="${t.open ? 'Click to open, right-click to dismiss' : 'Right-click to dismiss'}" aria-label="${esc(t.kind)}">${icon(t.icon || K.icon)}`
    + `<span class="tx">${t.title ? `<b class="nt-t">${esc(t.title)}</b>` : ''}${esc(t.text)}</span>`
    // bible s.0.2: a Why? trail on any toast (was rival toasts only)
    + `${t.ref ? `<button type="button" class="tw" data-why="${esc(t.ref)}">${icon('why')}Why?</button>` : ''}`
    + `<button type="button" class="tx-x" data-x aria-label="dismiss">${icon('close', { size: 12 })}</button></div>`;
}

const CSS = `
.toasts-u2 { display: flex; flex-direction: column; gap: 3px; align-items: flex-end; }
.toast { display: flex; gap: 4px; align-items: center; max-width: 260px; padding: 2px 6px; background: var(--pan); border: 1px solid var(--line); border-left: 2px solid var(--tc); border-radius: 4px; font-size: 11px; line-height: 1.25; box-shadow: 0 2px 6px #0006; color: var(--ink); animation: toast-in .18s ease-out; }
.toast img.ic, .toast svg { width: 14px !important; height: 14px !important; }
.toast > .tx { flex: 1; }
.toast .tw { padding: 0 4px; font-size: 10.5px; }
.toast .tx-x { padding: 0 2px; background: none; border: 0; opacity: .5; cursor: pointer; } .toast .tx-x:hover { opacity: 1; }
.toast.nt { max-width: 300px; padding: 3px 7px; border-left-width: 3px; background: linear-gradient(90deg, var(--tbg, var(--pan)), var(--pan) 60%); }
.toast.nt .nt-t { display: block; font-size: 11.5px; }
.toast[data-go] { cursor: pointer; }
.toast.out { opacity: 0; transform: translateX(12px); transition: opacity .4s, transform .4s; }
@keyframes toast-in { from { opacity: 0; transform: translateX(12px); } }
`;
function injectCss() {
  if (typeof document === 'undefined' || document.getElementById('css-u2-toasts')) return;
  const s = document.createElement('style'); s.id = 'css-u2-toasts'; s.textContent = CSS; document.head.append(s);
}

let box = null, C = null, offs = [], queue = [];

/** siteNamer(base, rec) -> the namer with a construction site named by what it builds and where ("Iron mine in Elelard"),
 *  not by its number: a finished site by the building it joined (rec.building), a live one by the month's site list. */
function siteNamer(base, rec) {
  if (rec?.target?.type !== 'site') return base;
  const S = C.store, sids = S.static?.ids?.states ?? [];
  const b = rec.building != null ? S.lists?.buildings?.[rec.building] : null;
  const m = b ?? (S.month?.sites ?? []).find((x) => x.id === rec.target.id);
  if (!m) return base;
  const label = `${base('building', m.type)} in ${base('state', typeof m.state === 'number' ? sids[m.state] : m.state)}`;
  return (t, x) => (t === 'site' ? label : base(t, x));
}

function nameFn(tables) { return reasonNamer(tables); }   // shared namer (buildings, groups, professions, laws)

function take(snap) {
  if (!snap || !C) return;
  const opts = { me: C.me, meId: C.meId, name: nameFn(C.tables) };
  let n = 0;
  // Victoria 3 notifications: the player's red alerts that do not pause (famine, tax crisis, revolution, ...); never capped
  const N = names(C.tables, C.meId), S = C.store, sn = S.static?.stateNation ?? [];
  const mine = (a) => (a.nation != null ? a.nation === C.me || a.nation === C.meId
    : a.state != null ? sn[typeof a.state === 'number' ? a.state : S.idx('states', a.state)] === C.me : false);
  for (const a of snap.alerts ?? []) { const t = mine(a) && notifyOf(a, N); if (t) queue.push(t); }
  // night 3: one week could raise a dozen "Traders opened a … route" toasts; three or more alike fold into one line
  for (const t of foldToasts((snap.reasons ?? []).map((rec, i) => {
    const t = toastOf({ ...rec, i, week: rec.week ?? snap.week }, { ...opts, name: siteNamer(opts.name, rec) });
    return t && { ...t, key: `${rec.kind}.${rec.act}` };
  }).filter(Boolean))) {
    if (n >= PER_WEEK) break;
    queue.push(t); n++;
  }
  for (const a of snap.alerts ?? []) {
    if (n >= PER_WEEK) break;
    if (a.kind === 'tech' && (a.nation === C.me || a.nation === C.meId)) { queue.push({ kind: 'tech', icon: 'rp', text: `Your scholars learned ${opts.name('tech', a.tech)}`, rival: false }); n++; }
  }
  if (queue.length > ON_SCREEN) queue.splice(0, queue.length - ON_SCREEN);
}

function flush() {
  if (!box || !queue.length) return;
  for (const t of queue.splice(0)) {
    const d = document.createElement('div');
    d.innerHTML = toastHtml(t);
    const node = d.firstElementChild;
    box.prepend(node);
    // Victoria 3: a notification waits while the pointer is on it; right-click or x dismisses; a click opens it
    const life = t.life ?? LIFE_MS, fade = () => { node.classList.add('out'); timer = setTimeout(() => node.remove(), 400); };
    let timer = setTimeout(fade, life);
    node.addEventListener('mouseenter', () => { clearTimeout(timer); node.classList.remove('out'); });
    node.addEventListener('mouseleave', () => { timer = setTimeout(fade, life / 2); });
    node.addEventListener('contextmenu', (e) => { e.preventDefault(); node.remove(); });
  }
  while (box.children.length > ON_SCREEN) box.lastElementChild.remove();
}

export function mount(target, ctx) {
  injectCss();
  C = ctx;
  box = document.createElement('div');       // our own box: the shell's error notes share #toasts
  box.className = 'toasts-u2';
  target.append(box);
  const click = (e) => {
    const w = e.target.closest('[data-why]');
    if (w) { ctx.bus.emit('whyLink', { ref: w.dataset.why }); ctx.why(w.dataset.why); return; }
    const toast = e.target.closest('.toast');
    if (!toast) return;
    if (e.target.closest('[data-x]')) { toast.remove(); return; }
    if (toast.dataset.go) { let args = {}; try { args = JSON.parse(toast.dataset.args || '{}'); } catch {} ctx.open(toast.dataset.go, args); toast.remove(); }
  };
  box.addEventListener('click', click);
  const order = (o) => {   // order status: submitted (info), accepted (good), rejected (bad); shown at once
    queue.push({ kind: o.status === 'rejected' ? 'bad' : o.status === 'accepted' ? 'good' : 'trade', icon: o.status === 'rejected' ? 'cross' : o.status === 'accepted' ? 'check' : 'timer', text: o.text, rival: false });
    flush();
  };
  const notice = (n) => {   // priority 7: watch notices (a pinned number crossed its alert; pinned / already pinned)
    queue.push({ kind: n.tone === 'bad' ? 'bad' : n.tone === 'good' ? 'good' : 'trade', icon: n.icon ?? 'info', text: n.text, rival: false });
    flush();
  };
  offs = [() => box?.removeEventListener('click', click), ctx.store.subscribe((snap) => take(snap)), ctx.bus.on('order', order), ctx.bus.on('notice', notice)];
}

export function update() { flush(); }

export function unmount() { for (const f of offs) f?.(); offs = []; box?.remove(); box = null; C = null; queue = []; }
