// Watching (interaction review priority 7: monitoring, pins and conditional alerts). A slot module in the outliner, above
// "Needs your attention". The player pins a number from its page (a price from the good card, a building from its page,
// the treasury or credit confidence from the + menu here); each row shows the number as the snapshot gives it (the UI
// never computes its own version: it only reads and compares) and an optional condition "alert above / below X". When a
// condition becomes true the row turns red and a notice toast says so once; it re-arms when the condition is false again.
// Watches are a UI preference: kept in localStorage per nation, not in the save.
//
//   KINDS                                  kind -> { label(w, env), read(w, env) -> number | null, unit, open(w, env), def? }
//   readWatch(w, env) -> { label, v, unit, open, missing }
//   tripped(w, v) -> true | false          (no condition or no value -> false)
//   watchHtml(rows, { adding }) -> HTML    (pure; tests)
//   addWatch(list, w) -> list              (no duplicates; at most MAX_GOODS pinned goods and MAX_WATCH other rows)
//   dropGood(list, gid) -> list             (unpins a good: [data-unwatch] anywhere, the Goods section's star)
//   priceWatches() -> [w]                    the pinned goods (kind 'price'): the outliner's Goods section (olgoods.js) shows them,
//                                            so this section lists only the other kinds; a change emits bus 'watch'

import { esc, attrs } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { money, num, pct } from '../kit/fmt.js';

export const id = 'watch';
export const MAX_WATCH = 8;
export const MAX_GOODS = 24;
const KEY = 'lon.watch.v1';

const ok = (v) => typeof v === 'number' && Number.isFinite(v);
const rowName = (tables, kind, id) => tables?.[kind]?.rows?.find((r) => r.id === id)?.name ?? id;
const stateIdx = (env, sid) => env.store.static?.ids?.states?.indexOf(sid) ?? -1;
const goodIdx = (env, gid) => env.store.static?.ids?.goods?.indexOf(gid) ?? -1;
const nidOf = (env) => env.store?.static?.ids?.nations?.[env.me] ?? String(env.me);
const bldIdx = (env, bid) => (env.store.lists?.buildings ?? []).findIndex((b) => b.id === bid);

export const KINDS = {
  price: {
    unit: 'money',
    label: (w, env) => `${rowName(env.tables, 'goods', w.good)} in ${rowName(env.tables, 'states', w.state)}`,
    read: (w, env) => {
      const s = stateIdx(env, w.state), g = goodIdx(env, w.good), nG = env.store.static?.ids?.goods?.length ?? 0;
      const v = s >= 0 && g >= 0 ? env.snap?.arrays?.price?.[s * nG + g] : null;
      return ok(v) ? v : null;
    },
    open: (w) => ({ screen: 'market', args: { good: w.good } }),
    explain: (w) => `price:${w.state}:${w.good}`,
    icon: (w) => `g-${w.good}`,
  },
  building: {
    unit: 'money', def: { op: 'below', v: 0 }, note: 'profit a week',
    label: (w, env) => {
      const b = env.store.lists?.buildings?.[bldIdx(env, w.building)];
      return b ? `${rowName(env.tables, 'buildings', b.type)}, ${rowName(env.tables, 'states', env.store.static?.ids?.states?.[b.state])}` : String(w.building);
    },
    read: (w, env) => { const i = bldIdx(env, w.building); const v = i >= 0 ? env.snap?.arrays?.bProfit?.[i] : null; return ok(v) ? v : null; },
    open: (w) => ({ screen: 'building', args: { building: w.building } }),
    explain: (w) => `bprofit:${w.building}`,
    icon: () => 'building',
  },
  treasury: {
    unit: 'money', def: { op: 'below', v: 0 }, label: () => 'Treasury',
    read: (w, env) => { const v = env.snap?.arrays?.treasury?.[env.me]; return ok(v) ? v : null; },
    open: () => ({ screen: 'money', args: { tab: 'budget' } }), icon: () => 'treasury', explain: (w, env) => `balance:${nidOf(env)}`,
  },
  conf: {
    unit: 'num', def: { op: 'below', v: 40 }, label: () => 'Credit confidence',
    read: (w, env) => { const v = env.snap?.arrays?.conf?.[env.me]; return ok(v) ? v : null; },
    open: () => ({ screen: 'money', args: { tab: 'credit' } }), icon: () => 'gauge', explain: (w, env) => `conf:${nidOf(env)}`,
  },
};

