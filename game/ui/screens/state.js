// State view (P9 U4; specs/P9-screens.md s.8 T3): six tabs: Overview, Markets, Workforce, People and city, Buildings,
// Land and works. Reads the `state` detail (top goods, sites; re-requested once a week while open) and the C / SV / S /
// SP / B snapshot arrays. Opens on the last tab used. A foreign state is read-only (no action buttons) and shows the
// diplomacy block (P5 relations, "not yet" until P5). Actions (own states only): guarantee supply
// (`override {kind:'guarantee', state, good}`), ban export (`override {kind:'export_ban', good}`), store order
// (`set_store_order {state, good, qtyWeek}`).
//
// args: { state?: id | index (default: the player's capital), tab?: TABS id, good?: good id (Markets row to mark) }
// Pure parts (Node-testable): TABS, pickTab(args, last), stateIndex(store, args, me), stateModel(...), tabHtml(...).

import { esc } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { value, notYet, lockChip, chip, goodChip } from '../kit/chips.js';
import { supplyDemand, capacityBar, pctBar } from '../kit/bar.js';
import { pct, num, ok } from '../kit/fmt.js';
import { table } from '../kit/table.js';
import { priceCell, flagChip, priceId, spriceId, goodName, stateName, nationName } from '../kit/pricetip.js';
import { registryModel, registryHtml, knownFn, ROW_CSS, injectCss as putCss } from './building.js';
import { money } from '../kit/fmt.js';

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

function overview(store, tables, m, detail) {
  const A = A_(store), s = m.s, nG = store.static.ids.goods.length;
  const ids = store.static.ids;
  const out = [];
  out.push(kv('coin', 'Households\' cash', value(A.hhCash?.[s], 'money')));
  out.push(kv('worker', 'Jobless', value(A.jobless?.[s], 'qty', { icon: 'worker', explain: `jobless:${m.sid}` })));
  if (A.onPlot) out.push(kv('plot', 'On family plots (at work)', value(A.onPlot[s], 'qty', { icon: 'plot', explain: `plots:${m.sid}` })));   // P10 owner Q1
  out.push(kv('grain', 'Fed (staple filled)', value(A.fed?.[s], 'pct', { icon: 'grain', explain: `fed:${m.sid}` })));
  out.push(kv('unrest', 'Unrest', value(A.unrest?.[s], 'pct', { icon: 'unrest', explain: `unrest:${m.sid}` })));
  const short = [];
  for (let g = 0; g < nG; g++) if ((A.band?.[s * nG + g] ?? 0) > 0) short.push(ids.goods[g]);
  const bCount = (store.lists?.buildings ?? []).filter((b) => b.state === s).length;
  out.push(kv('building', 'Buildings', `<span class="num count">${num(bCount)}</span>`));
  out.push(kv('crane', 'Building sites', detail ? `<span class="num count">${num(detail.sites?.length ?? 0)}</span>` : `<span class="na">${icon('timer')}loading</span>`));
  out.push(kv('lid', 'Short here (at the ceiling)', short.length ? short.map((g) => `${goodChip(g, goodName(tables, g))}`).join(' ') : `<span class="num">${icon('check')}none</span>`));
  let top = `<p class="na">${icon('timer')}loading…</p>`;
  if (detail?.topGoods) {
    top = table({ cols: [{ key: 'g', label: 'Good', icon: 'market' }, { key: 'p', label: 'Price', icon: 'coin' }, { key: 'm', label: 'Made a week', icon: 'gear-run', num: true }, { key: 'd', label: 'Wanted a week', icon: 'demand', num: true }],
      rows: detail.topGoods.map((x) => {
        const g = ids.goods.indexOf(x.good), i = s * nG + g;
        return { key: x.good, cells: { g: goodChip(x.good, goodName(tables, x.good)), p: priceCell(A.price?.[i], A.lastPrice?.[i], { explain: priceId(m.sid, x.good) }),
          m: value(x.made, 'qty', { icon: 'gear-run' }), d: value(x.demand, 'qty', { icon: 'demand' }) } };
      }), empty: 'No market here' });
  }
  let diplo = '';
  if (!m.own) {
    const nN = store.dims?.nNations ?? 0, rel = m.n >= 0 ? A.relations?.[m.me * nN + m.n] : undefined;
    diplo = `<div class="sv-sect"><div class="sect-h">${icon('diplomacy')}Diplomacy with ${esc(m.nationName)}</div><div class="sv-in">`
      + (m.n < 0 ? `<p>${icon('info')}No nation holds this state.</p>`
        : `${kv('diplomacy', 'Relations (−100 to 100)', value(rel, 'qty', { icon: 'diplomacy', explain: m.meId && m.nid ? `relations:${m.meId}:${m.nid}` : null }))}`
          + `<p><button type="button" data-open="diplomacy">${icon('diplomacy')}Open Diplomacy</button></p>`) + '</div></div>';
  }
  return `<div class="sv-cols">${sect('glance', 'state', 'At a glance', out.join(''))}${sect('top', 'market', 'Largest markets here', top)}</div>${diplo}`;
}

