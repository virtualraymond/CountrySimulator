// State view (P9 U4; specs/P9-screens.md s.8 T3): six tabs: Overview, Markets, Workforce, People and city, Buildings,
// Land and works. Reads the `state` detail (top goods, sites; re-requested once a week while open) and the C / SV / S /
// SP / B snapshot arrays. Opens on the last tab used. A foreign state is read-only (no action buttons) and shows the
// diplomacy block (P5 relations, "not yet" until P5). Actions (own states only): guarantee supply
// (`override {kind:'guarantee', state, good}`), ban export (`override {kind:'export_ban', good}`), store order
// (`set_store_order {state, good, qtyWeek}`).
//
// args: { state?: id | index (default: the player's capital), tab?: TABS id, good?: good id (Markets row to mark) }
// Pure parts (Node-testable): TABS, pickTab(args, last), stateIndex(store, args, me), stateModel(...), tabHtml(...).

import { confirmOrder } from '../kit/confirm-order.js';
import { buildingCatalogue } from './market.js';
import { buildingIcon } from './goodcard.js';
import { orderLabel } from '../orders.js';
import { esc } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { value, notYet, lockChip, chip, goodChip, bandChip } from '../kit/chips.js';
import { supplyDemand, capacityBar, pctBar } from '../kit/bar.js';
import { pct, num, ok } from '../kit/fmt.js';
import { table } from '../kit/table.js';
import { priceCell, flagChip, priceId, spriceId, goodName, stateName, nationName } from '../kit/pricetip.js';
import { registryModel, registryHtml, knownFn, ROW_CSS, injectCss as putCss } from './building.js';
import { money } from '../kit/fmt.js';
import { kHeads } from './topbar.js';
import { openDialog } from '../kit/dialog.js';
import { relChip } from './diplomacy.js';

export const id = 'state';

export const TABS = Object.freeze([
  { id: 'overview', label: 'Overview', icon: 'state' },
  { id: 'markets', label: 'Markets', icon: 'market' },
  { id: 'workforce', label: 'Workforce', icon: 'worker' },
  { id: 'people', label: 'People and city', icon: 'people' },
  { id: 'buildings', label: 'Buildings', icon: 'building' },
  { id: 'land', label: 'Land and works', icon: 'terrain' },
]);
const TAB_IDS = TABS.map((t) => t.id);

let lastTab = 'overview';   // "opens on last tab used" (T3): kept across mounts for the session

/** pickTab(args, last) -> args.tab when valid, else the last tab used, else 'overview'. */
export function pickTab(args, last) {
  if (args?.tab && TAB_IDS.includes(args.tab)) return args.tab;
  return TAB_IDS.includes(last) ? last : 'overview';
}

/** stateIndex(store, args, me) -> state index from args.state (id or index), else the player's capital. */
export function stateIndex(store, args, me) {
  const ids = store.static?.ids?.states ?? [];
  const a = args?.state;
  if (typeof a === 'number' && a >= 0 && a < ids.length) return a;
  if (typeof a === 'string') { const i = /^\d+$/.test(a) ? Number(a) : ids.indexOf(a); if (i >= 0 && i < ids.length) return i; }
  const c = store.static?.capital?.[me];
  if (c != null && c >= 0) return c;
  const sn = store.static?.stateNation ?? [];
  const own = sn.indexOf(me);
  return own >= 0 ? own : 0;
}

/** stateModel(store, tables, me, s) -> plain facts the tabs draw (no sim maths: R2). */
export function stateModel(store, tables, me, s) {
  const st = store.static ?? {}, ids = st.ids ?? {};
  const n = st.stateNation?.[s] ?? -1;
  const sid = ids.states?.[s];
  return { s, sid, name: stateName(tables, sid), n, nid: n >= 0 ? ids.nations?.[n] : null, nationName: n >= 0 ? nationName(tables, ids.nations?.[n]) : 'unclaimed',
    colour: n >= 0 ? st.nationColour?.[n] : null, own: n === me, isCapital: st.capital?.[n] === s, me, meId: ids.nations?.[me] };
}

const A_ = (store) => store.snap?.arrays ?? {};
const kv = (ic, label, html) => `<div class="sv-kv"><span>${icon(ic)}${esc(label)}</span><span>${html}</span></div>`;
/** sect(key, ic, title, body, extra) -> a collapsible section band (V3 style); closed keys kept in `shutSects`. */
const shutSects = new Set();
const sect = (key, ic, title, body, extra = '') => `<div class="sv-sect${shutSects.has(key) ? ' shut' : ''}"><button type="button" class="sect-h br-sh" data-toggle-sect="${esc(key)}" aria-expanded="${!shutSects.has(key)}"><span class="chev">${shutSects.has(key) ? '›' : '⌄'}</span>${icon(ic, { size: 16 })}${esc(title)}${extra}</button><div class="sv-in">${body}</div></div>`;

// ---------------------------------------------------------------- tabs

/**
 * stateLiving(A, s, nP) -> the state's living standard: the head-weighted mean over professions of the living-standard
 * level (pWl, 0..99; worlds without it: pLiving), or undefined. Bible s.4 Overview (night 3).
 */
export function stateLiving(A, s, nP) {
  const lv = A.pWl ?? A.pLiving, hd = A.pHead;
  if (!lv || !hd || !(nP > 0) || lv.length < (s + 1) * nP) return undefined;
  let w = 0, t = 0;
  for (let p = 0; p < nP; p++) { const h = hd[s * nP + p], v = lv[s * nP + p]; if (h > 0 && Number.isFinite(v)) { w += h; t += h * v; } }
  return w > 0 ? t / w : undefined;
}

/** joblessShare(jobless, employed) -> jobless ÷ (employed + jobless) in staff units, or undefined. */
export const joblessShare = (j, e) => (ok(j) && ok(e) && j + e > 0 ? j / (j + e) : undefined);