export const sameWatch = (a, b) => a.kind === b.kind && a.good === b.good && a.state === b.state && a.building === b.building;

export function addWatch(list, w) {
  if (!KINDS[w?.kind] || list.some((x) => sameWatch(x, w))) return list;
  const cond = w.cond ?? KINDS[w.kind].def ?? null;
  const next = [...list, { ...w, cond: cond ? { ...cond } : null }], isGood = (x) => x.kind === 'price';
  const same = next.filter((x) => isGood(x) === isGood(w));
  return same.length > (isGood(w) ? MAX_GOODS : MAX_WATCH) ? next.filter((x) => x !== same[0]) : next;
}

export const dropGood = (list, gid) => list.filter((x) => !(x.kind === 'price' && x.good === gid));

export function readWatch(w, env) {
  const K = KINDS[w.kind];
  if (!K) return { label: w.kind, v: null, unit: 'num', open: null, missing: true };
  const v = K.read(w, env);
  // night 3 (bible s.0.2: a Why? trail on any watched number; s.0.4: every number has its Explain entry): the value is its ledger
  return { label: K.label(w, env), v, unit: K.unit, note: K.note ?? null, open: K.open(w, env), icon: K.icon(w), missing: v == null, explain: v == null ? null : K.explain?.(w, env) ?? null };
}

export function tripped(w, v) {
  if (!w?.cond || !ok(v) || !ok(w.cond.v)) return false;
  return w.cond.op === 'above' ? v > w.cond.v : v < w.cond.v;
}

const fmt = (v, unit) => (!ok(v) ? '—' : unit === 'money' ? money(v) : unit === 'pct' ? pct(v) : num(v, 0));

/** watchHtml(rows, { adding, open }) -> the section. rows: [{ w, r, hit, i }]; open = index of the row whose alert
 *  controls are unfolded (V3's outliner is a plain list: the alert is a bell, its setting unfolds on click). */
export function watchHtml(rows, { adding = false, open = -1 } = {}) {
  const head = `<div class="wt-h">${icon('pin', { size: 14 })}Outliner<b>${rows.length ? rows.length : ''}</b><span class="sp"></span>`
    + `<button type="button" class="wt-add" data-wt-menu title="watch the treasury or credit">+ Pin to Outliner</button></div>`;
  const menu = adding ? `<div class="wt-menu">${['treasury', 'conf'].map((k) => `<button type="button" ${attrs({ 'data-watch': JSON.stringify({ kind: k }) })}>${icon(KINDS[k].icon(), { size: 13 })}${esc(KINDS[k].label())}</button>`).join('')}`
    + `<small>${icon('info', { size: 12 })}Pin prices from a good's card and buildings from their page.</small></div>` : '';
  if (!rows.length) return head + menu + (adding ? '' : `<div class="wt-empty">${icon('pin', { size: 12 })}Pin a price or a building to follow it in the Outliner.</div>`);
  const body = rows.map(({ w, r, hit, i }) => {
    const c = w.cond;
    const bellTip = c && ok(c.v) ? `Alert when ${c.op} ${fmt(c.v, r.unit)}: click to change` : 'No alert: click to set one';
    const bell = `<button type="button" class="wt-b${c ? ' on' : ''}" data-wt-bell title="${esc(bellTip)}" aria-label="${esc(bellTip)}" aria-expanded="${open === i}">${icon('alert', { size: 12 })}</button>`;
    const ctl = open === i
      ? `<span class="wt-c"><select data-wt-op aria-label="alert when"><option value="">no alert</option><option value="above"${c?.op === 'above' ? ' selected' : ''}>alert above</option><option value="below"${c?.op === 'below' ? ' selected' : ''}>alert below</option></select>`
        + `<input type="number" data-wt-v step="any" value="${c && ok(c.v) ? esc(String(Math.round(c.v * 100) / 100)) : ''}" aria-label="alert value"${c ? '' : ' hidden'}></span>`
      : '';
    return `<div class="wt-r${hit ? ' hit' : ''}${r.missing ? ' gone' : ''}" data-wt="${i}">`
      + `<button type="button" class="wt-n" ${r.open ? attrs({ 'data-open': r.open.screen, 'data-args': JSON.stringify(r.open.args) }) : ''} title="open">${icon(r.icon, { size: 15 })}<span>${esc(r.label)}</span></button>`
      + `<span class="wt-v num${r.explain ? ' ex' : ''}"${r.explain ? ` ${attrs({ 'data-explain': r.explain, tabindex: '0' })}` : ''}>${hit ? icon('warning', { size: 12 }) : ''}${esc(fmt(r.v, r.unit))}${r.note ? `<small>${esc(r.note)}</small>` : ''}</span>`
      + bell
      + `<button type="button" class="wt-x" data-wt-x title="remove from the Outliner">${icon('close', { size: 12 })}</button>`
      + ctl + '</div>';
  }).join('');
  return head + menu + `<div class="wt-list">${body}</div>`;
}

