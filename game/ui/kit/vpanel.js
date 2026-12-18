// V3 nation-panel kit (Diplomacy, Overseas, Freight, Log, Gazette): head plate with one big figure and stat tiles, word tabs,
// foldable section headers, rows that unfold on a click, sortable column strip. Pure HTML builders plus one browser binder.
// Fold, unfold, tab and sort state live in a vpState() the screen keeps across the weekly refresh.
//
//   vpTile(ic, big, label, tip, cls) · vpHead({ ic, big, label, tip }, tiles) · vpTabs(tabs, cur) · vpSec(st, id, title, ic, meta, body, tip)
//   vpStrip(scope, cols, sort, st) · vpRow(st, { id, ic, name, cols, more, tip }) · vpSorted(rows, scope, st, getters)
//   vpBind(root, st, redraw) -> unbind;  VP_CSS (injected by each screen from its own file)

import { esc } from './html.js';
import { icon } from './icons.js';
import { sortRows, nextSort, sortAttrs, sortMark } from './sort.js';

export const vpState = (tab = null) => ({ tab, shut: new Set(), open: new Set(), sort: {} });

export const vpTile = (ic, big, label, tip = '', cls = '') => `<div class="st vp-t ${cls}" title="${esc(tip)}">${ic ? icon(ic, { size: 18 }) : ''}<b>${big}</b><span>${label}</span></div>`;

/** vpHead(main, tiles) -> the plate: one big figure, then 2 to 4 small tiles. */
export function vpHead(main, tiles = []) {
  return `<div class="vp-plate"><div class="vp-big" title="${esc(main.tip ?? '')}">${main.ic ? icon(main.ic, { size: 30 }) : ''}<span><b>${main.big}</b><small>${main.label}</small></span></div>`
    + (tiles.length ? `<div class="vp-tiles vp-n${Math.min(tiles.length, 4)}">${tiles.join('')}</div>` : '') + `</div>`;
}

export const vpTabs = (tabs, cur) => `<div class="vp-tabs" role="tablist">${tabs.map((t) => `<button type="button" role="tab" class="${t.id === cur ? 'on' : ''}" data-vp-tab="${esc(t.id)}" aria-selected="${t.id === cur}"${t.tip ? ` title="${esc(t.tip)}"` : ''}>${esc(t.label)}</button>`).join('')}</div>`;

/** vpSec(st, id, title, ic, meta, body, tip) -> a foldable section; its fold state is st.shut. */
export function vpSec(st, id, title, ic, meta, body, tip = '') {
  const shut = st.shut.has(id);
  return `<section class="vp-sec${shut ? ' shut' : ''}"><button type="button" class="vp-sh" data-vp-sec="${esc(id)}" aria-expanded="${!shut}"${tip ? ` title="${esc(tip)}"` : ''}><span class="chev">${shut ? '›' : '⌄'}</span>${ic ? icon(ic, { size: 18 }) : ''}<b>${title}</b>${meta ? `<span class="vp-meta">${meta}</span>` : ''}</button>${shut ? '' : `<div class="vp-sb">${body}</div>`}</section>`;
}

/** vpStrip(scope, cols, st) -> the sortable column strip. cols: [{ key, label, tip, num }]; the first column is the name. */
export function vpStrip(scope, cols, st) {
  const sort = st.sort[scope];
  return `<div class="vp-strip" style="--vpc:${cols.length - 1}">${cols.map((c, i) => `<span class="${i ? 'vp-n' : 'vp-nm'}" ${sortAttrs(`vp:${scope}`, c.key, sort, c.tip ?? c.label)} data-num="${c.num === false ? 0 : 1}">${esc(c.label)}${sortMark(sort, c.key)}</span>`).join('')}</div>`;
}

/** vpSorted(rows, scope, st, getters) -> rows in the column order the player chose. */
export const vpSorted = (rows, scope, st, getters) => sortRows(rows, st.sort[scope], getters);

/** vpRow(st, { id, ic, name, cols, more, tip, cls }) -> a row: icon, name, number columns; a click unfolds `more`. */
export function vpRow(st, { id, ic, name, cols = [], more = '', tip = '', cls = '' }) {
  const open = st.open.has(id);
  return `<div class="vp-row${open ? ' open' : ''} ${cls}" data-row="${esc(id)}"><div class="vp-main" data-vp-row="${esc(id)}" tabindex="0" role="button" aria-expanded="${open}" style="--vpc:${cols.length}"${tip ? ` title="${esc(tip)}"` : ''}>`
    + `<span class="chev">${open ? '⌄' : '›'}</span><span class="vp-nm">${ic ? icon(ic, { size: 16 }) : ''}${name}</span>${cols.map((c) => `<span class="vp-n">${c}</span>`).join('')}</div>`
    + (open ? `<div class="vp-more">${more}</div>` : '') + `</div>`;
}

export const vpEmpty = (text) => `<p class="vp-empty">${text}</p>`;

function keepScroll(root, fn) {
  let n = root, top = null;
  while (n && n !== document.body) { if (n.scrollHeight > n.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(n).overflowY)) { top = [n, n.scrollTop]; break; } n = n.parentElement; }
  fn();
  if (top) top[0].scrollTop = top[1];
}

const SKIP = 'button,a,input,select,label,[data-open],[data-build-direct],[data-why]';