function overview(store, tables, m, detail) {
  const A = A_(store), s = m.s, nG = store.static.ids.goods.length;
  const ids = store.static.ids;
  const out = [];
  out.push(kv('coin', 'Pops\' cash', value(A.hhCash?.[s], 'money')));
  out.push(kv('worker', 'Unemployed', value(A.jobless?.[s], 'heads', { icon: 'worker', explain: `jobless:${m.sid}` })));
  if (A.onPlot) out.push(kv('plot', 'In Subsistence Farming (at work)', value(A.onPlot[s], 'heads', { icon: 'plot', explain: `plots:${m.sid}` })));   // P10 owner Q1
  out.push(kv('grain', 'Fed (staple filled)', value(A.fed?.[s], 'pct', { icon: 'grain', explain: `fed:${m.sid}` })));
  out.push(kv('unrest', 'Turmoil (0–100)', value(A.unrest?.[s], 'qty', { icon: 'unrest', explain: `unrest:${m.sid}` })));   // 0-100 scale, not a share
  // bible s.4 Overview: living standard and literacy (night 3)
  const nP = ids.professions?.length ?? 0, liv = stateLiving(A, s, nP);
  if (liv !== undefined) out.push(kv('level', A.pWl ? 'Standard of Living (level 0–99)' : 'Standard of Living', value(liv, 'qty', { icon: 'level', explain: `needs:${m.sid}` })));
  if (A.literacy) out.push(kv('book', 'Literacy', value(A.literacy[s], 'pct', { icon: 'book', explain: `literacy:${m.sid}` })));
  const short = [];
  for (let g = 0; g < nG; g++) if ((A.band?.[s * nG + g] ?? 0) > 0) short.push(ids.goods[g]);
  const bCount = (store.lists?.buildings ?? []).filter((b) => b.state === s).length;
  out.push(kv('building', 'Buildings', `<span class="num count">${num(bCount)}</span>`));
  out.push(kv('crane', 'Building sites', detail ? `<span class="num count">${num(detail.sites?.length ?? 0)}</span>` : `<span class="na">${icon('timer')}loading</span>`));
  out.push(kv('lid', 'Short here (at the ceiling)', short.length ? short.map((g) => `${goodChip(g, goodName(tables, g))}`).join(' ') : `<span class="num">${icon('check')}none</span>`));
  let top = `<p class="na">${icon('timer')}loading…</p>`;
  if (detail?.topGoods) {
    top = table({ cols: [{ key: 'g', label: 'Good', icon: 'market' }, { key: 'p', label: 'Price', icon: 'coin' }, { key: 'm', label: 'Made / wanted', icon: null, num: true, title: 'made here a week / wanted here a week' }],
      rows: detail.topGoods.map((x) => {
        const g = ids.goods.indexOf(x.good), i = s * nG + g;
        return { key: x.good, cells: { g: goodChip(x.good, goodName(tables, x.good)), p: priceCell(A.price?.[i], A.lastPrice?.[i], { explain: priceId(m.sid, x.good) }),
          m: `<span class="sv-mw">${value(x.made, 'qty', { icon: null })}<small>/</small>${value(x.demand, 'qty', { icon: null })}</span>` } };   // one column: the panel is narrow
      }), empty: 'No trade here yet' });
  }
  let diplo = '';
  if (!m.own) {
    const nN = store.dims?.nNations ?? 0, rel = m.n >= 0 ? A.relations?.[m.me * nN + m.n] : undefined;
    diplo = `<div class="sv-sect"><div class="sect-h">${icon('diplomacy')}Diplomacy with ${esc(m.nationName)}</div><div class="sv-in">`
      + (m.n < 0 ? `<p>${icon('info')}No nation holds this state.</p>`
        : `${kv('diplomacy', 'Relations (−100 to 100)', Number.isFinite(rel) ? relChip(rel, m.meId && m.nid ? `relations:${m.meId}:${m.nid}` : null) : notYet())}`   // night 3: was a raw "0.11"
          + `<p><button type="button" data-open="diplomacy">${icon('diplomacy')}Open Diplomacy</button></p>`) + '</div></div>';
  }
  return `<div class="sv-cols">${sect('glance', 'state', 'At a glance', out.join(''))}${sect('top', 'market', 'Largest markets here', top)}</div>${diplo}`;
}

/** yearChange(values) -> newest ÷ oldest finite positive − 1, or null (fewer than 2 points). Pure. */
export function yearChange(values) {
  const v = (values ?? []).filter((x) => Number.isFinite(x) && x > 0);
  return v.length >= 2 ? v[v.length - 1] / v[0] - 1 : null;
}

function yearChip(g) {
  const d = yearPx?.chg?.[g];
  if (d == null || Math.abs(d) < 0.005) return '';
  // night 3: "yr" was printed after 5 weeks of history; say the span until a full year is held
  const span = (yearPx.weeks ?? 52) >= 52 ? 'yr' : `${yearPx.weeks} wk`;
  return ` <small class="sv-yr" title="change over the last ${yearPx.weeks} weeks (up to a year)">${d > 0 ? '▲' : '▼'}${esc(pct(Math.abs(d)))} ${span}</small>`;
}

function markets(store, tables, m, sel) {
  const A = A_(store), s = m.s, ids = store.static.ids, nG = ids.goods.length, svc = ids.services ?? [], nK = svc.length;
  const svcSet = new Set(svc);
  const rows = [];
  const cat = buildingCatalogue(tables);
  const here = new Map();   // building type -> [building id] in this state
  for (const b of store.lists?.buildings ?? []) if (b.state === s) { const l = here.get(b.type) ?? []; l.push(b.id); here.set(b.type, l); }
  const bName = (t) => tables?.buildings?.rows?.find((r) => r.id === t)?.name ?? t;
  const ob = (screen, args, html, title, cls = 'sv-go') => `<button type="button" class="${cls}" data-open="${screen}" data-args="${esc(JSON.stringify(args))}" title="${esc(title)}">${html}</button>`;
  const goCell = (gid) => {
    const makers = (cat.output.get(gid) ?? []).filter((t) => here.has(t));
    return `<span class="sv-gos">${makers.slice(0, 3).map((t) => ob('planner', { type: t, good: gid, role: 'output', state: m.sid }, icon(buildingIcon(t), { size: 22, label: bName(t) }), `${bName(t)} here (${here.get(t).length}): open this building type`, 'sv-go bi')).join('')}`
      + ob('market', { good: gid }, icon('market', { size: 15 }), `open the ${goodName(tables, gid)} market: every producer and user`)
      + ob('trade', { tab: 'routes', good: gid }, icon('trade', { size: 15 }), `routes carrying ${goodName(tables, gid)}`)
      + ob('map', { overlay: 'prices', good: gid }, icon('map', { size: 15 }), `${goodName(tables, gid)} prices on the map`) + `</span>`;
  };
  for (let g = 0; g < nG; g++) {
    const gid = ids.goods[g];
    if (svcSet.has(gid)) continue;
    const i = s * nG + g;
    if (!((A.supply?.[i] ?? 0) + (A.demand?.[i] ?? 0) > 0) && !((A.stock?.[i] ?? 0) > 0) && gid !== sel) continue;
    rows.push({ key: gid, cls: gid === sel ? 'sel' : null, cells: {
      g: goodChip(gid, goodName(tables, gid)), p: priceCell(A.price?.[i], A.lastPrice?.[i], { explain: priceId(m.sid, gid) }) + (yearPx?.s === s ? yearChip(g) : ''),
      // night 3 (bible s.4 Markets: "local price, band word"): the column was empty unless short or glut; the band word otherwise
      // bible s.4 Markets "fill % at the ceiling": a short good says how much of what is wanted is offered (rationed)
      f: (flagChip(A.band?.[i] ?? 0) + ((A.band?.[i] ?? 0) > 0 && A.demand?.[i] > 0 && ok(A.supply?.[i]) ? ` <small class="num" title="offered ÷ wanted at the ceiling: the share of orders filled">${esc(pct(Math.min(1, A.supply[i] / A.demand[i])))} filled</small>` : ''))
        || bandOf(A.price?.[i], A.goodsLocalBase?.[i] ?? store.static?.goodsBase?.[g]), sd: supplyDemand(A.supply?.[i], A.demand?.[i]),
      st: value(A.stock?.[i], 'qty', { icon: 'crate' }), tr: value(A.store?.[i], 'qty', { icon: 'treasury' }),
      io: `${value(A.shippedIn?.[i], 'qty', { icon: 'crate' })} / ${value(A.shippedOut?.[i], 'qty', { icon: 'ship' })}`, go: goCell(gid) } });
  }
  for (let k = 0; k < nK; k++) {
    const i = s * nK + k, kid = svc[k];
    rows.push({ key: kid, cells: { g: goodChip(kid, goodName(tables, kid), { cat: 'service' }), p: priceCell(A.sPrice?.[i], A.sLastPrice?.[i], { explain: spriceId(m.sid, kid) }),
      f: flagChip(A.sBand?.[i] ?? 0, { service: true }), sd: supplyDemand(A.sSupply?.[i], A.sDemand?.[i]), st: '', tr: '', io: '' } });
  }
  return table({ cols: [{ key: 'g', label: 'Good', icon: 'market' }, { key: 'p', label: 'Price', icon: 'coin' }, { key: 'f', label: 'Band', icon: 'scales' },
    { key: 'sd', label: 'Offered / wanted', icon: 'supply' }, { key: 'st', label: 'Stock', icon: 'crate', num: true }, { key: 'tr', label: 'State store', icon: 'treasury', num: true },
    { key: 'io', label: 'In / out a week', icon: 'trade', num: true }, { key: 'go', label: 'Made here · market · routes · map', icon: 'building' }], rows, empty: 'No market in this state', cls: 'sv-mk' });
}