const CSS = `
#slot-watch { border-bottom: 1px solid #6f6a55; }
#slot-watch .wt-h { display: flex; gap: 6px; align-items: center; padding: 4px 10px; font: 14px var(--serif); color: #d9d2bd;
  background: linear-gradient(180deg, #4a5a4a, #2f3a2f); border-bottom: 1px solid var(--gold-lo); }
#slot-watch .wt-h b { color: var(--gold-hi); font-weight: 600; }
#slot-watch .wt-h .sp { flex: 1; }
#slot-watch .wt-add { padding: 1px 4px; }
#slot-watch .wt-menu { display: flex; flex-wrap: wrap; gap: 4px; padding: 6px 8px; }
#slot-watch .wt-menu small { flex-basis: 100%; color: var(--dim); }
#slot-watch .wt-empty { padding: 4px 10px; color: var(--dim); font-size: 12px; }
#slot-watch .wt-list { max-height: 30vh; overflow: auto; }
#slot-watch .wt-r { display: grid; grid-template-columns: 1fr auto auto auto; gap: 2px 6px; align-items: center; padding: 3px 8px; border-bottom: 1px solid #ffffff10; font-size: 12.5px; }
#slot-watch .wt-r.hit { background: color-mix(in srgb, var(--neg) 22%, transparent); }
#slot-watch .wt-r.gone { opacity: .6; }
#slot-watch .wt-n { display: flex; gap: 4px; align-items: center; background: none; border: 0; padding: 0; color: inherit; text-align: left; min-width: 0; cursor: pointer; }
#slot-watch .wt-n span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#slot-watch .wt-v { color: var(--gold-hi); white-space: nowrap; }
#slot-watch .wt-r.hit .wt-v { color: #ffb0a0; }
#slot-watch .wt-v small { color: var(--dim); margin-left: 3px; }
#slot-watch .wt-c { grid-column: 1 / -1; display: flex; gap: 4px; }
#slot-watch .wt-c select, #slot-watch .wt-c input { font-size: 11.5px; padding: 0 2px; max-width: 110px; }
#slot-watch .wt-b, #slot-watch .wt-x { background: none; border: 0; padding: 0 2px; opacity: .55; cursor: pointer; }
#slot-watch .wt-b.on { opacity: 1; color: var(--gold-hi); }
#slot-watch .wt-r:hover .wt-b, #slot-watch .wt-r:hover .wt-x { opacity: 1; }
`;

let C = null, el = null, list = [], adding = false, openRow = -1, hits = new Set(), offs = [];

const key = () => `${KEY}:${C?.meId ?? C?.me ?? 0}`;
// night 3: the key the list was loaded under; a new game for another nation in the same page reloads it (the old
// nation's watches stayed on screen)
let loadedKey = null;
function load() { loadedKey = key(); try { list = JSON.parse(globalThis.localStorage?.getItem(loadedKey) ?? '[]') ?? []; } catch { list = []; } }
export const priceWatches = () => list.filter((w) => w.kind === 'price');
export const watchesOf = () => list;
export function setGoodCond(gid, cond) { for (const w of list) if (w.kind === 'price' && w.good === gid) w.cond = cond; save(); C?.bus?.emit('watch', {}); }
function save() { try { globalThis.localStorage?.setItem(key(), JSON.stringify(list)); } catch { /* private mode */ } }
/** isWatched(w) -> whether the Outliner holds this watch now; unwatch(w) takes it out (the right-click menu's Pin / Unpin, ui/kit/ctxmenu.js). */
export function isWatched(w) { if (C && key() !== loadedKey) load(); return list.some((x) => sameWatch(x, w)); }
export function unwatch(w) {
  if (C && key() !== loadedKey) load();
  const before = list.length; list = list.filter((x) => !sameWatch(x, w));
  if (list.length === before) return false;
  openRow = -1; save(); draw(); return true;
}

