// Market view (P9 U5; specs/P9-screens.md s.8 T5). Rows by category (goods, then services; table order); filters
// short / glut / export / import; the price column is the player's capital price with its `price:capital:g` tooltip;
// the rest are national sums over the player's own states (supply, demand, stock + store, Σ shippedIn / Out, as T5
// "Reads" says); the crane chip shows the worker's nComing ("+x% coming", red ▼ above INVEST.DEMAND_GROWTH).
// Clicking a good opens its card (ui/screens/goodcard.js). Screens read only snapshots and detail replies (R1, R2);
// missing fields show "not yet" (R8).
//
// Pure parts (Node-testable): marketModel(store, tables, me), marketHtml(model, filter, selected), keep(), FILTERS.

import { esc } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { value, notYet, goodChip } from '../kit/chips.js';
import { supplyDemand } from '../kit/bar.js';
import { ok } from '../kit/fmt.js';
import { priceCell, flagChip, comingChip, priceId, spriceId, goodName, stateName } from '../kit/pricetip.js';
import { goodCardHtml, loadGoodCard, goodCardAction } from './goodcard.js';

export const id = 'market';

export const FILTERS = Object.freeze([
  { id: 'all', label: 'All', icon: 'market' },
  { id: 'short', label: 'Short', icon: 'lid' },
  { id: 'glut', label: 'Glut', icon: 'pallet' },
  { id: 'export', label: 'Exported', icon: 'ship' },
  { id: 'import', label: 'Imported', icon: 'crate' },
]);

/** ownStates(store, me) -> state indices of the player's nation. */
export function ownStates(store, me) {
  const sn = store.static?.stateNation ?? [];
  const out = [];
  for (let s = 0; s < sn.length; s++) if (sn[s] === me) out.push(s);
  return out;
}

/** capitalOf(store, me) -> the capital state index (static.capital), else the first own state, else 0. */
export function capitalOf(store, me) {
  const c = store.static?.capital?.[me];
  if (c != null && c >= 0) return c;
  return ownStates(store, me)[0] ?? 0;
}

const sumOver = (arr, states, width, k) => {
  if (!arr) return undefined;
  let t = 0;
  for (const s of states) t += arr[s * width + k];
  return t;
};
const anyOver = (arr, states, width, k, pred) => !!arr && states.some((s) => pred(arr[s * width + k]));

/**
 * marketModel(store, tables, me) -> { cap, capId, capName, nationId, categories: [{ cat, rows }], services: [rows] }
 *   row: { gid, name, cat, price, last, band, supply, demand, stock, imports, exports, coming, short, glut, explain, service? }
 */
export function marketModel(store, tables, me) {
  const ids = store.static?.ids ?? {};
  const goods = ids.goods ?? [], services = ids.services ?? [];
  const nG = goods.length, nK = services.length;
  const own = ownStates(store, me);
  const cap = capitalOf(store, me), capId = ids.states?.[cap];
  const nationId = ids.nations?.[me];
  const A = store.snap?.arrays ?? {};
  const svcSet = new Set(services);
  const rowsById = new Map((tables?.goods?.rows ?? []).map((r) => [r.id, r]));
  const cats = [];
  const byCat = new Map();
  for (let g = 0; g < nG; g++) {
    const gid = goods[g];
    if (svcSet.has(gid)) continue;   // test maps keep the freight services in the goods table: shown under services
    const row = rowsById.get(gid);
    const cat = row?.category ?? 'goods';
    if (!byCat.has(cat)) { byCat.set(cat, []); cats.push(cat); }
    const i = cap * nG + g;
    const nc = A.nComing?.[me * nG + g];
    byCat.get(cat).push({
      gid, name: goodName(tables, gid), cat,
      price: A.price?.[i], last: A.lastPrice?.[i], band: A.band?.[i] ?? 0,
      supply: sumOver(A.supply, own, nG, g), demand: sumOver(A.demand, own, nG, g),
      stock: A.stock ? sumOver(A.stock, own, nG, g) + (A.store ? sumOver(A.store, own, nG, g) : 0) : undefined,
      imports: sumOver(A.shippedIn, own, nG, g), exports: sumOver(A.shippedOut, own, nG, g),
      coming: nc, comingExplain: nationId ? `coming:${nationId}:${gid}` : null,
      short: anyOver(A.band, own, nG, g, (b) => b > 0), glut: anyOver(A.band, own, nG, g, (b) => b < 0),
      explain: capId ? priceId(capId, gid) : null,
    });
  }
  const svc = [];
  for (let k = 0; k < nK; k++) {
    const kid = services[k], i = cap * nK + k;
    svc.push({ gid: kid, name: goodName(tables, kid), cat: 'service', service: true,
      price: A.sPrice?.[i], last: A.sLastPrice?.[i], band: A.sBand?.[i] ?? 0,
      supply: sumOver(A.sSupply, own, nK, k), demand: sumOver(A.sDemand, own, nK, k),
      short: anyOver(A.sBand, own, nK, k, (b) => b > 0), glut: anyOver(A.sBand, own, nK, k, (b) => b < 0),
      explain: capId ? spriceId(capId, kid) : null });
  }
  return { cap, capId, capName: stateName(tables, capId), nationId, categories: cats.map((c) => ({ cat: c, rows: byCat.get(c) })), services: svc };
}