/** marketActionsHtml(store, tables, m, good) -> the action panel (own states) or the read-only note (foreign). */
export function marketActionsHtml(store, tables, m, good) {
  if (!m.own) return `<p class="sv-ro">${lockChip('foreign state: read-only')}</p>`;
  const ids = store.static.ids, svc = new Set(ids.services ?? []);
  const goods = ids.goods.filter((g) => !svc.has(g));
  const g = goods.includes(good) ? good : goods[0];
  return `<div class="sv-acts"><span class="sv-for">${icon(`g-${g}`, { size: 26 })}Overrides for <b>${esc(goodName(tables, g))}</b> in ${esc(m.name)}</span>
    <label>${icon('market')}Good <select data-field="good">${goods.map((x) => `<option value="${esc(x)}"${x === g ? ' selected' : ''}>${esc(goodName(tables, x))}</option>`).join('')}</select></label>
    <button type="button" data-act="guarantee">${icon('padlocked-crate')}Guarantee supply here</button>
    <button type="button" data-act="ban">${icon('crossed-export')}Ban export from ${esc(m.name)}</button>
    <button type="button" data-open="market" data-args="${esc(JSON.stringify({ good: g }))}">${icon('market')}${esc(goodName(tables, g))} market</button>
    <label>${icon('treasury')}Store order a week <input type="number" min="0" step="1" value="0" data-field="qty" aria-label="store order, units a week"></label>
    <button type="button" data-act="store">${icon('check')}Set store order</button>
    <small>${icon('info')}Click a row below to pick its good. Overrides last 26 weeks and are confirmed first; cancel them on the Trade screen. A store order of 0 removes it.</small></div>`;
}

/**
 * mixBar(parts) -> the bible s.12 per-state profession-mix bar: one segment per profession (--pf-N colour), width = share of
 * heads, labelled in its title; a legend line names the three largest. '' when no heads are known.
 */
export function mixBar(parts) {
  const ok = parts.filter((x) => Number.isFinite(x.h) && x.h > 0), tot = ok.reduce((a, x) => a + x.h, 0);
  if (!(tot > 0)) return '';
  const seg = ok.map((x) => `<span style="flex:${(x.h / tot).toFixed(4)};background:var(--pf-${x.p})" title="${esc(x.name)}: ${Math.round(100 * x.h / tot)}%"></span>`).join('');
  const top = [...ok].sort((a, b) => b.h - a.h).slice(0, 3).map((x) => `<span class="pf" style="--pf:var(--pf-${x.p})">■ ${esc(x.name)} ${Math.round(100 * x.h / tot)}%</span>`).join(' · ');
  return `<div class="sv-mix" role="img" aria-label="profession mix">${seg}</div><p class="sv-mixl">${top}</p>`;
}

function workforce(store, tables, m, d = null) {
  const A = A_(store), s = m.s, prof = store.static.ids.professions ?? [], nP = prof.length;
  const fields = ['pHead', 'pJobless', 'pWage', 'pRealWage', 'pOpen', 'pLiteracy'];
  const plots = !!A.pOnPlot, levels = !!A.pWl;   // P10: on family plots beside jobless; living-standard level 0..99
  if (!nP || fields.every((f) => !A[f])) return `<p>${notYet('workforce (P4 labour)')}</p>`;
  const rows = prof.map((pid, p) => {
    const i = s * nP + p;
    const name = tables?.professions?.rows?.find((r) => r.id === pid)?.name ?? pid;
    return { key: pid, cells: { p: `<span class="pf" style="--pf:var(--pf-${p})">${icon('worker', { label: name })}${esc(name)}</span>`,
      h: value(A.pHead?.[i], 'qty', { icon: 'people' }), j: value(A.pJobless?.[i], 'qty', { icon: 'worker', explain: `jobless:${m.sid}` }),
      pl: value(A.pOnPlot?.[i], 'qty', { icon: 'plot', explain: `plots:${m.sid}` }), lv: value(A.pWl?.[i], 'qty', { icon: 'level', explain: `needs:${m.sid}:${pid}` }),
      w: value(A.pWage?.[i], 'money', { explain: `wage:${m.sid}:${pid}` }), r: value(A.pRealWage?.[i], 'money', { explain: `realwage:${m.sid}:${pid}` }),
      o: value(A.pOpen?.[i], 'qty', { icon: 'hard-hat' }), l: value(A.pLiteracy?.[i], 'pct', { icon: 'book', explain: `literacy:${m.sid}` }) } };
  });
  // bible s.4 Workforce tab: the "short of" list (openings over jobless here) with the own state holding most of that
  // profession's jobless, and the school / trade school actions
  const sn = store.static.stateNation ?? [], own = sn[s], nS = sn.length;
  const short = [];
  for (let p = 0; p < nP; p++) {
    const open = A.pOpen?.[s * nP + p] ?? 0, jl = A.pJobless?.[s * nP + p] ?? 0;
    if (!(open - jl > 0.5)) continue;
    let best = -1, bj = 0.05;
    for (let k = 0; k < nS; k++) if (k !== s && sn[k] === own && (A.pJobless?.[k * nP + p] ?? 0) > bj) { bj = A.pJobless[k * nP + p]; best = k; }
    short.push({ p, open, jl, best, bj });
  }
  short.sort((a, b) => (b.open - b.jl) - (a.open - a.jl));
  const pname = (p) => tables?.professions?.rows?.find((r) => r.id === prof[p])?.name ?? prof[p];
  const sname = (k) => tables?.states?.rows?.[k]?.name ?? store.static.ids.states[k];
  const shortHtml = short.length && m.own ? `<div class="sect-h">${icon('worker')}Short of workers</div><ul class="sv-short">${short.slice(0, 5).map((x) => `<li class="tn-warn">${icon('worker', { size: 14 })}<span>Short of <b>${esc(kHeads(x.open - x.jl))} ${esc(pname(x.p))}</b>: ${esc(kHeads(x.open))} jobs open, ${esc(kHeads(x.jl))} unemployed here${x.best >= 0 ? `; most unemployed ${esc(pname(x.p))} in ${esc(sname(x.best))} (${esc(kHeads(x.bj))})` : ''}.</span>`
    + `<button type="button" class="lk" data-open="workforce" data-args='${esc(JSON.stringify({ prof: prof[x.p], state: m.sid }))}'>${icon('worker', { size: 13 })}Workforce</button></li>`).join('')}</ul>` : '';
  const acts = !m.own ? '' : `<p class="sv-wacts">${icon('book')}Train workers here: <button type="button" data-open="planner" data-args='${esc(JSON.stringify({ type: 'school', plan: true, state: m.sid }))}'>${icon('crane', { size: 13 })}School</button><button type="button" data-open="planner" data-args='${esc(JSON.stringify({ type: 'trade_school', plan: true, state: m.sid }))}'>${icon('crane', { size: 13 })}Trade school</button><button type="button" data-open="laws">${icon('laws', { size: 13 })}Education law</button></p>`;
  const mv = (d?.moves ?? []).filter((x) => x.amount >= 0.05 && x.from && x.to);
  const movesHtml = mv.length ? `<div class="sect-h">${icon('migration')}Latest moves between professions<small> (thousands a month, as last noted)</small></div><ul class="sv-short">${mv.slice(0, 5).map((x) => `<li>${icon('worker', { size: 14 })}<span><b class="mv">+${esc(num(x.amount, 1))}k</b> ${esc(tables?.professions?.rows?.find((r) => r.id === x.from)?.name ?? x.from)} became ${esc(tables?.professions?.rows?.find((r) => r.id === x.to)?.name ?? x.to)} a month <small>(noted week ${esc(String(x.week))})</small></span></li>`).join('')}</ul>` : '';
  return mixBar(prof.map((pid, p) => ({ p, name: tables?.professions?.rows?.find((r) => r.id === pid)?.name ?? pid, h: A.pHead?.[s * nP + p] })))
    + shortHtml + acts + movesHtml + table({ cols: [{ key: 'p', label: 'Profession', icon: 'worker' }, { key: 'h', label: 'Population', icon: 'people', num: true }, { key: 'j', label: 'Unemployed', icon: 'worker', num: true },
    ...(plots ? [{ key: 'pl', label: 'In Subsistence Farming', icon: 'plot', num: true }] : []), ...(levels ? [{ key: 'lv', label: 'Living (0-99)', icon: 'level', num: true }] : []),
    { key: 'w', label: 'Wage a week', icon: 'coin', num: true }, { key: 'r', label: 'Real wage', icon: 'coin', num: true }, { key: 'o', label: 'Vacancies', icon: 'hard-hat', num: true },
    { key: 'l', label: 'Literacy', icon: 'book', num: true }], rows });
}

