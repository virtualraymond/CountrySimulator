// Overseas (P9 U6; specs/P9-screens.md s.8 T7): one card per overseas region (table order): what it buys and sells
// (static table labels), the live routes to and from it (snapshot trade section), and its market (price, normal,
// purse, glut, appetite) from `detail overseas` when the worker answers it; until then that block says "not yet"
// (R8). Appetite > 100% ⇒ --warn + "sagging". Emigration panel: P4 (locked). Buy-abroad actions: owed (none here).
//
// Pure parts (Node-testable): regionModel(store, tables), regionCardHtml(region, market), appetiteChip(x).

import { esc } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { value, notYet, chip, goodChip } from '../kit/chips.js';
import { pct } from '../kit/fmt.js';
import { table } from '../kit/table.js';
import { goodName, stateName, nationName } from '../kit/pricetip.js';

export const id = 'overseas';

/** appetiteChip(x) -> > 100% ⇒ warn + "sagging" (T7); else neutral with the share. */
export function appetiteChip(x) {
  if (x === undefined || x === null || !Number.isFinite(x)) return notYet();
  if (x > 1) return chip('warn', `appetite ${pct(x)}: sagging`, { icon: 'warning' });
  return `<span class="num">${icon('basket')}${esc(pct(x))}</span>`;
}

/** regionModel(store, tables) -> [{ r, rid, name, sides: { buys: [good], sells: [good] }, routes: [...] }] */
export function regionModel(store, tables) {
  const st = store.static ?? {}, regions = st.regions ?? [];
  const routes = store.snap?.trade?.routes ?? [];
  return regions.map((rid, r) => {
    const row = tables?.overseas_regions?.rows?.find((x) => x.id === rid) ?? {};
    const buys = [], sells = [];
    for (const t of row.trade ?? []) (t.side === 'buys' ? buys : sells).push(t.good);
    const end = -1 - r;
    const rs = routes.filter((x) => x.src === end || x.dst === end).map((x) => ({
      key: x.key, good: st.ids?.goods?.[x.good], out: x.dst === end, state: x.dst === end ? x.src : x.dst, nation: x.nation, flow: x.flow, landed: x.landed, blocked: x.blocked }));
    rs.sort((a, b) => (b.flow ?? 0) - (a.flow ?? 0) || String(a.key).localeCompare(String(b.key)));
    return { r, rid, name: row.name ?? rid, sea: row.sailWeeks ? Object.keys(row.sailWeeks) : [], buys, sells, routes: rs };
  });
}

/** regionCardHtml(region, market, store, tables) -> one card. market = this region's part of `detail overseas` or null. */
export function regionCardHtml(reg, market, store, tables) {
  const ids = store.static?.ids ?? {};
  const list = (gs, ic) => (gs.length ? gs.map((g) => goodChip(g, goodName(tables, g))).join(' ') : `<span>${icon(ic)}none</span>`);
  let mk;
  if (!market) mk = `<p>${notYet('overseas market (worker detail)')}</p>`;
  else {
    mk = `<div class="os-kv">${icon('coin')}<span>Purse</span>${value(market.purse, 'money', { icon: 'gold' })}</div>`
      + `<div class="os-kv">${icon('basket')}<span>Appetite</span>${appetiteChip(market.appetite)}</div>`
      + (market.goods ?? []).map((g) => `<div class="os-kv">${goodChip(g.good, goodName(tables, g.good))}<span></span>${value(g.price, 'money')} <small>normal</small> ${value(g.normal, 'money')}${g.glut > 0 ? ` ${chip('info', 'glut', { icon: 'pallet' })}` : ''}</div>`).join('');
  }
  const routes = table({ cols: [{ key: 'g', label: 'Good', icon: 'market' }, { key: 'd', label: 'Direction', icon: 'ship' }, { key: 's', label: 'Home port', icon: 'state' },
    { key: 'n', label: 'Traders', icon: 'flag' }, { key: 'f', label: 'Flow a week', icon: 'crate', num: true }],
  rows: reg.routes.slice(0, 8).map((x) => ({ key: String(x.key), cells: {
    g: goodChip(x.good, goodName(tables, x.good)),
    d: x.out ? `${icon('ship')}<b class="ar">▶</b> sold there` : `${icon('ship')}<b class="ar">◀</b> bought there`,
    s: esc(stateName(tables, ids.states?.[x.state])), n: x.nation != null ? `${icon('flag')}${esc(nationName(tables, ids.nations?.[x.nation]))}` : '',
    f: x.blocked ? chip('neg', 'blocked', { icon: 'barred-gate' }) : value(x.flow, 'qty', { icon: 'crate' }) } })), empty: 'No live routes' });
  return `<article class="os-card" data-region="${esc(reg.rid)}"><h3>${icon('overseas')}${esc(reg.name)}</h3>`
    + `<div class="os-kv">${icon('basket')}<span>Buys</span><span>${list(reg.buys, 'basket')}</span></div>`
    + `<div class="os-kv">${icon('crate')}<span>Sells</span><span>${list(reg.sells, 'crate')}</span></div>`
    + `<h4>${icon('scales')}Market there</h4>${mk}<h4>${icon('trade')}Live routes</h4>${routes}</article>`;
}