/** vpBind(root, st, redraw) -> unbind. Handles tabs, section folds, row unfolds and column sorts. */
export function vpBind(root, st, redraw) {
  const again = () => keepScroll(root, redraw);
  const click = (e) => {
    const t = e.target.closest?.('[data-vp-tab]');
    if (t) { st.tab = t.dataset.vpTab; again(); return; }
    const s = e.target.closest?.('[data-vp-sec]');
    if (s) { const k = s.dataset.vpSec; st.shut.has(k) ? st.shut.delete(k) : st.shut.add(k); again(); return; }
    const h = e.target.closest?.('[data-sort-scope^="vp:"]');
    if (h) { const sc = h.dataset.sortScope.slice(3); st.sort[sc] = nextSort(st.sort[sc], h.dataset.sort, h.dataset.num !== '0'); again(); return; }
    const r = e.target.closest?.('[data-vp-row]');
    if (r && !e.target.closest(SKIP)) { const k = r.dataset.vpRow; st.open.has(k) ? st.open.delete(k) : st.open.add(k); again(); }
  };
  const key = (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const x = e.target.closest?.('[data-vp-row],[data-sort-scope^="vp:"]');
    if (x && x === e.target) { e.preventDefault(); x.click(); }
  };
  root.addEventListener('click', click); root.addEventListener('keydown', key);
  return () => { root.removeEventListener('click', click); root.removeEventListener('keydown', key); };
}

export const VP_CSS = `
.vp-plate { margin: 4px 0 8px; } .vp-big { display: flex; gap: 10px; align-items: center; padding: 6px 10px; background: var(--row); border: 1px solid #6f603866; box-shadow: 0 2px 4px #0009; }
.vp-big .ic { color: var(--gold-hi); flex: none; } .vp-big b { display: block; font: 600 20px var(--serif, Georgia, serif); } .vp-big small { color: var(--dim); font-size: 12px; }
.vp-tiles { display: grid; gap: 6px; margin-top: 6px; grid-template-columns: repeat(3, minmax(0, 1fr)); } .vp-tiles.vp-n2 { grid-template-columns: repeat(2, minmax(0, 1fr)); } .vp-tiles.vp-n4 { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.vp-t { min-height: 52px; align-content: center; } .vp-t .ic { color: var(--gold); } .vp-t span { white-space: normal; line-height: 1.15; } .vp-t b { white-space: normal; font-size: 14px; }
.vp-tabs { display: flex; gap: 3px; margin: 8px 0; border-bottom: 2px solid var(--gold-lo); }
.vp-tabs button { flex: 1 1 auto; min-width: 0; justify-content: center; border-radius: 4px 4px 0 0; border-bottom: none; padding: 6px 3px; font: 600 12px var(--title); font-variant: small-caps; letter-spacing: 0; white-space: nowrap; background: linear-gradient(180deg, #45515a, #343d43); color: var(--dim); }
.vp-tabs button.on { background: linear-gradient(180deg, #4a5f70, #47535c); color: var(--gold-hi); border-color: var(--gold); box-shadow: inset 0 1px 0 #fff3, 0 -2px 8px #e6c66f33; }
.vp-sec { margin-bottom: 4px; min-width: 0; } .vp-sh { display: flex; width: 100%; gap: 6px; align-items: center; text-align: left; padding: 5px 8px; border-radius: 3px; min-width: 0; }
.vp-sh b { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .vp-meta { margin-left: auto; display: flex; gap: 5px; align-items: center; flex: none; font-size: 12px; color: var(--dim); }
.vp-sb { padding: 4px 0 2px; min-width: 0; } .chev { width: 10px; flex: none; color: var(--gold); font-size: 0; text-align: center; } .chev::before { content: '▸'; font: 11px/1 sans-serif; } [aria-expanded="true"] > .chev::before { content: '▾'; }   /* drawn, not typed: the serif face has no down chevron */
.vp-strip, .vp-main { display: grid; grid-template-columns: 12px minmax(0, 1fr) repeat(var(--vpc), 64px); gap: 4px; align-items: center; }
.vp-strip { grid-template-columns: minmax(0, 1fr) repeat(var(--vpc), 64px); padding: 2px 6px 2px 22px; font-size: 11px; color: var(--dim); border-bottom: 1px solid var(--line); }
.vp-strip .vp-n, .vp-main .vp-n { text-align: right; } .vp-strip > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.vp-row { border-bottom: 1px solid #00000055; min-width: 0; } .vp-main { padding: 4px 6px; cursor: pointer; font-size: 13px; } .vp-main:hover { background: #ffffff10; }
.vp-row.open > .vp-main { background: #e2c27c18; } .vp-main > span { min-width: 0; } .vp-main .vp-nm { display: flex; gap: 5px; align-items: center; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.vp-main .vp-n { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; } .vp-main .chip { font-size: 11.5px; padding: 0 4px; max-width: 100%; }
.vp-more { padding: 4px 8px 8px 18px; font-size: 12.5px; display: flex; flex-direction: column; gap: 4px; min-width: 0; } .vp-more .ig-row { margin: 2px 0; }
.vp-more button { font-size: 12px; padding: 2px 7px; } .vp-acts { display: flex; flex-wrap: wrap; gap: 4px; }
.vp-empty { color: var(--dim); font-size: 12.5px; margin: 8px 4px; } .vp-chips { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; }
.vp-kv { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; } .vp-kv > .k { color: var(--dim); min-width: 64px; }
`;

export function vpCss(id) {
  if (typeof document === 'undefined') return;
  if (!document.getElementById(id)) { const s = document.createElement('style'); s.id = id; s.textContent = VP_CSS; document.head.append(s); }
}