const PEOPLE = [
  ['fed', 'Fed (staple filled)', 'grain', 'pct', 'fed'], ['jobless', 'Unemployed', 'worker', 'heads', 'jobless'], ['onPlot', 'In Subsistence Farming (at work)', 'plot', 'heads', 'plots'],   // night 3: heads, not bare thousands
  ['literacy', 'Literacy', 'book', 'pct', 'literacy'],
  ['disease', 'Cholera (weeks left)', 'warning', 'weeks', 'disease'], ['births', 'Births last month', 'people', 'heads', null], ['deaths', 'Deaths last month', 'people', 'heads', 'deaths'],
  ['migIn', 'Moved in last month', 'migration', 'heads', 'migration'], ['migOut', 'Moved out last month', 'migration', 'heads', 'migration'],
  ['cityShare', 'Living in towns', 'building', 'pct', null], ['rent', 'Rent (lodging price)', 'coin', 'money', 'rent'], ['housing', 'Housing places', 'state', 'heads', null],
  ['hhCash', 'Pops\' cash', 'coin', 'money', null],
];

/** ratesHtml(A, s, nP, sid) -> bible s.4 People and city "births, deaths, migration per thousand (3 bars)": last month's
 *  counts x 12 over the people, in per mille a year; bars scaled to 60 per mille. '' before the first month. Night 3. */
export function ratesHtml(A, s, nP, sid) {
  let pop = 0;
  if (A.pHead && nP) for (let p = 0; p < nP; p++) pop += A.pHead[s * nP + p] || 0;
  if (!(pop > 0) || !ok(A.births?.[s]) || !ok(A.deaths?.[s])) return '';
  if (!(A.births[s] > 0) && !(A.deaths[s] > 0)) return '';   // no month counted yet (week 1): not a real zero
  const r = (x) => (1000 * 12 * x) / pop;
  const mig = ok(A.migIn?.[s]) && ok(A.migOut?.[s]) ? r(A.migIn[s] - A.migOut[s]) : null;
  const bar = (label, ic, v, tone, ex) => {
    const w = Math.min(100, (Math.abs(v) / 60) * 100);
    return `<div class="sv-rate"><span>${icon(ic, { size: 14 })}${esc(label)}</span><i class="sv-rbar ${tone}"><b style="width:${w.toFixed(1)}%"></b></i>`
      + `<span class="num${ex ? ' ex' : ''}"${ex ? ` data-explain="${esc(ex)}" tabindex="0"` : ''}>${v > 0 && label === 'Net migration' ? '+' : v < 0 ? '−' : ''}${esc(num(Math.abs(v), 1))}‰</span></div>`;
  };
  return `<div class="sv-rates" title="a year, per 1,000 people, from last month">${bar('Births', 'people', r(A.births[s]), 'pos', null)}${bar('Deaths', 'people', r(A.deaths[s]), 'neg', `deaths:${sid}`)}`
    + `${mig == null ? '' : bar('Net migration', 'migration', mig, mig >= 0 ? 'pos' : 'neg', `migration:${sid}`)}</div>`;
}

function people(store, tables, m) {
  const A = A_(store), s = m.s;
  return ratesHtml(A, s, store.static?.ids?.professions?.length ?? 0, m.sid) + `<div class="sv-in">${PEOPLE.map(([f, label, ic, unit, ex]) => kv(ic, label, value(A[f]?.[s], unit, { icon: unit === 'money' ? 'coin' : ic, explain: ex ? `${ex}:${m.sid}` : null }))).join('')}</div>`;
}

/** statusChips(i, A) -> closed / mothballed / idle (warn + timer, decay explain) / short of inputs (B arrays). */
/** bandOf(price, base) -> the price band chip (cheap … dear) from price ÷ base; '' when either is missing. Night 3. */
const ordinal = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
export const bandOf = (price, base) => (ok(price) && ok(base) && base > 0 ? bandChip(price / base) : '');

export function statusChips(A, i, bid) {
  if (A.bClosed?.[i]) return chip('neg', 'closed', { icon: 'cross' });
  const out = [];
  if (A.bMothballed?.[i]) out.push(chip('info', 'mothballed', { icon: 'gear-idle' }));
  const run = A.bRun?.[i];
  if (ok(run) && run < 1 && (A.bBuilt?.[i] ?? 0) > 0) out.push(chip('warn', `idle ${pct(1 - run)}`, { icon: 'timer', explain: `decay:${bid}` }));
  if (A.bShort?.[i]) out.push(chip('warn', 'short of inputs', { icon: 'gear-short', explain: `buse:${bid}` }));
  return out.join(' ') || chip('pos', 'running', { icon: 'gear-run' });
}

/** buildingsUi: open type rows, shut sectors and filters of the Buildings tab (kept for the session). */
export const buildingsUi = { open: new Set(), shut: new Set(), sector: 'all', status: 'all' };

function buildings(store, tables, m) {
  const model = registryModel(store, tables, m.me, { state: m.s, sector: buildingsUi.sector, status: buildingsUi.status });
  return registryHtml(model, { ...buildingsUi, state: m.s, known: knownFn(store, m.me) });
}