// ---------------------------------------------------------------- browser part

const CSS = `
.os-head h2 { margin: 0 0 10px; font-size: 18px; display: flex; gap: 8px; align-items: center; }
.os-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(360px, 1fr)); gap: 12px; align-items: start; }
.os-card, .os-block { background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; overflow-x: auto; }
.os-card h3, .os-block h3 { margin: 0 0 6px; font-size: 15px; display: flex; gap: 6px; align-items: center; }
.os-card h4 { margin: 8px 0 3px; font-size: 12.5px; color: var(--dim); display: flex; gap: 4px; align-items: center; }
.os-kv { display: flex; gap: 6px; align-items: center; padding: 2px 0; flex-wrap: wrap; } .os-kv > span:first-of-type { min-width: 60px; color: var(--dim); }
.os-block { margin-top: 12px; }
`;
function injectCss(key, css) {
  if (typeof document === 'undefined' || document.getElementById(key)) return;
  const st = document.createElement('style'); st.id = key; st.textContent = css; document.head.append(st);
}

let el = null, ctxR = null, market = null, marketWeek = -99, noDetail = false, busy = false;

async function fetchMarket() {
  if (!el || busy || noDetail || ctxR.store.week - marketWeek < 4) return;
  busy = true;
  try { market = await ctxR.detail('overseas'); marketWeek = ctxR.store.week; }
  catch { noDetail = true; market = null; }   // the worker does not answer it yet: "not yet" (no retries)
  finally { busy = false; }
  draw();
}

function draw() {
  if (!el || !ctxR.store.snap) return;
  const { store, tables } = ctxR;
  const regs = regionModel(store, tables);
  const byRegion = (rid) => (Array.isArray(market?.regions) ? market.regions.find((x) => x.id === rid) ?? null : null);
  el.querySelector('.os-grid').innerHTML = regs.length ? regs.map((r) => regionCardHtml(r, byRegion(r.rid), store, tables)).join('') : `<p>${icon('info')}This map has no overseas regions.</p>`;
}

export function mount(target, ctx) {
  injectCss('css-overseas', CSS);
  el = target; ctxR = ctx;
  el.innerHTML = `<section class="os" data-screen="overseas"><div class="os-head"><h2>${icon('overseas', { size: 20 })}Overseas</h2></div>
    <div class="os-grid"></div>
    <div class="os-block"><h3>${icon('migration')}Emigration</h3><p>${notYet('emigration (P4 population)')}</p></div></section>`;
  if (ctx.store.snap) { draw(); fetchMarket(); }
}

export function update(snap, ctx) {
  if (!el) return;
  ctxR = { ...ctxR, ...ctx };
  draw();
  fetchMarket();
}

export function unmount() { el = null; }