/** keep(row, filter) -> whether a row passes the filter. */
export function keep(row, filter) {
  switch (filter) {
    case 'short': return row.short;
    case 'glut': return row.glut;
    case 'export': return ok(row.exports) && row.exports > 0;
    case 'import': return ok(row.imports) && row.imports > 0;
    default: return true;
  }
}

const COLS = [
  ['good', 'Good', 'market'], ['price', 'Price at capital', 'coin'], ['flag', 'Band', 'scales'], ['sd', 'Offered / wanted (nation)', 'supply'],
  ['stock', 'Stocks + stores', 'crate'], ['imports', 'Imports a week', 'crate'], ['exports', 'Exports a week', 'ship'], ['coming', 'Being built', 'crane'],
];
const NUMCOL = new Set(['stock', 'imports', 'exports']);

function goodRow(r, sel) {
  const name = goodChip(r.gid, r.name, { cat: r.cat });
  const cells = {
    good: r.service ? name : `<button type="button" class="mk-open" data-good="${esc(r.gid)}" title="open the ${esc(r.name)} card">${name}</button>`,
    price: priceCell(r.price, r.last, { explain: r.explain }),
    flag: flagChip(r.band, { service: r.service }),
    sd: supplyDemand(r.supply, r.demand),
    stock: r.service ? '' : value(r.stock, 'qty', { icon: 'crate' }),
    imports: r.service ? '' : value(r.imports, 'qty', { icon: 'crate' }),
    exports: r.service ? '' : value(r.exports, 'qty', { icon: 'ship' }),
    coming: r.service ? '' : (r.coming === undefined ? notYet() : comingChip(r.coming, { explain: r.comingExplain })),
  };
  return `<tr${r.gid === sel ? ' class="sel"' : ''} data-key="${esc(r.gid)}">${COLS.map(([k]) => `<td${NUMCOL.has(k) ? ' class="n"' : ''}>${cells[k]}</td>`).join('')}</tr>`;
}

const catHead = (cat, ic) => `<tr class="mk-cat"><th colspan="${COLS.length}" scope="rowgroup"><span class="gchip" style="--gc:var(--gc-${esc(cat)})">${icon(ic, { label: cat })}${esc(cat)}</span></th></tr>`;

/** marketHtml(model, filter, selected) -> the table (one tbody per category, then services). */
export function marketHtml(model, filter = 'all', selected = null) {
  const head = `<thead><tr>${COLS.map(([, label, ic]) => `<th scope="col">${icon(ic)}${esc(label)}</th>`).join('')}</tr></thead>`;
  let body = '', shown = 0;
  for (const { cat, rows } of model.categories) {
    const kept = rows.filter((r) => keep(r, filter));
    if (!kept.length) continue;
    shown += kept.length;
    body += `<tbody>${catHead(cat, `g-${cat}`)}${kept.map((r) => goodRow(r, selected)).join('')}</tbody>`;
  }
  const svc = model.services.filter((r) => keep(r, filter));
  if (svc.length) {
    shown += svc.length;
    body += `<tbody>${catHead('service', 'wagon')}${svc.map((r) => goodRow(r, selected)).join('')}</tbody>`;
  }
  if (!shown) body = `<tbody><tr><td colspan="${COLS.length}" class="empty-row">${icon('info')}Nothing matches this filter.</td></tr></tbody>`;
  return `<table class="kt mk">${head}${body}</table>`;
}

// ---------------------------------------------------------------- browser part