function land(store, tables, m, detail) {
  const A = A_(store);
  const row = tables?.states?.rows?.find((r) => r.id === m.sid) ?? {};
  const allowed = Array.isArray(row.allowed) ? row.allowed : [];
  // night 3: deposits are [{ good, known, total, kind, reserve }] (the map rows); the old object read printed "0". Only the
  // known levels show: a deposit with known 0 is hidden until surveyed (bible s.3.1 Resources "where hidden").
  const depList = Array.isArray(row.deposits) ? row.deposits.filter((d) => d && d.known > 0)
    : row.deposits && typeof row.deposits === 'object' ? Object.keys(row.deposits).filter((k) => row.deposits[k]).map((k) => ({ good: k, known: null })) : [];
  let sites = `<p class="na">${icon('timer')}loading…</p>`;
  if (detail?.sites) {
    sites = table({ cols: [{ key: 't', label: 'Project', icon: 'crane' }, { key: 'z', label: 'Size', icon: 'gear-run', num: true }, { key: 'f', label: 'Work done', icon: 'hard-hat' },
      { key: 'w', label: 'Build time', icon: 'timer', num: true }, { key: 's', label: 'Status', icon: 'info' }],
    rows: [...detail.sites.map((x) => ({ key: String(x.id), cells: {
      t: `${icon(`b-${x.type}`, { label: x.type })}${esc(tables?.buildings?.rows?.find((r) => r.id === x.type)?.name ?? x.type)}`,
      z: value(x.size, 'qty', { icon: 'gear-run' }), f: `${pctBar(x.frac)} ${value(x.frac, 'pct', { icon: 'hard-hat' })}`,
      w: value(x.weeks, 'weeks'), s: x.stall > 0 ? chip('warn', `stalled ${num(x.stall)} wk`, { icon: 'timer' }) : chip('pos', 'building', { icon: 'crane' }) } })),
    // night 3: projects still waiting in the State works queue (no site yet)
    ...(detail.queued ?? []).map((x) => ({ key: String(x.id), cells: {
      t: `${icon(`b-${x.type}`, { label: x.type })}${esc(tables?.buildings?.rows?.find((r) => r.id === x.type)?.name ?? x.type)}`,
      z: value(x.size, 'qty', { icon: 'gear-run' }), f: '', w: '',
      s: chip('warn', `queued, ${ordinal(x.place)} for State works money`, { icon: 'timer' }) } }))],
    empty: 'Nothing being built here' });
  }
  const nW = A.works ? A.works[m.n] : undefined;
  const works = m.n < 0 ? '' : nW === undefined ? notYet('works programme (P5)') : nW ? chip('info', 'works programme on', { icon: 'shovel-rail' }) : `<span class="num">${icon('shovel-rail')}off</span>`;
  return `<div class="sv-cols"><div class="sv-sect"><div class="sect-h">${icon('terrain')}Land</div><div class="sv-in">`
    + kv('terrain', 'Terrain', row.terrain ? `<span>${esc(row.terrain)}</span>` : notYet())
    + landFactsHtml(row, detail?.harvest ?? null)
    + kv('g-raw', 'Deposits', depList.length ? depList.map((d) => `${goodChip(d.good, goodName(tables, d.good))}${d.known != null ? ` <small>${esc(num(d.known, 0))} level${d.known === 1 ? '' : 's'} known</small>` : ''}`).join(' ') : `<span>${icon('info')}none known</span>`)
    + kv('building', 'Only here', allowed.length ? allowed.map((b) => `${icon(`b-${b}`, { label: b })}${esc(b)}`).join(', ') : `<span>${icon('info')}none</span>`)
    + kv('shovel-rail', 'Public works', works)
    + landLevelsHtml(store, tables, m, A)
    + `</div></div>${sect('sites', 'crane', 'Being built', sites, detail?.sites ? `<small>${num(detail.sites.length + (detail.queued?.length ?? 0))}</small>` : '')}</div>`;
}

// night 3: bible s.4 Land tab "fertility 0.7–1.3×, climate, harvest ×": the map row's climate, fertility and risks, and
// this year's harvest from the state detail. Pure.
const OUTLOOK = { '-1': ['neg', 'poor outlook', 'down-arrow'], 0: ['neutral', 'fair outlook', 'info'], 1: ['pos', 'good outlook', 'up-arrow'] };
const DISASTER = ['', 'flood', 'drought', 'frost'];
const RISK_WORD = ['', 'some', 'high'];
/**
 * landLevelsHtml(store, tables, m, A) -> bible s.4 Land and works: farm levels by owner (family plots are the Cottagers';
 * the other farms the private owners') and the transport works built here (railway, port, wagon yard levels). Levees,
 * irrigation and canals are not building types in this build, so they are not listed.
 */
export function landLevelsHtml(store, tables, m, A) {
  const s = store.static?.ids?.states?.indexOf(m.sid) ?? -1, list = store.lists?.buildings ?? [];
  if (s < 0 || !A.bBuilt) return '';
  const rows = tables?.buildings?.rows ?? [], rowOf = (t) => rows.find((r) => r.id === t);
  let farms = 0, plots = 0;
  const transport = [];
  list.forEach((b, i) => {
    if (b.state !== s) return;
    const lv = (b.type === 'plots' || b.plot ? A.bBuilt[i] : A.bLevels?.[i] || A.bBuilt[i]) ?? 0, r = rowOf(b.type);
    if (b.type === 'plots' || b.plot) { plots += lv; return; }
    if (r?.group?.startsWith('Land')) farms += lv;
    else if (r?.group === 'Transport' && lv > 0) transport.push({ type: b.type, name: r.name ?? b.type, lv, run: A.bRun?.[i] });
  });
  const lv = (x) => `${esc(num(x, x < 10 ? 1 : 0))} level${Math.abs(x - 1) < 1e-9 ? '' : 's'}`;
  return kv('plot', 'Farm levels', `<span title="subsistence farming is worked by Peasants; the other farms, plantations, timber camps and fisheries are the private owners' (Aristocrats and Capitalists) or the state's">private ${lv(farms)} · subsistence farming ${lv(plots)}</span>`)
    + kv('rail', 'Transport works', transport.length ? transport.map((x) => `${icon(`b-${x.type}`, { label: x.name })}${esc(x.name)} <b>${esc(num(x.lv, x.lv < 0.1 ? 2 : 1))}</b>${ok(x.run) && x.run < 0.995 ? ` <small class="tn tn-warn">${esc(pct(1 - x.run))} idle</small>` : ''}`).join(' · ') : `<span>${icon('info')}none built</span>`);
}

export function landFactsHtml(row = {}, harvest = null) {
  const x = (v) => `×${num(v, 2)}`;
  const toned = (v, lo = 0.95, hi = 1.05) => (v < lo ? chip('neg', x(v), { icon: 'down-arrow' }) : v > hi ? chip('pos', x(v), { icon: 'up-arrow' }) : `<span class="num">${esc(x(v))}</span>`);
  const risks = row.risks && typeof row.risks === 'object' ? Object.entries(row.risks).filter(([, k]) => k > 0) : [];
  let hv;
  if (!harvest) hv = notYet('harvest');
  else if (!(harvest.year >= 0)) hv = `<span>${icon('calendar')}first drawn in April</span>`;
  else {
    const o = OUTLOOK[harvest.outlook] ?? OUTLOOK[0];
    hv = `${toned(harvest.q)} ${chip(o[0], o[1], { icon: o[2] })}${harvest.disaster > 0 ? ` ${chip('neg', DISASTER[harvest.disaster] ?? 'disaster', { icon: 'warning' })}` : ''}`;
  }
  return kv('sun', 'Climate', row.climate ? `<span>${esc(row.climate)}</span>` : notYet())
    + kv('grain', 'Fertility (farm output)', Number.isFinite(row.fertility) ? toned(row.fertility) : notYet())
    + kv('grain', `Harvest${harvest?.year >= 0 ? ` ${harvest.year}` : ''}`, hv)
    + kv('warning', 'Weather risks', risks.length ? risks.map(([k, v]) => chip(v > 1 ? 'warn' : 'neutral', `${k}: ${RISK_WORD[v] ?? v}`, { icon: 'warning' })).join(' ') : `<span>${icon('check')}none</span>`);
}