function markets(store, tables, m, sel) {
  const A = A_(store), s = m.s, ids = store.static.ids, nG = ids.goods.length, svc = ids.services ?? [], nK = svc.length;
  const svcSet = new Set(svc);
  const rows = [];
  for (let g = 0; g < nG; g++) {
    const gid = ids.goods[g];
    if (svcSet.has(gid)) continue;
    const i = s * nG + g;
    if (!((A.supply?.[i] ?? 0) + (A.demand?.[i] ?? 0) > 0) && !((A.stock?.[i] ?? 0) > 0) && gid !== sel) continue;
    rows.push({ key: gid, cls: gid === sel ? 'sel' : null, cells: {
      g: goodChip(gid, goodName(tables, gid)), p: priceCell(A.price?.[i], A.lastPrice?.[i], { explain: priceId(m.sid, gid) }),
      f: flagChip(A.band?.[i] ?? 0), sd: supplyDemand(A.supply?.[i], A.demand?.[i]),
      st: value(A.stock?.[i], 'qty', { icon: 'crate' }), tr: value(A.store?.[i], 'qty', { icon: 'treasury' }),
      io: `${value(A.shippedIn?.[i], 'qty', { icon: 'crate' })} / ${value(A.shippedOut?.[i], 'qty', { icon: 'ship' })}` } });
  }
  for (let k = 0; k < nK; k++) {
    const i = s * nK + k, kid = svc[k];
    rows.push({ key: kid, cells: { g: goodChip(kid, goodName(tables, kid), { cat: 'service' }), p: priceCell(A.sPrice?.[i], A.sLastPrice?.[i], { explain: spriceId(m.sid, kid) }),
      f: flagChip(A.sBand?.[i] ?? 0, { service: true }), sd: supplyDemand(A.sSupply?.[i], A.sDemand?.[i]), st: '', tr: '', io: '' } });
  }
  return table({ cols: [{ key: 'g', label: 'Good', icon: 'market' }, { key: 'p', label: 'Price', icon: 'coin' }, { key: 'f', label: 'Band', icon: 'scales' },
    { key: 'sd', label: 'Offered / wanted', icon: 'supply' }, { key: 'st', label: 'Stock', icon: 'crate', num: true }, { key: 'tr', label: 'State store', icon: 'treasury', num: true },
    { key: 'io', label: 'In / out a week', icon: 'trade', num: true }], rows, empty: 'No market in this state', cls: 'sv-mk' });
}