const CSS = `
.mk-wrap { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 14px; align-items: start; }
.mk-head { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; margin-bottom: 8px; }
.mk-head h2 { margin: 0; font-size: 18px; display: flex; gap: 8px; align-items: center; }
.mk-filters { display: flex; gap: 4px; flex-wrap: wrap; }
.mk-cap { color: var(--dim); display: inline-flex; gap: 4px; align-items: center; }
.mk-scroll { overflow: auto; max-height: calc(100vh - 150px); }
table.mk .mk-cat th { background: #0000002a; color: var(--ink); text-transform: capitalize; }
table.mk tr.sel td { background: #e2c27c14; }
.mk-open { background: transparent; border: none; padding: 0; }
.gcard { width: 330px; background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; }
.gcard h3 { margin: 0 0 6px; display: flex; gap: 6px; align-items: center; font-size: 16px; }
.gcard h3 .x { margin-left: auto; }
.gcard .kv { display: grid; grid-template-columns: auto 1fr; gap: 3px 10px; align-items: center; margin: 6px 0; }
.gcard .kv > span:nth-child(odd) { color: var(--dim); display: inline-flex; gap: 4px; align-items: center; }
.gcard .acts { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.gcard ol { margin: 4px 0; padding-left: 20px; } .gcard li { margin: 1px 0; }
.gcard .two { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.gcard h4 { margin: 6px 0 2px; font-size: 12.5px; color: var(--dim); display: flex; gap: 4px; align-items: center; }
.gcard .sent { color: var(--dim); font-size: 12px; }
`;
function injectCss(key, css) {
  if (typeof document === 'undefined' || document.getElementById(key)) return;
  const st = document.createElement('style'); st.id = key; st.textContent = css; document.head.append(st);
}

let el = null, ctxR = null, filter = 'all', selected = null, card = null, cardWeek = -1, cardBusy = false, sent = null;

async function refreshCard(force = false) {
  if (!el || !selected) return;
  const store = ctxR.store;
  if (cardBusy || (!force && card?.gid === selected && store.week - cardWeek < 4)) { drawCard(); return; }
  cardBusy = true;
  const gid = selected;
  try {
    const data = await loadGoodCard(ctxR, gid);
    if (gid === selected) { card = data; cardWeek = store.week; }
  } catch (e) {
    if (gid === selected) card = { gid, error: e.message };
  } finally { cardBusy = false; }
  drawCard();
}

function drawCard() {
  const box = el?.querySelector('.mk-cardbox');
  if (!box) return;
  if (!selected) { box.innerHTML = ''; return; }
  const model = marketModel(ctxR.store, ctxR.tables, ctxR.me);
  const row = model.categories.flatMap((c) => c.rows).find((r) => r.gid === selected);
  box.innerHTML = goodCardHtml({ row, model, tables: ctxR.tables, card: card?.gid === selected ? card : null, sent: sent?.gid === selected ? sent.text : null });
}

function onClick(e) {
  const f = e.target.closest('[data-filter]');
  if (f) {
    filter = f.dataset.filter;
    for (const b of el.querySelectorAll('[data-filter]')) b.classList.toggle('on', b.dataset.filter === filter);
    draw();
    return;
  }
  const a = e.target.closest('[data-act]');
  if (a) {
    goodCardAction(ctxR, a.dataset.act, { gid: a.dataset.gid, capId: a.dataset.cap }, (msg) => {
      if (msg === 'close') { selected = null; card = null; } else sent = { gid: a.dataset.gid, text: msg };
      draw(); drawCard();
    });
    return;
  }
  const g = e.target.closest('[data-good]');
  if (g && !e.target.closest('[data-explain]')) {
    selected = g.dataset.good; card = null; sent = null;
    ctxR.bus.emit('select', { type: 'good', id: selected });
    draw(); refreshCard(true);
  }
}

function draw() {
  if (!el || !ctxR.store.snap) return;
  const model = marketModel(ctxR.store, ctxR.tables, ctxR.me);
  el.querySelector('.mk-cap').innerHTML = model.capId ? `${icon('state')}prices at ${esc(model.capName)}; other columns: sums over your states` : notYet();
  el.querySelector('.mk-scroll').innerHTML = marketHtml(model, filter, selected);
}

export function mount(target, ctx) {
  injectCss('css-market', CSS);
  el = target; ctxR = ctx;
  selected = ctx.args?.good ?? null; card = null; cardWeek = -1; sent = null;
  if (ctx.args?.filter && FILTERS.some((f) => f.id === ctx.args.filter)) filter = ctx.args.filter;
  el.innerHTML = `<section class="mk-screen" data-screen="market">
    <div class="mk-head"><h2>${icon('market', { size: 20 })}Market</h2>
      <span class="mk-cap"></span>
      <span class="mk-filters" role="group" aria-label="filter">${FILTERS.map((f) => `<button type="button" data-filter="${f.id}"${f.id === filter ? ' class="on"' : ''}>${icon(f.icon)}${esc(f.label)}</button>`).join('')}</span></div>
    <div class="mk-wrap"><div class="mk-scroll"></div><div class="mk-cardbox"></div></div></section>`;
  el.addEventListener('click', onClick);
  if (selected) refreshCard(true);
}

export function update(snap, ctx) {
  if (!el) return;
  ctxR = { ...ctxR, ...ctx };
  draw();
  if (selected) refreshCard(false);
}

export function unmount() {
  el?.removeEventListener('click', onClick);
  el = null; card = null;
}