/** tabHtml(tab, store, tables, m, detail, good) -> the body of one tab. */
export function tabHtml(tab, store, tables, m, detail = null, good = null) {
  switch (tab) {
    case 'markets': return markets(store, tables, m, good);
    case 'workforce': return workforce(store, tables, m, detail);
    case 'people': return people(store, tables, m);
    case 'buildings': return buildings(store, tables, m);
    case 'land': return land(store, tables, m, detail);
    default: return overview(store, tables, m, detail);
  }
}

/** headHtml(m, store) -> state banner (name, capital crown, owner nation swatch + flag, own / foreign chip) and, with
 *  the store, the summary strip: people, employed, jobless, output a week (Σ building revenue), building profit, fed, unrest. */
const CLAIM_NO = { capital: 'their capital cannot be claimed', last_state: 'their last state cannot be claimed', pending: 'you already have a claim pending',
  cooldown: 'one claim a year', politics: 'diplomacy is not running' };
/**
 * foreignDiploHtml(m, ci) -> bible s.4 foreign-state diplomacy block: claim strength (your power ÷ theirs, bar 2×) with a
 * Press button, or "Must border your nation" behind a lock. ci = { d: claims detail, row: this state's row | null }. Pure.
 */
export function foreignDiploHtml(m, ci) {
  if (!ci) return '';
  const head = `<div class="sv-dip">${icon('flag')}<b>Claim</b> `;
  if (!ci.row) return `${head}${lockChip('Must border your nation')}</div>`;
  const r = ci.row, ok2 = Number.isFinite(r.ratio) && r.ratio >= ci.d.bar;
  const strength = `<span class="tn ${ok2 ? 'tn-pos' : 'tn-neg'}" title="your claim power ÷ theirs (with allies and guarantors); ${esc(String(ci.d.bar))}× or more takes it">strength ${Number.isFinite(r.ratio) ? esc(num(r.ratio, 2)) + '×' : '—'}</span>`;
  return `${head}${strength} ${r.code ? lockChip(CLAIM_NO[r.code] ?? r.code) : `<button type="button" data-claim="${esc(r.state)}">${icon('flag')}Press claim${ok2 ? '' : ' (will fail)'}</button>`}</div>`;
}

export function headHtml(m, store = null) {
  const top = `<div class="sv-ban"><span class="sv-crest" style="--nc:${esc(m.colour ?? 'var(--line)')}">${icon(m.isCapital ? 'crown' : 'state', { size: 26, label: m.isCapital ? 'capital' : 'state' })}</span>`
    + `<div class="sv-bt"><h2>${esc(m.name)}${m.isCapital ? ` ${icon('crown', { label: 'capital' })}` : ''}</h2>`
    + `<span class="sv-nat"><i class="sw" style="background:${esc(m.colour ?? 'var(--line)')}"></i>${icon('flag')}${esc(m.nationName)}</span></div>`
    + (m.own ? `<span class="chip tn tn-neutral">${icon('check')}your state</span>` : lockChip('foreign: read-only')) + '</div>';
  if (!store?.snap) return top;
  return top + summaryHtml(store, m);
}

/** summaryHtml(store, m) -> the strip of round-medal figures under the banner. */
export function summaryHtml(store, m) {
  const A = A_(store), s = m.s, nP = store.static?.ids?.professions?.length ?? 0;
  let people;
  if (A.pHead && nP && A.pHead.length >= (s + 1) * nP) { people = 0; for (let p = 0; p < nP; p++) people += A.pHead[s * nP + p]; }
  let emp = 0, rev = 0, prof = 0, nb = 0, any = false;
  (store.lists?.buildings ?? []).forEach((b, i) => {
    if (b.state !== s) return;
    nb++;
    if (ok(A.bEmp?.[i])) { emp += A.bEmp[i]; any = true; }
    if (ok(A.bRevenue?.[i])) rev += A.bRevenue[i];
    if (ok(A.bProfit?.[i])) prof += A.bProfit[i];
  });
  // night 3: the two danger figures carry a tone and a word (they were plain even at "unrest 100", "fed 61%")
  // night 3: "15% hungry / fed" read oddly; a state in famine (snapshot famineS, share of its people) says so
  const famS = A.famineS?.[s];
  const fedTone = (f) => (!ok(f) ? {} : f < 0.8 ? { tone: 'neg', word: famS > 0.005 ? `famine (${pct(famS)} of people in it)` : 'under the famine line' } : f < 0.95 ? { tone: 'warn', word: 'short' } : {});
  const unrestTone = (u) => (!ok(u) ? {} : u >= 60 ? { tone: 'neg', word: 'high' } : u >= 35 ? { tone: 'warn', word: 'uneasy' } : {});
  const cell = (ic, label, html) => `<div class="sv-fig"><span class="medal">${icon(ic, { size: 20 })}</span><div><b>${html}</b><small>${esc(label)}</small></div></div>`;
  return `<div class="sv-sum">`
    + cell('people', 'people', ok(people) ? `<span class="num ex" data-explain="pop:${esc(m.sid)}" tabindex="0">${esc(num(people, people < 10 ? 1 : 0))}k</span>` : notYet())
    + cell('worker', 'staff in buildings', any ? `<span class="num" data-explain="jobless:${esc(m.sid)}">${esc(kHeads(emp))}</span>` : notYet())
    + cell('hard-hat', (() => { const sh = any ? joblessShare(A.jobless?.[s], emp) : undefined; return sh !== undefined ? `unemployed (${pct(sh)} of workers)` : 'unemployed'; })(),
      ok(A.jobless?.[s]) ? `<span class="num ex" data-explain="jobless:${esc(m.sid)}" tabindex="0">${esc(kHeads(A.jobless[s]))}</span>` : notYet())   // night 3: was a bare "0.70"
    + cell('gdp', 'output a week', `<span class="num ex" data-explain="output:${esc(m.sid)}" tabindex="0">${esc(money(rev))}</span>`)
    + cell('coin', `profit of ${nb} buildings`, `<span class="num ex ${prof < 0 ? 'pf-neg' : 'pf-pos'}" data-explain="sprofit:${esc(m.sid)}" tabindex="0">${prof < 0 ? '▼' : ''}${esc(money(prof))}</span>`)
    + cell('grain', 'fed', value(A.fed?.[s], 'pct', { icon: null, explain: `fed:${m.sid}`, ...fedTone(A.fed?.[s]) }))
    + cell('unrest', 'turmoil (0-100)', value(A.unrest?.[s], 'qty', { icon: null, explain: `unrest:${m.sid}`, ...unrestTone(A.unrest?.[s]) }))
    + `</div>`;
}

// ---------------------------------------------------------------- browser part