/** marketActionsHtml(store, tables, m, good) -> the action panel (own states) or the read-only note (foreign). */
export function marketActionsHtml(store, tables, m, good) {
  if (!m.own) return `<p class="sv-ro">${lockChip('foreign state: read-only')}</p>`;
  const ids = store.static.ids, svc = new Set(ids.services ?? []);
  const goods = ids.goods.filter((g) => !svc.has(g));
  const g = goods.includes(good) ? good : goods[0];
  return `<div class="sv-acts"><label>${icon('market')}Good <select data-field="good">${goods.map((x) => `<option value="${esc(x)}"${x === g ? ' selected' : ''}>${esc(goodName(tables, x))}</option>`).join('')}</select></label>
    <button type="button" data-act="guarantee">${icon('padlocked-crate')}Guarantee supply here</button>
    <button type="button" data-act="ban">${icon('crossed-export')}Ban export</button>
    <label>${icon('treasury')}Store order a week <input type="number" min="0" step="1" value="0" data-field="qty" aria-label="store order, units a week"></label>
    <button type="button" data-act="store">${icon('check')}Set store order</button>
    <small>${icon('info')}Overrides last 26 weeks; cancel them on the Trade screen. A store order of 0 removes it.</small></div>`;
}

function workforce(store, tables, m) {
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
  return table({ cols: [{ key: 'p', label: 'Profession', icon: 'worker' }, { key: 'h', label: 'Heads', icon: 'people', num: true }, { key: 'j', label: 'Jobless', icon: 'worker', num: true },
    ...(plots ? [{ key: 'pl', label: 'On plots', icon: 'plot', num: true }] : []), ...(levels ? [{ key: 'lv', label: 'Living (0-99)', icon: 'level', num: true }] : []),
    { key: 'w', label: 'Wage a week', icon: 'coin', num: true }, { key: 'r', label: 'Real wage', icon: 'coin', num: true }, { key: 'o', label: 'Openings', icon: 'hard-hat', num: true },
    { key: 'l', label: 'Literacy', icon: 'book', num: true }], rows });
}

const PEOPLE = [
  ['fed', 'Fed (staple filled)', 'grain', 'pct', 'fed'], ['jobless', 'Jobless', 'worker', 'qty', 'jobless'], ['onPlot', 'On family plots (at work)', 'plot', 'qty', 'plots'],
  ['literacy', 'Literacy', 'book', 'pct', 'literacy'],
  ['disease', 'Cholera', 'warning', 'pct', 'disease'], ['births', 'Births last month', 'people', 'qty', null], ['deaths', 'Deaths last month', 'people', 'qty', 'deaths'],
  ['migIn', 'Moved in last month', 'migration', 'qty', 'migration'], ['migOut', 'Moved out last month', 'migration', 'qty', 'migration'],
  ['cityShare', 'Living in towns', 'building', 'pct', null], ['rent', 'Rent (lodging price)', 'coin', 'money', 'rent'], ['housing', 'Housing places', 'state', 'qty', null],
  ['hhCash', 'Households\' cash', 'coin', 'money', null],
];

function people(store, tables, m) {
  const A = A_(store), s = m.s;
  return `<div class="sv-in">${PEOPLE.map(([f, label, ic, unit, ex]) => kv(ic, label, value(A[f]?.[s], unit, { icon: unit === 'money' ? 'coin' : ic, explain: ex ? `${ex}:${m.sid}` : null }))).join('')}</div>`;
}