function env(snap) { return { snap: snap ?? C.store.snap, store: C.store, tables: C.tables, me: C.me }; }

function draw(snap) {
  if (!el) return;
  const e = env(snap);
  const all = list.map((w, i) => { const r = readWatch(w, e); return { w, r, hit: tripped(w, r.v), i }; });
  for (const x of all) {   // a condition that turns true: one notice; it re-arms once false again
    const k = JSON.stringify([x.w.kind, x.w.good, x.w.state, x.w.building]);
    if (x.hit && !hits.has(k)) { hits.add(k); C.bus?.emit('notice', { tone: 'bad', icon: 'warning', text: `${x.r.label}: ${fmt(x.r.v, x.r.unit)}, ${x.w.cond.op} your alert at ${fmt(x.w.cond.v, x.r.unit)}` }); }
    if (!x.hit) hits.delete(k);
  }
  const focus = document.activeElement && el.contains(document.activeElement) ? document.activeElement : null;
  if (focus && focus.matches('input, select')) return;   // do not redraw under a field the player is editing
  el.innerHTML = watchHtml(all.filter((x) => x.w.kind !== 'price'), { adding, open: openRow });   // pinned goods: the Goods section
}

export function mount(target, ctx) {
  C = ctx; el = target;
  if (!document.getElementById('watch-css')) { const s = document.createElement('style'); s.id = 'watch-css'; s.textContent = CSS; document.head.append(s); }
  load();
  const onDoc = (e) => {   // a [data-watch] button anywhere (good card, building page, the + menu here)
    const u = e.target.closest('[data-unwatch]');
    if (u) {
      e.stopPropagation();
      const g = JSON.parse(u.dataset.unwatch).good;
      list = dropGood(list, g); save(); openRow = -1;
      C.bus?.emit('notice', { tone: 'good', icon: 'pin', text: `Unpinned from the Outliner: ${rowName(C.tables, 'goods', g)}` });
      C.bus?.emit('watch', {});
      draw();
      return;
    }
    const b = e.target.closest('[data-watch]');
    if (!b) return;
    e.stopPropagation();
    const w = JSON.parse(b.dataset.watch);
    const had = list.some((x) => sameWatch(x, w));
    list = addWatch(list, w); save();
    adding = false;
    C.bus?.emit('notice', { tone: 'good', icon: 'pin', text: !had ? `Added to the Outliner: ${readWatch(w, env()).label}` : 'Already in the Outliner' });
    C.bus?.emit('watch', {});
    draw();
  };
  const onClick = (e) => {
    if (e.target.closest('[data-wt-menu]')) { adding = !adding; draw(); return; }
    const bell = e.target.closest('[data-wt-bell]');
    if (bell) { const i = Number(bell.closest('[data-wt]').dataset.wt); openRow = openRow === i ? -1 : i; draw(); return; }
    const x = e.target.closest('[data-wt-x]');
    if (x) { const i = Number(x.closest('[data-wt]').dataset.wt); list = list.filter((_, k) => k !== i); openRow = -1; save(); draw(); }
  };
  const onChange = (e) => {
    const r = e.target.closest('[data-wt]');
    if (!r) return;
    const i = Number(r.dataset.wt), w = list[i];
    if (!w) return;
    const op = r.querySelector('[data-wt-op]').value, v = Number(r.querySelector('[data-wt-v]').value);
    if (!op) w.cond = null;
    else w.cond = { op, v: Number.isFinite(v) && r.querySelector('[data-wt-v]').value !== '' ? v : (readWatch(w, env()).v ?? 0) };
    save();
    document.activeElement?.blur?.();
    draw();
  };
  document.addEventListener('click', onDoc, true);
  el.addEventListener('click', onClick);
  el.addEventListener('change', onChange);
  offs = [() => document.removeEventListener('click', onDoc, true), () => el?.removeEventListener('click', onClick), () => el?.removeEventListener('change', onChange)];
  draw();
}

export function update(snap) { if (C && key() !== loadedKey) { load(); hits.clear?.(); } draw(snap); }

export function unmount() { for (const f of offs) f(); offs = []; el = null; C = null; }