const CSS = `
.sv-yr { display: block; opacity: .75; font-size: 11px; }
.sv-dip { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin: 6px 10px; padding: 6px 10px; border: 1px solid var(--line); border-radius: 6px; background: #0003; }
.sv-ban { display: flex; gap: 12px; align-items: center; padding: 8px 10px; background: var(--noise), var(--damask), linear-gradient(180deg, #34506a, #3d464f);
  border: 1px solid var(--gold-lo); box-shadow: inset 0 1px 0 #f6e3a633, inset 0 -8px 14px #0006; }
.sv-crest { display: grid; place-items: center; width: 46px; height: 46px; border-radius: 50%; color: #f6e3a6;
  background: radial-gradient(circle at 50% 35%, color-mix(in srgb, var(--nc) 70%, #fff 10%), color-mix(in srgb, var(--nc) 55%, #000)); border: 2px solid var(--gold); box-shadow: 0 0 0 1px #000, inset 0 2px 3px #fff4; }
.sv-bt { flex: 1; min-width: 0; }
.sv-bt h2 { margin: 0; font-size: 22px; display: flex; gap: 8px; align-items: center; color: #f4ecd6; text-shadow: 0 2px 2px #000; }
.sv-nat { display: inline-flex; gap: 5px; align-items: center; color: var(--dim); }
.sv-nat .sw { width: 14px; height: 10px; border-radius: 1px; display: inline-block; border: 1px solid #000; }
.sv-sum { display: grid; grid-template-columns: repeat(auto-fit, minmax(118px, 1fr)); gap: 0; background: var(--row); border: 1px solid #6f603866; border-top: none; box-shadow: 0 2px 4px #0009; }
.sv-fig { display: flex; gap: 7px; align-items: center; padding: 6px 8px; border-right: 1px solid #00000066; }
.sv-fig .medal { width: 32px; height: 32px; color: var(--gold-hi); }
.sv-fig b { display: block; font: 600 15px var(--serif); }
.sv-fig small { color: var(--dim); font-size: 11px; }
.sv-tabs { display: flex; gap: 3px; margin: 10px 0 8px; border-bottom: 2px solid var(--gold-lo); }
.sv-tabs button { flex: 1; justify-content: center; border-radius: 4px 4px 0 0; border-bottom: none; padding: 6px 4px; font: 600 13px var(--title); font-variant: small-caps; letter-spacing: .03em;
  background: linear-gradient(180deg, #45515a, #343d43); color: var(--dim); }
.sv-tabs button.on { background: linear-gradient(180deg, #4a5f70, #47535c); color: var(--gold-hi); border-color: var(--gold); box-shadow: inset 0 1px 0 #fff3, 0 -2px 8px #e6c66f33; }
.sv-cols { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 0 12px; align-items: start; }
.sv-cols .kt th { white-space: normal; } .sv-cols .kt th, .sv-cols .kt td { padding-left: 5px; padding-right: 5px; } .sv-cols .kt .dl { display: block; font-size: 11.5px; }
.sv-mw { white-space: nowrap; } .sv-mw small { margin: 0 3px; opacity: .6; }
.sv-rates { display: grid; gap: 4px; margin: 0 0 10px; }
.sv-rate { display: grid; grid-template-columns: 150px 1fr 70px; gap: 8px; align-items: center; }
.sv-rate > span:first-child { display: flex; gap: 6px; align-items: center; }
.sv-rbar { display: block; height: 8px; border-radius: 4px; background: var(--line); overflow: hidden; }
.sv-rbar b { display: block; height: 100%; } .sv-rbar.pos b { background: var(--pos); } .sv-rbar.neg b { background: var(--neg); }
.sv-rate .num { text-align: right; }
.sv-sect { margin-bottom: 4px; min-width: 0; }
.sv-sect .sect-h { margin: 6px 0 4px; }
.sv-sect.shut > .sv-in { display: none; }
.sv-in { padding: 0 2px; overflow-x: auto; }
.sv-kv { display: flex; gap: 10px; justify-content: space-between; align-items: center; padding: 4px 8px; margin-bottom: 2px; flex-wrap: wrap; background: var(--row); box-shadow: inset 0 1px 0 #ffffff10, 0 1px 2px #0007; }
.sv-kv > span:first-child { color: var(--dim); display: inline-flex; gap: 5px; align-items: center; }
.sv-acts { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin: 6px 0 10px; padding: 8px 10px; background: var(--row); border: 1px solid #6f603866; }
.sv-acts label { display: inline-flex; gap: 5px; align-items: center; }
table.sv-mk tbody tr[data-key] { cursor: pointer; }
/* night 3: at 1280 px this table ran 177 px past its scroller; headers and the link cell wrap, the links in two rows */
table.sv-mk th { white-space: normal; } table.sv-mk td:last-child { white-space: normal; } table.sv-mk .sv-gos { flex-wrap: wrap; max-width: 120px; }
table.sv-mk td:nth-child(7) { white-space: normal; }
.sv-mix { display: flex; height: 12px; margin: 4px 0 2px; border-radius: 2px; overflow: hidden; border: 1px solid #00000055; } .sv-mix span { min-width: 1px; }
.sv-mixl { margin: 0 0 6px; font-size: 12px; } .sv-mixl .pf { color: var(--pf); }
.sv-short { list-style: none; padding: 0; margin: 2px 0 6px; display: grid; gap: 3px; font-size: 12.5px; } .sv-short li { display: flex; gap: 6px; align-items: baseline; } .sv-short b { color: var(--warn); } .sv-short b.mv { color: var(--gold-hi); } .sv-wacts { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; font-size: 12.5px; }
.sv-gos { display: inline-flex; gap: 3px; align-items: center; } .sv-go { padding: 1px 4px; min-height: 0; background: none; box-shadow: none; border-color: #6f603866; } .sv-go:hover:not([disabled]) { border-color: var(--gold-hi); background: #ffffff10; } .sv-go.bi { padding: 0 2px; border-radius: 50%; } table.sv-mk tbody tr.sel { box-shadow: inset 0 0 0 1px var(--gold); background: var(--row-hi); }
.sv-for { display: inline-flex; gap: 6px; align-items: center; margin-right: 8px; } .sv-for b { color: var(--gold-hi); }
.sv-acts input { width: 80px; } .sv-acts select, .sv-acts input { background: #101a21; color: var(--ink); border: 1px solid var(--gold-lo); border-radius: 3px; padding: 3px 5px; }
.sv-acts small { color: var(--dim); display: inline-flex; gap: 4px; align-items: center; }
.sv-sent { color: var(--dim); display: inline-flex; gap: 4px; align-items: center; }
.sv-body { overflow-x: auto; }
table.kt tr.sel td { background: #e2c27c14; }
.pf { display: inline-flex; gap: 4px; align-items: center; border-left: 3px solid var(--pf); padding-left: 4px; }
`;
function injectCss(key, css) {
  if (typeof document === 'undefined' || document.getElementById(key)) return;
  const st = document.createElement('style'); st.id = key; st.textContent = css; document.head.append(st);
}

let el = null, ctxR = null, tab = 'overview', s = 0, good = null, detail = null, detailWeek = -1, busy = false, sent = '';
let claimInfo = null;
/** Price change over the weeks held (up to 52) per good of the state shown: { s, weeks, chg: [] } (bible s.4 Markets "▲▼ % a year"). */
let yearPx = null;   // foreign state: the claims detail row for it ({ d, row }) — bible s.4 diplomacy block

async function fetchDetail(force = false) {
  if (!el || busy) return;
  const store = ctxR.store;
  if (!force && detail?.index === s && detailWeek === store.week) return;
  busy = true;
  const want = s;
  try {
    const d = await ctxR.detail('state', store.static.ids.states[want]);
    if (want === s) { detail = d; detailWeek = store.week; }
    const nG = store.static.ids.goods.length;
    const ser = await ctxR.detail('series', null, { field: 'price', indices: Array.from({ length: nG }, (_, g) => want * nG + g), weeks: 52 }).catch(() => null);
    if (want === s) yearPx = ser?.values ? { s: want, weeks: ser.values[0]?.length ?? 0, chg: ser.values.map((v) => yearChange(v)) } : null;
    const m = stateModel(store, ctxR.tables, ctxR.me, want);
    if (!m.own && m.nid) {
      const c = await ctxR.detail('claims', null, { holder: m.nid }).catch(() => null);
      if (want === s) claimInfo = c ? { s: want, d: c, row: (c.states ?? []).find((x) => x.state === m.sid) ?? null } : null;
    } else claimInfo = null;
  } catch (e) {
    if (want === s) detail = { index: s, error: e.message, sites: [], topGoods: [] };
  } finally { busy = false; }
  drawBody();
}