/** statusChips(i, A) -> closed / mothballed / idle (warn + timer, decay explain) / short of inputs (B arrays). */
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
  const dep = row.deposits && typeof row.deposits === 'object' ? Object.keys(row.deposits).filter((k) => row.deposits[k]) : [];
  let sites = `<p class="na">${icon('timer')}loading…</p>`;
  if (detail?.sites) {
    sites = table({ cols: [{ key: 't', label: 'Project', icon: 'crane' }, { key: 'z', label: 'Size', icon: 'gear-run', num: true }, { key: 'f', label: 'Work done', icon: 'hard-hat' },
      { key: 'w', label: 'Build time', icon: 'timer', num: true }, { key: 's', label: 'Status', icon: 'info' }],
    rows: detail.sites.map((x) => ({ key: String(x.id), cells: {
      t: `${icon(`b-${x.type}`, { label: x.type })}${esc(tables?.buildings?.rows?.find((r) => r.id === x.type)?.name ?? x.type)}`,
      z: value(x.size, 'qty', { icon: 'gear-run' }), f: `${pctBar(x.frac)} ${value(x.frac, 'pct', { icon: 'hard-hat' })}`,
      w: value(x.weeks, 'weeks'), s: x.stall > 0 ? chip('warn', `stalled ${num(x.stall)} wk`, { icon: 'timer' }) : chip('pos', 'building', { icon: 'crane' }) } })),
    empty: 'Nothing being built here' });
  }
  const nW = A.works ? A.works[m.n] : undefined;
  const works = m.n < 0 ? '' : nW === undefined ? notYet('works programme (P5)') : nW ? chip('info', 'works programme on', { icon: 'shovel-rail' }) : `<span class="num">${icon('shovel-rail')}off</span>`;
  return `<div class="sv-cols"><div class="sv-sect"><div class="sect-h">${icon('terrain')}Land</div><div class="sv-in">`
    + kv('terrain', 'Terrain', row.terrain ? `<span>${esc(row.terrain)}</span>` : notYet())
    + kv('g-raw', 'Deposits', dep.length ? dep.map((d) => goodChip(d, goodName(tables, d))).join(' ') : `<span>${icon('info')}none listed</span>`)
    + kv('building', 'Only here', allowed.length ? allowed.map((b) => `${icon(`b-${b}`, { label: b })}${esc(b)}`).join(', ') : `<span>${icon('info')}none</span>`)
    + kv('shovel-rail', 'Public works', works)
    + `</div></div>${sect('sites', 'crane', 'Being built', sites, detail?.sites ? `<small>${num(detail.sites.length)}</small>` : '')}</div>`;
}

/** tabHtml(tab, store, tables, m, detail, good) -> the body of one tab. */
export function tabHtml(tab, store, tables, m, detail = null, good = null) {
  switch (tab) {
    case 'markets': return markets(store, tables, m, good);
    case 'workforce': return workforce(store, tables, m);
    case 'people': return people(store, tables, m);
    case 'buildings': return buildings(store, tables, m);
    case 'land': return land(store, tables, m, detail);
    default: return overview(store, tables, m, detail);
  }
}

/** headHtml(m, store) -> state banner (name, capital crown, owner nation swatch + flag, own / foreign chip) and, with
 *  the store, the summary strip: people, employed, jobless, output a week (Σ building revenue), building profit, fed, unrest. */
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
  const cell = (ic, label, html) => `<div class="sv-fig"><span class="medal">${icon(ic, { size: 20 })}</span><div><b>${html}</b><small>${esc(label)}</small></div></div>`;
  return `<div class="sv-sum">`
    + cell('people', 'people', ok(people) ? `<span class="num">${esc(num(people, people < 10 ? 1 : 0))}k</span>` : notYet())
    + cell('worker', 'staff in buildings', any ? `<span class="num" data-explain="jobless:${esc(m.sid)}">${esc(num(emp, 0))}</span>` : notYet())
    + cell('hard-hat', 'jobless', value(A.jobless?.[s], 'qty', { icon: null, explain: `jobless:${m.sid}` }))
    + cell('gdp', 'output a week', `<span class="num">${esc(money(rev))}</span>`)
    + cell('coin', `profit of ${nb} buildings`, `<span class="num ${prof < 0 ? 'pf-neg' : 'pf-pos'}">${prof < 0 ? '▼' : ''}${esc(money(prof))}</span>`)
    + cell('grain', 'fed', value(A.fed?.[s], 'pct', { icon: null, explain: `fed:${m.sid}` }))
    + cell('unrest', 'unrest (0-100)', value(A.unrest?.[s], 'qty', { icon: null, explain: `unrest:${m.sid}` }))
    + `</div>`;
}

// ---------------------------------------------------------------- browser part

const CSS = `
.sv-ban { display: flex; gap: 12px; align-items: center; padding: 8px 10px; background: var(--noise), var(--damask), linear-gradient(180deg, #34506a, #1d3043);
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
  background: linear-gradient(180deg, #2c3c48, #1c2830); color: var(--dim); }
.sv-tabs button.on { background: linear-gradient(180deg, #4a5f70, #2c3e4c); color: var(--gold-hi); border-color: var(--gold); box-shadow: inset 0 1px 0 #fff3, 0 -2px 8px #e6c66f33; }
.sv-cols { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 0 12px; align-items: start; }
.sv-sect { margin-bottom: 4px; min-width: 0; }
.sv-sect .sect-h { margin: 6px 0 4px; }
.sv-sect.shut > .sv-in { display: none; }
.sv-in { padding: 0 2px; overflow-x: auto; }
.sv-kv { display: flex; gap: 10px; justify-content: space-between; align-items: center; padding: 4px 8px; margin-bottom: 2px; flex-wrap: wrap; background: var(--row); box-shadow: inset 0 1px 0 #ffffff10, 0 1px 2px #0007; }
.sv-kv > span:first-child { color: var(--dim); display: inline-flex; gap: 5px; align-items: center; }
.sv-acts { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin: 6px 0 10px; padding: 8px 10px; background: var(--row); border: 1px solid #6f603866; }
.sv-acts label { display: inline-flex; gap: 5px; align-items: center; }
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

async function fetchDetail(force = false) {
  if (!el || busy) return;
  const store = ctxR.store;
  if (!force && detail?.index === s && detailWeek === store.week) return;
  busy = true;
  const want = s;
  try {
    const d = await ctxR.detail('state', store.static.ids.states[want]);
    if (want === s) { detail = d; detailWeek = store.week; }
  } catch (e) {
    if (want === s) detail = { index: s, error: e.message, sites: [], topGoods: [] };
  } finally { busy = false; }
  drawBody();
}

function model() { return stateModel(ctxR.store, ctxR.tables, ctxR.me, s); }

function drawBody() {
  if (!el || !ctxR.store.snap) return;
  const m = model();
  el.querySelector('.sv-head').innerHTML = headHtml(m, ctxR.store);
  el.querySelector('.sv-body').innerHTML = tabHtml(tab, ctxR.store, ctxR.tables, m, detail?.index === s ? detail : null, good);
}

function drawTab() {
  for (const b of el.querySelectorAll('[data-tab]')) b.classList.toggle('on', b.dataset.tab === tab);
  const m = model();
  el.querySelector('.sv-acts-box').innerHTML = tab === 'markets' ? marketActionsHtml(ctxR.store, ctxR.tables, m, good) + (sent ? `<p class="sv-sent">${icon('check')}${esc(sent)}</p>` : '') : '';
  drawBody();
}

function onClick(e) {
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
  const a = e.target.closest('[data-act]');
  if (!a) return;
  const m = model();
  if (!m.own) return;   // foreign: read-only (buttons are not drawn; guard anyway)
  const g = el.querySelector('[data-field="good"]')?.value;
  if (!g) return;
  good = g;
  if (a.dataset.act === 'guarantee') { ctxR.send({ kind: 'override', args: { kind: 'guarantee', state: m.sid, good: g } }); sent = `Supply of ${g} guaranteed in ${m.name} (26 weeks).`; }
  if (a.dataset.act === 'ban') { ctxR.send({ kind: 'override', args: { kind: 'export_ban', good: g } }); sent = `Export ban on ${g} ordered (26 weeks).`; }
  if (a.dataset.act === 'store') {
    const q = Number(el.querySelector('[data-field="qty"]')?.value);
    if (!(q >= 0) || !Number.isFinite(q)) return;
    ctxR.send({ kind: 'set_store_order', args: { state: m.sid, good: g, qtyWeek: q } });
    sent = q > 0 ? `Store order: ${num(q)} ${g} a week in ${m.name}.` : `Store order for ${g} in ${m.name} removed.`;
  }
  drawTab();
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
  el = null; detail = null;
}