function model() { return stateModel(ctxR.store, ctxR.tables, ctxR.me, s); }

function drawBody() {
  if (!el || !ctxR.store.snap) return;
  const m = model();
  el.querySelector('.sv-head').innerHTML = headHtml(m, ctxR.store) + (m.own ? '' : foreignDiploHtml(m, claimInfo?.s === s ? claimInfo : null));
  el.querySelector('.sv-body').innerHTML = tabHtml(tab, ctxR.store, ctxR.tables, m, detail?.index === s ? detail : null, good);
}

function drawTab() {
  for (const b of el.querySelectorAll('[data-tab]')) b.classList.toggle('on', b.dataset.tab === tab);
  const m = model();
  if (tab === 'markets' && !good) { const svc = new Set(ctxR.store.static.ids.services ?? []); good = ctxR.store.static.ids.goods.find((x) => !svc.has(x)) ?? null; }   // row mark and actions agree from the start
  el.querySelector('.sv-acts-box').innerHTML = tab === 'markets' ? marketActionsHtml(ctxR.store, ctxR.tables, m, good) + (sent ? `<p class="sv-sent">${icon('check')}${esc(sent)}</p>` : '') : '';
  drawBody();
}

function onChange(e) {
  if (!e.target.matches?.('[data-field="good"]')) return;
  good = e.target.value; sent = ''; drawTab();   // every control and the marked row follow the chosen good
}

function onClick(e) {
  const row = tab === 'markets' && e.target.closest('table.sv-mk tr[data-key]');
  if (row && !e.target.closest('[data-open], [data-explain], a, button')) {
    const g = row.dataset.key, svc = new Set(ctxR.store.static.ids.services ?? []);
    if (!svc.has(g)) { good = g; sent = ''; drawTab(); }
    return;
  }
  const t = e.target.closest('[data-tab]');
  if (t) { tab = lastTab = t.dataset.tab; sent = ''; ctxR.bus.emit('open', { screen: 'state', tab }); drawTab(); return; }
  const ob = e.target.closest('[data-open-building]');
  if (ob) { ctxR.open('building', { building: ob.dataset.openBuilding }); return; }
  const tt = e.target.closest('[data-toggle-type]');
  if (tt) { const k = tt.dataset.toggleType, o = buildingsUi.open; if (o.has(k)) o.delete(k); else o.add(k); drawBody(); return; }
  const ts = e.target.closest('[data-toggle-sect]');
  if (ts) { const k = ts.dataset.toggleSect, set = tab === 'buildings' ? buildingsUi.shut : shutSects; if (set.has(k)) set.delete(k); else set.add(k); drawBody(); return; }
  const fs = e.target.closest('[data-f-sector]');
  if (fs) { buildingsUi.sector = fs.dataset.fSector; drawBody(); return; }
  const fst = e.target.closest('[data-f-status]');
  if (fst) { buildingsUi.status = fst.dataset.fStatus; drawBody(); return; }
  const cl = e.target.closest('[data-claim]');
  if (cl) {
    const st = cl.dataset.claim, mm = model();
    openDialog({ title: `Claim ${mm.name}`, icon: 'flag',
      body: `<p>Press a claim on <b>${esc(mm.name)}</b> (${esc(mm.nationName)})? It is judged at the month end: it passes only if your power is at least ${esc(String(claimInfo?.d?.bar ?? 2))}× theirs. Either way relations with them fall by 25 for 5 years, and you cannot claim again for a year.</p>`,
      actions: [{ label: 'Press claim', icon: 'flag', kind: 'neg', onClick: () => { ctxR.send({ kind: 'press_claim', args: { state: st } }); setTimeout(() => fetchDetail(true), 300); } },
        { label: 'Not now', icon: 'close' }] });
    return;
  }
  const a = e.target.closest('[data-act]');
  if (!a) return;
  const m = model();
  if (!m.own) return;   // foreign: read-only (buttons are not drawn; guard anyway)
  const g = el.querySelector('[data-field="good"]')?.value;
  if (!g) return;
  good = g;
  if (a.dataset.act === 'guarantee' || a.dataset.act === 'ban') {
    const args = a.dataset.act === 'guarantee' ? { kind: 'guarantee', state: m.sid, good: g, weeks: 26 } : { kind: 'export_ban', state: m.sid, good: g, weeks: 26 };
    confirmOrder(ctxR, args).then((ok) => {
      if (!ok || !el) return;
      ctxR.send({ kind: 'override', args });
      sent = `Submitted: ${orderLabel({ kind: 'override', args }, ctxR.tables)} for 26 weeks. It takes effect when the next week runs.`;
      drawTab();
    });
    return;
  }
  if (a.dataset.act === 'store') {
    const q = Number(el.querySelector('[data-field="qty"]')?.value);
    if (!(q >= 0) || !Number.isFinite(q)) return;
    ctxR.send({ kind: 'set_store_order', args: { state: m.sid, good: g, qtyWeek: q } });
    sent = q > 0 ? `Submitted: store ${num(q)} ${goodName(ctxR.tables, g)} a week in ${m.name}.` : `Submitted: remove the store order for ${goodName(ctxR.tables, g)} in ${m.name}.`;
  }
  drawTab();
}

export function captureVisit() {
  return { tab, good, s, bOpen: [...buildingsUi.open], bShut: [...buildingsUi.shut], sector: buildingsUi.sector, status: buildingsUi.status, shut: [...shutSects] };
}
export function restoreVisit(v) {
  if (!v) return;
  tab = lastTab = v.tab ?? tab; good = v.good ?? good;
  buildingsUi.open = new Set(v.bOpen ?? []); buildingsUi.shut = new Set(v.bShut ?? []);
  if (v.sector) buildingsUi.sector = v.sector; if (v.status) buildingsUi.status = v.status;
  shutSects.clear(); for (const k of v.shut ?? []) shutSects.add(k);
  if (el && ctxR?.store?.snap) drawTab();
}

export function mount(target, ctx) {
  putCss('css-brow', ROW_CSS);
  injectCss('css-state', CSS);
  el = target; ctxR = ctx; detail = null; detailWeek = -1; sent = '';
  s = stateIndex(ctx.store, ctx.args, ctx.me);
  tab = lastTab = pickTab(ctx.args, lastTab);
  good = ctx.args?.good ?? null;
  el.innerHTML = `<section class="sv" data-screen="state"><div class="sv-head"></div>
    <div class="sv-tabs" role="tablist">${TABS.map((t) => `<button type="button" role="tab" data-tab="${t.id}">${icon(t.icon)}${esc(t.label)}</button>`).join('')}</div>
    <div class="sv-acts-box"></div><div class="sv-body"></div></section>`;
  el.addEventListener('click', onClick);
  el.addEventListener('change', onChange);
  ctx.bus.emit('select', { type: 'state', id: ctx.store.static?.ids?.states?.[s] });
  if (ctx.store.snap) { drawTab(); fetchDetail(true); }
}

export function update(snap, ctx) {
  if (!el) return;
  ctxR = { ...ctxR, ...ctx };
  if (!el.querySelector('.sv-head').innerHTML) drawTab(); else drawBody();
  fetchDetail(false);
}

export function unmount() {
  el?.removeEventListener('click', onClick);
  el?.removeEventListener('change', onChange);
  el = null; detail = null;
}
