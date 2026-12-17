// Building page and buildings registry (P9 U4; specs/P9-screens.md s.8 T4). V3-style look.
//
// Building page (args.building): a hero row card (painted thumbnail with the level count, name, state link, status,
// profit), the production-method tiles, the action medallions, then collapsible sections: profit ledger
// (`bprofit:b`), use (`buse:b`), capacity with the worn part hatched ("−x%"), staff and pay (P10: `bWage`, `bMargin`,
// `bReserve`, `bEmp` / `bNeed`, the `bstaff:b` outlook chip), goods held, method inputs and outputs,
// loans, owners, and the same building type in your other states (nested rows).
// Comparisons and plans retain the good and location of the originating report.
// Reads the `building` detail and the explain entries once a week while open, plus the B snapshot arrays.
//
// Buildings registry (no args.building): every building of yours grouped by sector (collapsible section bands with
// counts) and by type (row card: thumbnail with total levels, name, profit range, method icons with counts, action
// medallions); a type row's chevron opens nested per-state rows (state tab with the nation colour, output icons,
// profit, level box with a segmented staff bar, owner medallion, menu = open the building page; below: the method
// tiles and two bars, blue = staff employed / needed, gold = cash with the reserve share as fill). Filters block on top.
// The state view's Buildings tab draws the same rows for one state (registryHtml).
//
// args: { building?: id | index }
// Pure parts (Node-testable): buildingIndex(store, args, me), headerHtml(...), ledgerHtml(entry), pageHtml(...), idleChip(...),
//   buildingArt(type), registryModel(store, tables, me, opts), registryHtml(model, ui), itemRowHtml(...).

import { esc, attrs } from '../kit/html.js';
import { icon, iconTier } from '../kit/icons.js';
import { value, notYet, chip, goodChip } from '../kit/chips.js';
import { capacityBar } from '../kit/bar.js';
import { pct, num, ok, money, MINUS, signed } from '../kit/fmt.js';
import { table } from '../kit/table.js';
import { entryLines } from '../kit/tooltip.js';
import { goodName, stateName, nationName, priceCell, flagChip, priceId } from '../kit/pricetip.js';
import { buildingCatalogue, ownSites } from './market.js';
import { sortRows, nextSort, sortMark, sortAttrs, SORT_CSS } from '../kit/sort.js';
import { kHeads } from './topbar.js';   // night 3: staff units (1 su = 1,000 workers) said as heads
import { DECAY_MONTH, DECAY_MONTH_WORKS, isWorks } from '../../core/production.js';   // night 3: the idle wear rate (bible s.5)

/** Sort keys of the registry (type rows, and the state rows inside an open type). */
export const BR_SORT = Object.freeze({ name: (t) => t.name, sites: (t) => t.n, levels: (t) => t.levels, profit: (t) => t.pMax });
export const BR_ITEM_SORT = Object.freeze({ name: (it) => it.stateName, sites: () => null, levels: (it) => it.levels, profit: (it) => it.profit });

export const id = 'building';

function plannerLink(type, state, plan, label, { good, role } = {}, cls = '') {
  const args = { type, state, plan, good, role };
  return `<button type="button"${attrs({ class: cls || null, 'data-open': 'planner', 'data-args': JSON.stringify(args) })}>${plan ? icon('crane', { size: 16 }) : ''}${esc(label)}</button>`;
}

function marketLink(tables, good, label, amount) {
  return `<button type="button" class="bd-good" data-open="market" data-args='${esc(JSON.stringify({ good }))}'>${esc(label)}${goodChip(good, goodName(tables, good), { amount })}</button>`;
}

const OWNER_TYPE = { 1: 'a building', 2: 'pops', 3: 'private owners (Aristocrats and Capitalists)', 4: 'the state', 5: 'traders', 7: 'overseas' };

export { BUILDING_ART } from '../kit/building-art.js';

/** buildingArt(type) -> art id with a painting (or 'building' / 'plot' glyph ids when none is loaded). */
export function buildingArt(type) {
  if (iconTier(`b-${type}`) === 'art') return `b-${type}`;
  return type === 'plots' ? 'plot' : 'building';
}

/** thumb(type, size, label, badge) -> gold-edged painted thumbnail (96 px art for a crisp 64 px tile) with a level badge. */
function thumb(type, size, label, badge = null) {
  const a = buildingArt(type);
  let h = icon(a, { size, label });
  if (a.startsWith('b-')) h = h.replace(/ srcset="[^"]*"/, '').replace(/src="([^"]*)-48\.webp"/, 'src="$1-96.webp"');
  return `<span class="bthumb" style="width:${size}px;height:${size}px">${h}${badge != null ? `<b>${esc(badge)}</b>` : ''}</span>`;
}

const typeName = (tables, type) => tables?.buildings?.rows?.find((r) => r.id === type)?.name ?? (type === 'plots' ? 'Subsistence Farming' : type);

/** Sectors (section bands): from the building table's group, in this order. */
export const SECTORS = Object.freeze([
  { id: 'land', name: 'Agriculture and land', icon: 'grain', match: /^Land/ },
  { id: 'mines', name: 'Mines, quarries and kilns', icon: 'g-raw', match: /^Mines/ },
  { id: 'works', name: 'Works and factories', icon: 'gear-run', match: /^Works/ },
  { id: 'transport', name: 'Transport', icon: 'rail', match: /^Transport/ },
  { id: 'town', name: 'Town services', icon: 'building', match: /^Town/ },
  { id: 'public', name: 'Public and state buildings', icon: 'treasury', match: /^Public/ },
]);
export function sectorOf(tables, type) {
  if (type === 'plots') return 'land';
  const g = tables?.buildings?.rows?.find((r) => r.id === type)?.group ?? '';
  return SECTORS.find((s) => s.match.test(g))?.id ?? 'works';
}

export const STATUS_FILTERS = Object.freeze([
  { id: 'all', label: 'All', icon: 'building' },
  { id: 'losing', label: 'Losing money', icon: 'coin' },
  { id: 'idle', label: 'Idle capacity', icon: 'timer' },
  { id: 'short', label: 'Short of inputs', icon: 'gear-short' },
]);

/** methodArt(m) -> art id for a production method: its first output good with art, else first input, else a gear. */
function methodArt(m) {
  for (const x of [...(m?.outputs ?? []), ...(m?.inputs ?? [])]) if (iconTier(`g-${x.good}`) !== 'missing') return `g-${x.good}`;
  return 'gear-run';
}

/**
 * registryModel(store, tables, me, { state, sector, status }) -> { sectors: [{ id, name, icon, n, types: [...] }], total, sectorIds }
 *   type: { type, name, sector, levels, n, pMin, pMax, methods: [{ id, name, art, count }], items: [item] }
 *   item: { i, id, state, sid, stateName, colour, levels, profit, emp, need, cash, reserve, method, run, closed, mothballed, short, isPublic }
 */
export function registryModel(store, tables, me, { state = null, sector = 'all', status = 'all' } = {}) {
  const A = store.snap?.arrays ?? {}, st = store.static ?? {}, list = store.lists?.buildings ?? [];
  const sids = st.ids?.states ?? [];
  const methods = tables?.methods?.rows ?? [];
  const types = new Map(), present = new Set();
  list.forEach((b, i) => {
    if (state != null ? b.state !== state : st.stateNation?.[b.state] !== me) return;
    const sec = sectorOf(tables, b.type);
    present.add(sec);
    const it = { i, id: b.id, type: b.type, state: b.state, sid: sids[b.state], stateName: stateName(tables, sids[b.state]),
      colour: st.nationColour?.[st.stateNation?.[b.state]] ?? null, levels: A.bLevels?.[i] || A.bBuilt?.[i], cap: A.bCap?.[i], profit: A.bProfit?.[i],
      emp: A.bEmp?.[i], need: A.bNeed?.[i], cash: A.bCash?.[i], reserve: A.bReserve?.[i], method: b.method ?? null, run: A.bRun?.[i],
      closed: !!A.bClosed?.[i], mothballed: !!A.bMothballed?.[i], short: !!A.bShort?.[i], strike: !!A.bStrike?.[i], plot: !!b.plot || b.type === 'plots',
      isPublic: !!tables?.buildings?.rows?.find((r) => r.id === b.type)?.public };
    if (sector !== 'all' && sec !== sector) return;
    if (status === 'losing' && !(ok(it.profit) && it.profit < 0)) return;
    if (status === 'idle' && !(ok(it.run) && it.run < 1 && (it.levels ?? 0) > 0)) return;
    if (status === 'short' && !it.short) return;
    if (!types.has(b.type)) types.set(b.type, { domestic: st.stateNation?.[b.state] === me, type: b.type, name: typeName(tables, b.type), sector: sec, items: [] });
    types.get(b.type).items.push(it);
  });
  const out = SECTORS.map((s) => ({ id: s.id, name: s.name, icon: s.icon, types: [] }));
  for (const t of types.values()) {
    const ps = t.items.map((x) => x.profit).filter(ok);
    t.pMin = ps.length ? Math.min(...ps) : null; t.pMax = ps.length ? Math.max(...ps) : null;
    t.levels = t.items.reduce((a, x) => a + (ok(x.levels) ? x.levels : 0), 0);
    t.n = t.items.length;
    const all = methods.filter((m) => m.building === t.type).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    t.all = all.map((m) => ({ id: m.id, name: m.name ?? m.id, art: methodArt(m), needs: m.needs ?? [], needsText: m.needsText ?? '', order: m.order }));
    const counts = new Map();
    for (const x of t.items) if (x.method) counts.set(x.method, (counts.get(x.method) ?? 0) + 1);
    t.methods = [...counts].map(([mid, count]) => { const m = t.all.find((q) => q.id === mid); return { id: mid, name: m?.name ?? mid, art: m?.art ?? 'gear-run', count }; });
    out.find((s) => s.id === t.sector).types.push(t);
  }
  for (const s of out) { s.types.sort((a, b) => b.levels - a.levels); s.n = s.types.reduce((a, t) => a + t.n, 0); }
  return { sectors: out.filter((s) => s.types.length), present: SECTORS.filter((s) => present.has(s.id)).map((s) => s.id), total: [...types.values()].reduce((a, t) => a + t.n, 0) };
}

const lv = (v) => (ok(v) ? num(v, v < 10 && v !== Math.trunc(v) ? 1 : 0) : '—');
const pfSpan = (v, explain = null) => {
  if (!ok(v)) return explain ? `<span class="na" data-explain="${esc(explain)}">—</span>` : `<span class="na">—</span>`;
  return `<span${attrs({ class: `num br-pf ${v < 0 ? 'pf-neg' : 'pf-pos'}${explain ? ' ex' : ''}`, 'data-explain': explain, tabindex: explain ? 0 : null })}>${v < 0 ? '<b class="ar">▼</b>' : ''}${esc(money(v))}</span>`;
};

/** methodTiles(t, item, known) -> square tiles of every method of the type, the one in use lit, locked ones dimmed. */
function methodTiles(t, item, known) {
  if (!t.all?.length) return `<span class="br-nomethod">${icon('info')}single production method</span>`;
  return t.all.map((m) => {
    const on = item?.method === m.id;
    const locked = !on && known && m.needs.length && !m.needs.every((x) => known(x));
    const title = `${m.name}${on ? ' (in use)' : locked ? ` (needs ${m.needsText || m.needs.join(', ')})` : ''}`;
    return `<span class="br-tile${on ? ' on' : ''}${locked ? ' lk' : ''}" title="${esc(title)}">${icon(m.art, { size: 30, label: m.name })}${locked ? `<i>${icon('lock', { size: 11, label: 'locked' })}</i>` : ''}${on ? `<i class="ck">${icon('check', { size: 10, label: 'in use' })}</i>` : ''}</span>`;
  }).join('');
}

/**
 * upkeepHtml(f) -> the share of its upkeep crew at work this week (core/labour/market.js upkeepFill; production.js decay: wear runs at
 * capacity x (1 - run x upkeepFill) x the type's rate, so missing upkeep wears a running building). Night 3.
 */
export function upkeepHtml(f) {
  if (!ok(f)) return notYet();
  const t = f >= 0.95 ? '' : f >= 0.6 ? ' tn tn-warn' : ' tn tn-neg';
  return `<span class="num${t}" title="share of its upkeep crew at work this week (the workers who keep it up); the unmanned share wears as if idle">${esc(pct(f))}</span>${f < 0.95 ? ' <small>short: wears faster</small>' : ''}`;
}

/**
 * holdBackHtml(tables, b, sid, d, A, i) -> priority 4: one advice strip "What holds this building back" built from the
 * explain entries already fetched (buse: input fills and throughput; bstaff: employed / needed) and the B arrays
 * (run, capacity lost to wear, profit). Each cause carries a button to the screen that can fix it. '' when nothing does.
 * Pure.
 */
export function holdBackHtml(tables, b, sid, d, A, i, short = null) {
  const items = [];
  const line = (e, k) => e?.lines?.find((x) => x.key === k)?.value;
  const go = (screen, args, label, ic) => `<button type="button" class="gbtn" data-open="${esc(screen)}" data-args='${esc(JSON.stringify(args))}'>${icon(ic, { size: 14 })}${esc(label)}</button>`;
  for (const x of d.buse?.lines ?? []) {
    if (!/^fill_/.test(x.key) || !(x.value < 0.95)) continue;
    const good = String(x.icon ?? '').replace(/^g-/, '');
    items.push(`<li>${icon(x.icon ?? 'crate', { size: 14 })}<span>Only <b>${esc(pct(x.value))}</b> of the ${esc(goodName(tables, good))} it needs arrives${/\+75%/.test(x.label) ? ', and its price is at the ceiling (+75%), which halves throughput' : ''}.</span>${go('market', { good }, `${goodName(tables, good)}: market and makers`, 'market')}</li>`);
  }
  const emp = line(d.bstaff, 'employed'), need = line(d.bstaff, 'need');
  if (ok(emp) && ok(need) && need > 0 && emp / need < 0.9) {
    items.push(`<li>${icon('worker', { size: 14 })}<span>Staffed <b>${esc(kHeads(emp))} / ${esc(kHeads(need))}</b> workers (${esc(pct(emp / need))}); outlook: ${esc(String(d.bstaff?.outlook ?? d.bstaff?.value ?? '—'))}.</span>${go('workforce', { state: sid }, 'Workers here', 'worker')}${go('population', {}, 'Migration', 'state')}</li>`);
  }
  // bible s.11 "Short of 400 Mechanics": per profession, with the jobless here and the own state with most of them
  for (const x of (short ?? []).slice(0, 3)) {
    const pn = tables?.professions?.rows?.find((r) => r.id === x.prof)?.name ?? x.prof;
    const sn = (s) => tables?.states?.rows?.find((r) => r.id === s)?.name ?? s;
    const where = x.joblessHere > 0.05 ? `${num(x.joblessHere, 1)} unemployed ${pn} in this state` : `no unemployed ${pn} in this state`;
    // night 3: jobless arrays are in thousands, so format as heads (0.5 -> 500), like the rest of the line
    const near = x.nearest ? `; most unemployed ${pn} in ${sn(x.nearest.state)} (${kHeads(x.nearest.jobless)})` : '';
    items.push(`<li>${icon('worker', { size: 14 })}<span>Short of <b>${esc(kHeads(x.short))} ${esc(pn)}</b> (has ${esc(kHeads(x.employed))} of ${esc(kHeads(x.need))}): ${esc(where + near)}.</span>${go('workforce', { prof: x.prof }, `${pn}: jobs and unemployed`, 'worker')}</li>`);
  }
  // night 3: politics output multiplier (strike = 0; unrest, laws and events below 1)
  const om = A.bOutM?.[i];
  if (A.bClosed?.[i]) { /* scrapped: said below; a strike or cut is moot */ }
  else if (A.bStrike?.[i]) items.push(`<li>${icon('warning', { size: 14 })}<span><b class="tn-neg">On strike</b>: its workers have stopped work, so it makes nothing while it still pays wages and buys inputs. Strikes end on their own; calmer approvals and lower turmoil make them rarer.</span>${go('interests', {}, 'Interest Groups', 'scales')}</li>`);
  else if (ok(om) && om < 0.95 && A.bRun?.[i] > 0) items.push(`<li>${icon('warning', { size: 14 })}<span>Turmoil, laws or events cut its output to <b>${esc(pct(om))}</b>.</span>${go('interests', {}, 'Interest Groups', 'scales')}</li>`);
  const built = A.bBuilt?.[i], cap = A.bCap?.[i];
  // scrapped (firms.scrap: bankrupt with no buyer, or shouldScrap: idle and worn under SCRAP_SHARE) sets capacity 0 and closed: say so, not "worn away by idle weeks"
  if (A.bClosed?.[i]) items.push(`<li>${icon('cross', { size: 14 })}<span><b class="tn-neg">Scrapped</b>: closed for good (it went bankrupt with no buyer, or wore down while idle). Its ${esc(num(built ?? 0, 0))} ${Math.round(built ?? 0) === 1 ? 'level stands' : 'levels stand'} empty and its loans were written off (the Log lists it under defaults).</span>${go('planner', { type: b.type, state: sid }, 'Build again here', 'shovel-rail')}</li>`);
  // night 3: a running building short of upkeep crew wears too (production.decay: 1 - run x upkeepFill), not only idle weeks
  const uf = A.bUpkFill?.[i], running = (A.bRun?.[i] ?? 0) > 0.05, upShort = ok(uf) && uf < 0.95 && running;
  if (!A.bClosed?.[i] && ok(built) && built > 0 && ok(cap) && (built - cap) / built > 0.05 && upShort) items.push(`<li>${icon('wrench', { size: 14 })}<span><b>${esc(pct((built - cap) / built))}</b> of its capacity is worn away: it runs, but only <b>${esc(pct(uf))}</b> of its upkeep crew is at work, and the unmanned part wears it as if idle.</span>${go('workforce', {}, 'Workforce', 'worker')}</li>`);
  else if (!A.bClosed?.[i] && upShort && uf < 0.6) items.push(`<li>${icon('wrench', { size: 14 })}<span>Only <b>${esc(pct(uf))}</b> of its upkeep crew is at work, so it wears while it runs.</span>${go('workforce', {}, 'Workforce', 'worker')}</li>`);
  else if (!upShort && ok(built) && built > 0 && ok(cap) && (built - cap) / built > 0.05) items.push(`<li>${icon('wrench', { size: 14 })}<span><b>${esc(pct((built - cap) / built))}</b> of its capacity is worn away by idle weeks; running it again stops the wear.</span></li>`);
  const prof = A.bProfit?.[i];
  if (ok(prof) && prof < 0) items.push(`<li>${icon('coin', { size: 14 })}<span>It made a <b class="tn-neg">loss</b> of ${esc(money(-prof))} this week.</span>${b.method ? `<button type="button" class="gbtn" data-jump-sect="method">${icon('gear-run', { size: 14 })}Compare production methods</button>` : ''}</li>`);
  if (!items.length) return '';
  return `<div class="bd-hold"><div class="bd-hold-h">${icon('warning', { size: 15 })}What holds this building back</div><ul>${items.join('')}</ul></div>`;
}

/**
 * nudgeBtns(nu, me, typeLabel) -> priority 4 (screens bible s.5 "subsidise; guarantee return"): buttons for the
 * subsidy on this building type (5% of sales) and a return guarantee on this building, or to cancel them; nothing
 * for another nation's building or a state-owned one. nu = the building detail's nudges block. Pure.
 */
export function nudgeBtns(nu, me, typeLabel) {
  if (!nu || nu.nation !== me || !nu.private) return '';
  const b = (attrs, ic, label, title = '') => `<button type="button" class="gbtn"${title ? ` title="${esc(title)}"` : ''} ${attrs}>${icon(ic, { size: 15 })}${esc(label)}</button>`;
  const sub = nu.subsidy ? b(`data-nudge-cancel="${esc(String(nu.subsidy.id))}" data-nudge-what="the ${esc(typeLabel)} subsidy"`, 'coin', `Stop subsidy (${pct(nu.subsidy.rate)})`)
    : nu.subsidyTypes >= nu.subsidyMax ? `<span class="na" title="At most ${esc(num(nu.subsidyMax))} building types can be subsidised at once">${icon('lock', { size: 13 })}subsidy limit reached</span>`
      : b(`data-nudge="subsidy"`, 'coin', `Subsidise ${typeLabel} (5% of sales)`, `The treasury pays every private ${typeLabel} in your nation 5% of its sales each week (Subsidies line).`);
  const gua = nu.guarantee ? b(`data-nudge-cancel="${esc(String(nu.guarantee.id))}" data-nudge-what="the return guarantee"`, 'shield', 'Cancel guarantee')
    : b(`data-nudge="guarantee"`, 'shield', `Guarantee a ${pct(nu.guaranteeReturn)} return`, `For ${num(nu.guaranteeYears)} years the treasury tops up the owners' return to ${pct(nu.guaranteeReturn)} a year of the book value when profit falls short.`);
  return sub + gua;
}

const PROF_NAME = (tables, id) => tables.professions?.rows?.find((r) => r.id === id)?.name ?? id;
const itemChip = (tables, id, qty) => (id.startsWith('service:') ? `<span class="gchip">${icon('gear-run')}${esc(id.slice(8).replace(/_/g, ' '))} <b>${esc(num(qty, 1))}</b></span>` : goodChip(id, goodName(tables, id), { amount: qty }));

/**
 * levelsHtml(lv) -> the Levels block: "Running N of M levels · K idle", the hold note and the Idle / Reopen buttons
 * (disabled with the reason). lv = the `building` detail's levels block (worker/detail.js levelsOf). Pure.
 */
export function levelsHtml(lv) {
  if (!lv || !(lv.level > 0)) return '';
  const lv1 = (x) => esc(num(Math.round((x / lv.level) * 10) / 10));
  const total = lv.open + lv.idle;
  const lv1b = (x) => x / lv.level;
  const nothingOpen = !(lv.open > 0), nothingIdle = !(lv.idle > 0);
  const why = lv.closed ? 'closed for good' : !lv.canChange ? 'owners decide (private building outside a Command Economy)' : '';
  const btn = (op, label, ic, off, reason) => {
    const dis = !!(why || off);
    return `<button type="button" class="gbtn" data-set-idle="${op}"${dis ? ` disabled title="${esc(why || reason)}"` : ''}>${icon(ic, { size: 14 })}${label}</button>`;
  };
  return `<div class="bd-levels"><p>${icon('gear-run')}<b>${esc(num(lv.levels ?? Math.round(lv1b(total))))}</b> levels · <b>${lv1(lv.idle)}</b> idle · staffing <b>${esc(pct(lv.staffing ?? 1))}</b> <small>(open levels keep their staff and upkeep; how hard they run is shown under Wear while idle)</small></p>`
    + (lv.hold ? `<p>${icon('lock')}Held idle by you: owners will not reopen it.</p>` : '')
    + `<div class="bd-levels-b">${btn('idle', 'Idle one level', 'gear-idle', nothingOpen, 'no level is open')}${btn('open', 'Reopen one level', 'gear-run', nothingIdle, 'nothing is idle')}</div>`
    + (why ? `<p class="na">${icon('ig')}${esc(why.charAt(0).toUpperCase() + why.slice(1))}.</p>` : '') + `</div>`;
}

/**
 * methodCardsHtml(mc, tables, bd, pending) -> priority 4 method cards (screens bible s.5): each method of the type with
 * inputs, outputs, staff by profession and the profit a week at today's local prices; the current one lit; workers a
 * method replaces in --warn; a Switch button where the nation may choose (state-owned, or Planned economy), else why
 * not. mc = the `building` detail's methods block (worker/detail.js methodCards). Pure.
 */
export function methodCardsHtml(mc, tables, bd, pending = null) {
  if (!mc?.cards?.length) return `<p class="na">${icon('info')}single production method</p>`;
  const cur = mc.cards.find((c) => c.current) ?? mc.cards[0];
  const why = mc.canSwitch ? (mc.lockLeft > 0 ? `${icon('timer')}Changed recently: the next change is allowed in ${num(mc.lockLeft)} weeks.` : '')
    : mc.nation == null ? '' : `${icon('ig')}Private owners run this building and keep its production method. You can switch state-owned buildings, or any building under a Command Economy.`;
  const cards = mc.cards.map((c) => {
    const dP = c.profit - cur.profit;
    const staff = Object.entries(c.staff).map(([p, q]) => `<span class="mc-st">${icon('worker', { size: 13 })}${esc(PROF_NAME(tables, p))} <b>${esc(kHeads(q))}</b></span>`).join('');
    const replaced = Object.entries(c.staffDelta ?? {}).filter(([, q]) => q < -0.05)
      .map(([p, q]) => `<span class="mc-rep">${icon('warning', { size: 13 })}${esc(PROF_NAME(tables, p))} replaced: ${esc(kHeads(-q))}</span>`).join('');
    const added = Object.entries(c.staffDelta ?? {}).filter(([, q]) => q > 0.05)
      .map(([p, q]) => `<span class="mc-add">${icon('worker', { size: 13 })}+${esc(kHeads(q))} ${esc(PROF_NAME(tables, p))}</span>`).join('');
    const ins = c.inputs.length ? c.inputs.map((x) => itemChip(tables, x.good, x.qty)).join(' ') : `<span class="na">none</span>`;
    const outs = c.outputs.map((x) => itemChip(tables, x.good, x.qty)).join(' ');
    let act = '';
    if (c.current) act = `<span class="mc-now">${icon('check', { size: 13 })}in use</span>`;
    else if (!c.open) act = `<span class="mc-lock">${icon('lock', { size: 13 })}needs ${esc(c.needsText || c.needs.join(', '))}</span>`;
    else if (pending === c.id) act = `<span class="mc-now">${icon('timer', { size: 13 })}ordered</span>`;
    else if (mc.canSwitch && !(mc.lockLeft > 0)) act = `<button type="button" class="gbtn" data-set-method="${esc(c.id)}" data-method-name="${esc(c.name)}" data-dprofit="${esc(String(dP))}">${icon('gear-run', { size: 14 })}Switch</button>`;
    const tone = c.current ? '' : dP > 0.005 ? 'pos' : dP < -0.005 ? 'neg' : '';
    return `<div class="mc${c.current ? ' on' : ''}${!c.open && !c.current ? ' lk' : ''}">`
      + `<div class="mc-h"><b>${esc(c.name)}</b>${act}</div>`
      + `<div class="mc-r"><span class="mc-k">${icon('crate', { size: 13 })}Makes</span><span>${outs}</span></div>`
      + `<div class="mc-r"><span class="mc-k">${icon('trade', { size: 13 })}Uses</span><span>${ins}</span></div>`
      + `<div class="mc-r"><span class="mc-k">${icon('worker', { size: 13 })}Staff</span><span>${staff}</span></div>`
      + (Object.keys(c.upkeepStaff ?? {}).length ? `<div class="mc-r"><span class="mc-k" title="upkeep crew: workers who keep it up; unmanned, it wears as if idle">${icon('wrench', { size: 13 })}Upkeep</span><span>${Object.entries(c.upkeepStaff).map(([p, q]) => `<span class="mc-st">${icon('worker', { size: 13 })}${esc(PROF_NAME(tables, p))} <b>${esc(kHeads(q))}</b></span>`).join('')}</span></div>` : '')
      + (replaced || added ? `<div class="mc-r"><span class="mc-k"></span><span>${replaced}${added}</span></div>` : '')
      + `<div class="mc-p" title="revenue ${esc(money(c.revenue))} − inputs ${esc(money(c.inputCost))} − wages ${esc(money(c.wages))} − upkeep ${esc(money(c.upkeep ?? 0))}, at full run and today's local prices">`
      + `${icon('coin', { size: 14 })}<span class="num${c.profit < 0 ? ' tn-neg' : ''}">${esc(money(c.profit))}</span><small>a week</small>`
      + (c.current ? '' : `<span class="num mc-d ${tone}">${signed(money, dP) === '±0' ? '' : dP >= 0 ? '▲ ' : '▼ '}${esc(signed(money, dP))}</span>`) + `</div></div>`;
  }).join('');
  return `<p class="mc-note">${icon('info')}Profit a week at full run, today's local prices and going wages, before taxes and interest. A switch retools the building: output ${esc(pct(mc.retoolShare))} for ${esc(num(mc.retoolWeeks))} weeks; then no change for 8 weeks.</p>`
    + (why ? `<p class="mc-why">${why}</p>` : '') + `<div class="mc-grid">${cards}</div>`;
}

function statusMark(it) {
  if (it.closed) return chip('neg', 'closed', { icon: 'cross' });
  const out = [];
  if (it.mothballed) out.push(chip('info', 'mothballed', { icon: 'gear-idle' }));
  if (ok(it.run) && it.run < 1 && (it.levels ?? 0) > 0) out.push(chip('warn', `idle ${pct(1 - it.run)}`, { icon: 'timer', explain: `decay:${it.id}` }));
  if (it.short) out.push(chip('warn', 'short', { icon: 'gear-short', explain: `buse:${it.id}` }));
  if (it.strike) out.push(chip('neg', 'strike', { icon: 'warning', title: 'on strike: makes nothing' }));
  return out.join('');
}

/** itemRowHtml(t, it, { showState, known }) -> one nested row: state tab, outputs, profit, level box, owner, menu; tiles and bars below. */
export function itemRowHtml(t, it, { showState = true, known = null } = {}) {
  const segs = Math.max(1, Math.min(10, Math.ceil(ok(it.levels) ? it.levels : 1)));
  const fill = ok(it.emp) && ok(it.need) && it.need > 0 ? Math.max(0, Math.min(1, it.emp / it.need)) : ok(it.run) ? it.run : 0;
  const seg = Array.from({ length: segs }, (_, k) => `<i style="--f:${Math.max(0, Math.min(1, fill * segs - k)).toFixed(2)}"></i>`).join('');
  const m = t.all?.find((q) => q.id === it.method);
  const outs = m ? (m.art !== 'gear-run' ? `<span class="br-res">${icon(m.art, { size: 22, label: 'output' })}</span>` : '') : '';
  const owner = it.isPublic ? icon('treasury', { size: 16, label: 'owned by the state' }) : it.plot ? icon('plot', { size: 16, label: 'pops (subsistence farming)' }) : icon('ig', { size: 16, label: 'private owners' });
  const empTxt = ok(it.emp) && ok(it.need) ? `${kHeads(it.emp)} / ${kHeads(it.need)} workers` : it.plot ? 'worked by the families on them' : 'workers: —';   // night 3: plots hire no staff
  const reserve = ok(it.reserve) ? Math.max(0, Math.min(1, it.reserve)) : 0;
  const head = `<div class="br-it-h">`
    + (showState ? `<button type="button" class="br-st" data-open="state" data-args='${esc(JSON.stringify({ state: it.sid, tab: 'buildings' }))}' title="open ${esc(it.stateName)}"><i class="flag" style="background:${esc(it.colour ?? 'var(--line)')}"></i>${esc(it.stateName)}</button>`
      : `<button type="button" class="br-st" data-open-building="${esc(it.id)}" title="open the building page">${icon('building', { size: 14 })}${esc(t.name)}</button>`)
    + `${outs}<span class="br-sm">${statusMark(it)}</span>${pfSpan(it.profit, `bprofit:${it.id}`)}`
    + `<span class="br-lv" data-explain="buse:${esc(it.id)}" title="levels built; staff filled"><b>${esc(lv(it.levels))}</b><span class="seg">${seg}</span></span>`
    + `<span class="br-own" title="owners">${owner}</span>`
    + `<button type="button" class="md sm" data-open-building="${esc(it.id)}" title="open the building page">${icon('menu', { size: 14, label: 'open' })}</button></div>`;
  const body = `<div class="br-it-b"><div class="br-tiles">${methodTiles(t, it, known)}</div><div class="br-bars">`
    + `<div class="bb blue" data-explain="bstaff:${esc(it.id)}" title="staff employed / needed"><i style="width:${(fill * 100).toFixed(1)}%"></i><b>${icon('worker', { size: 13 })}${esc(empTxt)}</b></div>`
    + `<div class="bb gold" data-explain="breserve:${esc(it.id)}" title="cash; the fill is the reserve share of 4 weeks of costs"><i style="width:${(reserve * 100).toFixed(1)}%"></i><b>${esc(ok(it.cash) ? money(it.cash) : '£ —')}${ok(it.reserve) ? ` <small>reserve ${esc(pct(it.reserve))}</small>` : ''}</b></div>`
    + `</div></div>`;
  return `<div class="br-it" data-b="${esc(it.id)}">${head}${body}</div>`;
}

/** typeRowHtml(t, ui) -> the type row card plus its nested item rows (shown when the type is open). */
function typeRowHtml(t, { open = new Set(), state = null, known = null } = {}) {
  const isOpen = open.has(t.type);
  const range = t.pMin == null ? '<span class="na">—</span>' : t.pMin === t.pMax || t.n === 1 ? pfSpan(t.pMin) : `${pfSpan(t.pMin)}<span class="br-dash">–</span>${pfSpan(t.pMax)}`;
  const ms = t.methods.map((m) => `<span class="br-mi" title="${esc(m.name)}: ${m.count} in use">${icon(m.art, { size: 24, label: m.name })}<b>${m.count}</b></span>`).join('');
  const sid = state == null ? undefined : t.items[0].sid;
  const isPlot = t.type === 'plots';
  const name = isPlot ? `<span class="br-name">${esc(t.name)}</span>` : plannerLink(t.type, t.domestic ? sid : undefined, false, t.name, {}, 'br-name');
  const acts = isPlot || !t.domestic ? '' : plannerLink(t.type, sid, true, sid ? 'Plan here' : 'Plan');
  return `<div class="br-type${isOpen ? ' open' : ''}" data-type="${esc(t.type)}">`
    + `<div class="br-card">${thumb(t.type, 64, t.name, lv(t.levels))}<div class="br-mid">`
    + `<div class="br-top"><button type="button" class="br-chev" data-toggle-type="${esc(t.type)}" aria-expanded="${isOpen}" title="${isOpen ? 'close' : 'show each'} ${state == null ? 'state' : 'building'}">${isOpen ? '⌄' : '›'}</button>`
    + `${name}${t.n > 1 ? `<small class="br-n">×${t.n}</small>` : ''}<span class="br-range">${range}</span></div>`
    + `<div class="br-row2"><span class="br-ms">${ms || `<span class="br-nomethod">${icon('info')}single production method</span>`}</span><span class="br-acts">${acts}</span></div></div></div>`
    + `<div class="br-sub">${t.items.map((it) => itemRowHtml(t, it, { showState: state == null, known })).join('')}</div></div>`;
}

/** registryHtml(model, ui) -> filters block, sector bands (collapsible, with counts) and type rows. */
export function registryHtml(model, { open = new Set(), shut = new Set(), sector = 'all', status = 'all', state = null, known = null, filters = true, sort } = {}) {
  const f = !filters ? '' : `<div class="br-filters"><div class="br-fh">${icon('menu', { size: 14 })}Filters<small>${esc(sector === 'all' ? 'all sectors' : SECTORS.find((s) => s.id === sector)?.name ?? sector)}, ${esc(STATUS_FILTERS.find((s) => s.id === status)?.label.toLowerCase() ?? status)}</small></div>`
    + `<div class="br-fr"><span>Sector</span><div>${[{ id: 'all', name: 'All sectors', icon: 'building' }, ...SECTORS.filter((s) => model.present.includes(s.id))].map((s) => `<button type="button" class="sq${sector === s.id ? ' on' : ''}" data-f-sector="${s.id}" title="${esc(s.name)}">${icon(s.icon, { size: 18, label: s.name })}</button>`).join('')}</div></div>`
    + `<div class="br-fr"><span>Status</span><div>${STATUS_FILTERS.map((s) => `<button type="button" class="sq${status === s.id ? ' on' : ''}" data-f-status="${s.id}" title="${esc(s.label)}">${icon(s.icon, { size: 18, label: s.label })}</button>`).join('')}</div></div></div>`;
  const col = (k, label, title) => (sort === undefined ? `<span>${esc(label)}</span>` : `<span ${sortAttrs('registry', k, sort, title)}>${esc(label)}${sortMark(sort, k)}</span>`);
  const head = sort === undefined ? `<div class="br-cols"><span>Name</span><span>Levels · production methods</span><span>Profit a week</span></div>`
    : `<div class="br-cols br-sortable">${col('name', 'Name', 'building type, A to Z')}<span class="br-c2">${col('sites', 'Sites', 'how many states have one')}${col('levels', 'Levels', 'levels built in all your states')}<span>· production methods</span></span>${col('profit', 'Profit a week', 'best profit a week among its sites')}</div>`;
  if (!model.sectors.length) return `${f}<div class="empty">${icon('building', { size: 28 })}No buildings ${status !== 'all' || sector !== 'all' ? 'match these filters' : state != null ? 'in this state' : 'yet'}</div>`;
  return f + head + model.sectors.map((s) => {
    const closed = shut.has(s.id);
    return `<div class="br-sect${closed ? ' shut' : ''}"><button type="button" class="sect-h br-sh" data-toggle-sect="${s.id}" aria-expanded="${!closed}"><span class="chev">${closed ? '›' : '⌄'}</span>${icon(s.icon, { size: 16 })}${esc(s.name)}<small>${s.types.length} ${s.types.length === 1 ? 'type' : 'types'} · ${s.n}</small></button>`
      + `<div class="br-list">${sortRows(s.types, sort, BR_SORT).map((t) => typeRowHtml(sort?.key ? { ...t, items: sortRows(t.items, sort, BR_ITEM_SORT) } : t, { open, state, known })).join('')}</div></div>`;
  }).join('');
}

/** knownFn(store, me) -> (techId) => known by me, or null without research data. */
export function knownFn(store, me) {
  const tech = store.snap?.arrays?.tech, ids = store.static?.ids?.techs ?? [];
  if (!tech || !ids.length) return null;
  const at = new Map(ids.map((x, i) => [x, i]));
  return (t) => { const i = at.get(t); return i != null && tech[me * ids.length + i] === 1; };
}

/**
 * supplyHtml(store, tables, me, i) -> the method's goods as a supply chain: each input and output with its amount a week at
 * full output, the local price and band, the value, and where to look next: who makes it at home (inputs) or who uses
 * it (outputs), routes carrying it, its market. Every name opens its panel.
 */
export function supplyHtml(store, tables, me, i, mc = null) {
  const b = store.lists.buildings[i], A = store.snap?.arrays ?? {};
  // night 3: the table row's qty is the design figure; the engine compiles it (core/production.js recipeOf: cotton mill
  // cloth 12.5 -> 8.65 a level), so "a week" read 8.1 cloth where the method card and the sales said 5.6. The worker's
  // method card (recipe x capacity x yield) is used when it has come; the table row x levels built only until then.
  const card = mc?.cards?.find((c) => c.current) ?? null;
  const m = card ? { inputs: card.inputs.map((x) => ({ good: x.good, qty: x.qty })), outputs: card.outputs.map((x) => ({ good: x.good, qty: x.qty })) }
    : tables?.methods?.rows?.find((x) => x.id === b.method);
  if (!m) return `<p class="na">${icon('info')}No production method recipe.</p>`;
  const ids = store.static.ids, goods = ids.goods ?? [], nG = goods.length, s = b.state, sid = ids.states[s];
  const levels = A.bLevels?.[i] > 0 ? A.bLevels[i] : ok(A.bBuilt?.[i]) ? A.bBuilt[i] : 1;
  const cat = buildingCatalogue(tables), mine = ownSites(store, me);
  const bName = (t) => typeName(tables, t);
  const ob = (screen, args, html, title, cls = 'bd-go') => `<button type="button" class="${cls}" data-open="${screen}" data-args="${esc(JSON.stringify(args))}" title="${esc(title)}">${html}</button>`;
  const typeBtns = (types, gid, role) => types.slice(0, 4).map((t) => ob('planner', { type: t, good: gid, role }, `${icon(buildingArt(t), { size: 20, label: bName(t) })}<small>${mine.get(t) ?? 0}</small>`,
    `${bName(t)}: ${mine.get(t) ?? 0} of your sites ${role === 'output' ? 'make' : 'use'} it. Open this building type`, 'bd-go bt')).join('');
  const row = (x, role) => {
    const g = goods.indexOf(x.good), k = s * nG + g;
    const qty = (x.qty ?? 0) * (card ? 1 : levels), price = g >= 0 ? A.price?.[k] : undefined;
    const others = role === 'input' ? (cat.output.get(x.good) ?? []) : (cat.input.get(x.good) ?? []).filter((t) => t !== b.type);
    return `<tr><td>${ob('market', { good: x.good }, goodChip(x.good, goodName(tables, x.good)), `open the ${goodName(tables, x.good)} market`, 'bd-go gb')}</td>
      <td class="n">${esc(num(qty, qty < 10 ? 1 : 0))}</td>
      <td class="n">${g >= 0 ? priceCell(price, A.lastPrice?.[k], { explain: priceId(sid, x.good) }) : '—'} ${g >= 0 ? flagChip(A.band?.[k] ?? 0) : ''}</td>
      <td class="n">${ok(price) ? esc(money(qty * price)) : '—'}</td>
      <td><span class="bd-gos">${others.length ? typeBtns(others, x.good, role === 'input' ? 'output' : 'input') : `<small class="na">${role === 'input' ? 'nobody makes it' : 'no building uses it'}</small>`}</span></td>
      <td><span class="bd-gos">${ob('trade', { tab: 'routes', good: x.good }, icon('trade', { size: 15 }), `routes carrying ${goodName(tables, x.good)}`)}${ob('state', { state: sid, tab: 'markets', good: x.good }, icon('state', { size: 15 }), `${goodName(tables, x.good)} in ${stateName(tables, sid)}'s market`)}</span></td></tr>`;
  };
  const block = (key, role, label, who) => {
    const list = (m[key] ?? []).filter((x) => !(x.qty <= 0));
    if (!list.length) return '';
    return `<tr class="bd-sh"><th colspan="6">${icon(role === 'input' ? 'demand' : 'supply', { size: 14 })}${esc(label)}</th></tr>` + list.map((x) => row(x, role)).join('')
      + `<tr class="bd-hint"><td colspan="6"><small>${esc(who)}</small></td></tr>`;
  };
  return `<table class="kt bd-sup"><thead><tr><th>Good</th><th class="n">A week</th><th class="n">Price here</th><th class="n">Value</th><th>At home</th><th></th></tr></thead><tbody>`
    + block('inputs', 'input', 'Inputs', 'At home: the building types that make this input (your sites). Click one to see where, and whether to build more.')
    + block('outputs', 'output', 'Outputs', 'At home: the building types that use this output (your sites): your own customers.')
    + `</tbody></table><p class="na">${icon('info')}Amounts at a full run of ${card ? 'its capacity today (after wear), as the production method card' : `${esc(num(levels, 1))} level${levels === 1 ? '' : 's'}`}; prices in ${esc(stateName(tables, sid))}.</p>`;
}

/** buildingIndex(store, args, me) -> index in lists.buildings (B axis); default: first building in an own state. */
export function buildingIndex(store, args, me) {
  const list = store.lists?.buildings ?? [];
  const a = args?.building;
  if (typeof a === 'number' && a >= 0 && a < list.length) return a;
  if (typeof a === 'string') {
    if (/^\d+$/.test(a) && Number(a) < list.length) return Number(a);
    const i = list.findIndex((b) => b.id === a);
    if (i >= 0) return i;
  }
  if (a != null) return -1;
  const sn = store.static?.stateNation ?? [];
  const own = list.findIndex((b) => sn[b.state] === me);
  return own >= 0 ? own : list.length ? 0 : -1;
}

/** idleChip(A, i, bid) -> idle share > 0 ⇒ --warn "idle" + timer (decay explain); closed / mothballed words. */
export function idleChip(A, i, bid) {
  if (A.bClosed?.[i]) return chip('neg', 'closed', { icon: 'cross' });
  const run = A.bRun?.[i];
  const parts = [];
  if (A.bMothballed?.[i]) parts.push(chip('info', 'mothballed', { icon: 'gear-idle' }));
  if (A.bStrike?.[i]) parts.push(chip('neg', 'on strike', { icon: 'warning', title: 'its workers have stopped work: it makes nothing' }));
  if (ok(run) && run < 1 && (A.bBuilt?.[i] ?? 0) > 0) parts.push(chip('warn', `idle ${pct(1 - run)}`, { icon: 'timer', explain: `decay:${bid}`, title: 'idle capacity wears out: see the decay ledger' }));
  return parts.join(' ') || chip('pos', 'running', { icon: 'gear-run' });
}

/** Staff outlook chip tones and icons by outlook id (worker/explain/staff.js STAFF_OUTLOOK; unknown ids: neutral). */
export const OUTLOOK_TONE = Object.freeze({
  idle: ['neutral', 'gear-idle'], plot: ['neutral', 'plot'], public: ['info', 'treasury'], new: ['info', 'hire'], cut: ['neg', 'layoff'],
  layoff: ['neg', 'layoff'], losing: ['warn', 'reserve'], ride: ['warn', 'reserve'], trim: ['warn', 'layoff'], raise: ['pos', 'hire'],
  hiring: ['pos', 'hire'], paused: ['warn', 'timer'], staffed: ['pos', 'check'], holding: ['neutral', 'gauge'],
});

/** outlookChip(entry, bid) -> the bstaff entry as a chip (word in its tone + icon, explain bstaff:b), or loading / not yet. */
export function outlookChip(entry, bid) {
  if (!entry) return `<span class="na">${icon('timer')}loading</span>`;
  if (entry.error || entry.value == null) return notYet();
  const [k, ic] = OUTLOOK_TONE[entry.outlook] ?? ['neutral', 'hard-hat'];
  const text = entry.wait > 0 ? `${entry.value} (next step in ${entry.wait} wk)` : String(entry.value);
  return chip(k, text, { icon: ic, explain: `bstaff:${bid}` });
}

/** ledgerHtml(entry) -> an Explain entry as rows (exact-sum display from the kit), or "not yet". */
export function ledgerHtml(entry) {
  if (!entry) return `<p class="na">${icon('timer')}loading…</p>`;
  if (entry.error) return `<p>${notYet()} <small>${esc(entry.error)}</small></p>`;
  if (entry.pending) return `<p>${notYet()}</p>`;
  const { rows, total } = entryLines(entry);
  return `<div class="bd-ledger" data-explain-id="${esc(entry.id)}">${rows.map((r) => `<div class="bd-row${r.info ? ' info' : ''}">${icon(r.icon ?? 'info')}<span>${esc(r.label)}</span><b class="num">${esc(r.text)}</b></div>`).join('')}`
    + `<div class="bd-row tot"><span>${icon(entry.icon?.startsWith('b-') ? 'coin' : entry.icon ?? 'info')}${esc(entry.title)}</span><b class="num ex" data-explain="${esc(entry.id)}" tabindex="0">${esc(total)}</b></div>`
    + (entry.hint ? `<div class="bd-hint">${icon('info')}${esc(entry.hint)}</div>` : '') + '</div>';
}

/** headerHtml(store, tables, i) -> hero row card: thumbnail with levels, name, state link, owner nation, status, profit. */
export function headerHtml(store, tables, i) {
  const b = store.lists.buildings[i], A = store.snap?.arrays ?? {};
  const name = typeName(tables, b.type);
  const sid = store.static.ids.states[b.state];
  const n = store.static.stateNation?.[b.state];
  const colour = store.static.nationColour?.[n];
  const p = A.bProfit?.[i];
  return `<div class="bd-hero">${thumb(b.type, 96, name, lv(A.bLevels?.[i] || A.bBuilt?.[i]))}<div class="bd-hero-b">`
    + `<h2>${esc(name)}</h2>`
    + `<div class="bd-hero-r"><button type="button" class="br-st" data-open="state" data-args='${esc(JSON.stringify({ state: sid, tab: 'buildings' }))}'><i class="flag" style="background:${esc(colour ?? 'var(--line)')}"></i>${esc(stateName(tables, sid))}</button>`
    + `${idleChip(A, i, b.id)}</div>`
    + `<div class="bd-hero-r"><span class="bd-big">${pfSpan(p, `bprofit:${b.id}`)}<small>profit a week</small></span>`
    + `<span class="bd-big"><span class="num">${esc(lv(A.bLevels?.[i] || A.bBuilt?.[i]))}</span><small>levels built</small></span>`
    + `<span class="bd-big"><span class="num">${esc(ok(A.bCash?.[i]) ? money(A.bCash[i]) : '—')}</span><small>cash</small></span></div></div></div>`;
}

/** pageHtml(store, tables, me, i, d) -> the page body. d = { rec, bprofit, buse, decay, bstaff } (detail replies; any may be null). */
export function pageHtml(store, tables, me, i, d = {}, ui = {}) {
  const b = store.lists.buildings[i], A = store.snap?.arrays ?? {}, bid = b.id;
  const shut = ui.shut ?? new Set();
  const rec = d.rec && !d.rec.error ? d.rec : null;
  const built = A.bBuilt?.[i], cap = A.bCap?.[i];
  const lost = ok(built) && built > 0 && ok(cap) ? Math.max(0, built - cap) / built : null;
  const sect = (key, ic, title, body, extra = '') => `<div class="bd-sect${shut.has(key) ? ' shut' : ''}"><button type="button" class="sect-h br-sh" data-toggle-sect="${key}"><span class="chev">${shut.has(key) ? '›' : '⌄'}</span>${icon(ic, { size: 16 })}${esc(title)}${extra}</button><div class="bd-in">${body}</div></div>`;
  // A site plan does not imply a transfer of ownership.
  const model = registryModel(store, tables, me, { state: b.state });
  const t = model.sectors.flatMap((s) => s.types).find((x) => x.type === b.type) ?? { all: [], items: [] };
  const it = t.items.find((x) => x.id === bid) ?? { method: b.method };
  const known = knownFn(store, me);
  const sid = store.static.ids.states[b.state];
  const context = ui.good ? marketLink(tables, ui.good, ui.role === 'input' ? 'Input ' : 'Output ') : '';
  const links = b.type === 'plots' || b.plot ? '' : plannerLink(b.type, undefined, false, 'Compare states', ui)
    + (store.static.stateNation[b.state] === me ? plannerLink(b.type, sid, true, 'Plan here', ui) : '');
  const mapBtn = `<button type="button" data-open="map" data-args='${esc(JSON.stringify({ overlay: 'industry' }))}' title="Building capacity and idle share in every state">${icon('map', { size: 15 })}Industry on map</button>`;
  const acts = `<div class="bd-acts">${context}${links}${nudgeBtns(rec?.nudges, me, typeName(tables, b.type))}${mapBtn}<button type="button" data-watch='${esc(JSON.stringify({ kind: 'building', building: b.id }))}' title="Pin its weekly profit in the Outliner, with an alert when it falls below zero">${icon('pin', { size: 15 })}Watch</button></div>`;
  const strip = `<div class="bd-strip"><div class="br-tiles">${methodTiles(t, it, known)}</div>${acts}</div>`;
  const kv = (ic, label, html) => `<div class="bd-kv">${icon(ic)}<span>${esc(label)}</span>${html}</div>`;
  const capBlock = `${capacityBar(cap, built)}`
    + kv('gear-run', 'Built', value(built, 'qty', { icon: 'gear-run' }))
    + kv('wrench', 'Lost to wear', lost == null ? notYet() : lost > 0 && /[1-9]/.test(pct(lost)) ? `<span class="num tn tn-warn">${icon('wrench')}${MINUS}${esc(pct(lost))}</span>` : `<span class="num">±0</span>`)
    + kv('timer', 'Wear while idle', idleChip(A, i, bid))
    // bible s.5 "a decay timer ('losing 0.4% of capacity a month; −5% a year if still idle'; railways 0.25%)" (production.js)
    + (() => {
      const run = A.bRun?.[i], row = tables?.buildings?.rows?.find((x) => x.id === b.type);
      if (b.plot || !row || !ok(run) || !(run < 1) || !((A.bBuilt?.[i] ?? 0) > 0)) return '';
      const mo = isWorks(row) ? DECAY_MONTH_WORKS : DECAY_MONTH, yr = 1 - (1 - mo) ** 12;
      return kv('timer', 'Idle wear', `<span class="num tn tn-warn" title="only the idle share wears; running capacity is kept up by its upkeep">${icon('wrench')}${MINUS}${esc(pct(mo))} a month <small>(${MINUS}${esc(pct(yr))} a year while idle)</small></span>`);
    })()
    + kv('wrench', 'Lost this month', value(A.bDecay?.[i], 'qty', { icon: 'wrench', explain: `decay:${bid}` }))
    + (b.plot ? '' : kv('wrench', 'Upkeep crew at work', upkeepHtml(A.bUpkFill?.[i])));
  // staff: the P1 staff fill; P10 per-building wage, margin, reserve, employed / needed and the hiring / lay-off outlook
  const p10 = !!A.bWage && !b.plot;
  const fill = ok(A.bEmp?.[i]) && ok(A.bNeed?.[i]) && A.bNeed[i] > 0 ? Math.min(1, A.bEmp[i] / A.bNeed[i]) : null;
  const reserve = ok(A.bReserve?.[i]) ? Math.max(0, Math.min(1, A.bReserve[i])) : null;
  const bars = `<div class="br-bars wide"><div class="bb blue" data-explain="bstaff:${esc(bid)}"><i style="width:${((fill ?? 0) * 100).toFixed(1)}%"></i><b>${icon('worker', { size: 13 })}${ok(A.bEmp?.[i]) ? `${esc(kHeads(A.bEmp[i]))} / ${esc(kHeads(A.bNeed?.[i]))} workers` : 'workers —'}</b></div>`
    + `<div class="bb gold" data-explain="breserve:${esc(bid)}"><i style="width:${((reserve ?? 0) * 100).toFixed(1)}%"></i><b>${esc(ok(A.bCash?.[i]) ? money(A.bCash[i]) : '£ —')}${reserve != null ? ` <small>reserve ${esc(pct(A.bReserve[i]))}</small>` : ''}</b></div></div>`;
  const staff = (p10 ? bars + kv('hire', 'Hiring and lay-offs', outlookChip(d.bstaff, bid))
      + kv('coin', 'Wage a week (per Farm Laborer-equivalent)', value(A.bWage?.[i], 'money', { explain: `bwage:${bid}` }))
      + kv('margin', 'Margin', value(A.bMargin?.[i], 'pct', { icon: 'margin', explain: `bmargin:${bid}` }))
      + kv('reserve', 'Reserve (share of 4 weeks of costs)', value(A.bReserve?.[i], 'pct', { icon: 'reserve', explain: `breserve:${bid}` }))
      + `<div class="bd-kv">${icon('worker')}<span>Employed / needed (thousands of workers)</span><span>${value(A.bEmp?.[i], 'qty', { icon: 'worker', explain: `bstaff:${bid}` })} / ${value(A.bNeed?.[i], 'qty', { icon: 'hard-hat' })}</span></div>` : '')
    + kv('worker', 'Jobs filled', rec ? value(rec.staffFill, 'pct', { icon: 'worker' }) : `<span class="na">${icon('timer')}loading</span>`);
  let held = `<p class="na">${icon('timer')}loading…</p>`;
  if (rec) {
    const ids = store.static.ids.goods;
    const goods = (rec.heldByGood ?? []).map((q, g) => [ids[g], q]).filter(([, q]) => q > 0);
    held = goods.length ? goods.map(([g, q]) => marketLink(tables, g, '', q)).join(' ') : `<span>${icon('info')}nothing held</span>`;
  }
  const method = rec?.methods ? methodCardsHtml(rec.methods, tables, b, ui.pending)
    : kv('gear-run', 'Now', `<span>${esc(t.all?.find((m) => m.id === b.method)?.name ?? b.method ?? 'standard')}</span>`);
  let loans = `<p class="na">${icon('timer')}loading…</p>`;
  if (rec) {
    loans = table({ cols: [{ key: 'k', label: 'Loan', icon: 'bank' }, { key: 'p', label: 'Owed', icon: 'coin', num: true }, { key: 'r', label: 'Rate', icon: 'trend', num: true },
      { key: 'w', label: 'A week', icon: 'coin', num: true }, { key: 'a', label: 'Arrears', icon: 'warning', num: true }],
    rows: (rec.loans ?? []).map((Ln) => ({ key: String(Ln.id), cells: {
      k: `${icon('bank')}${esc(Ln.kind ?? 'loan')}${Ln.foreign ? ` ${chip('info', 'foreign', { icon: 'flag' })}` : ''}`,
      p: value(Ln.principal, 'money'), r: value(Ln.rate, 'pct', { icon: 'trend' }), w: value(Ln.weekly, 'money'),
      a: Ln.arrears > 0 || Ln.missedMonths > 0 ? `<span class="num tn tn-warn">${icon('warning')}${esc(num(Ln.arrears, 2))}${Ln.missedMonths ? ` · ${esc(num(Ln.missedMonths))} months missed` : ''}</span>` : `<span class="num">±0</span>` } })),
    empty: 'No loans' });
  }
  const debt = kv('coin', 'Debt (loans + arrears)', value(A.bDebt?.[i], 'money'));
  let owners = `<p class="na">${icon('timer')}loading…</p>`;
  if (rec?.owners) {
    const nid = store.static.ids.nations[rec.owners.nation];
    owners = kv('flag', 'Nation', `<span>${esc(nationName(tables, nid))}</span>`)
      + kv('ig', 'Owned by', `<span>${esc(OWNER_TYPE[rec.owners.type] ?? String(rec.owners.type ?? 'owners'))}</span>`);
  }
  const cash = kv('coin', 'Cash', value(A.bCash?.[i], 'money'));
  // the same type in your other states (nested rows, V3 style)
  const all = registryModel(store, tables, me, {}).sectors.flatMap((s) => s.types).find((x) => x.type === b.type);
  const others = all ? all.items.filter((x) => x.id !== bid) : [];
  const elsewhere = others.length ? `<div class="br-sub on">${others.map((x) => itemRowHtml(all, x, { showState: true, known })).join('')}</div>` : `<p class="na">${icon('info')}No other ${esc(typeName(tables, b.type))} in your states.</p>`;
  return `${strip}${holdBackHtml(tables, b, sid, d, A, i, rec?.staffShort)}`
    + `<div class="bd-grid">${sect('profit', 'coin', 'Profit this week', ledgerHtml(d.bprofit))}${sect('use', 'gear-run', 'In use', ledgerHtml(d.buse))}</div>`
    + sect('staff', 'worker', 'Staff and pay', staff)
    + sect('cap', 'gear-run', 'Capacity', capBlock + levelsHtml(rec?.levels))
    + sect('method', 'gear-run', 'Production Methods', method, rec?.methods?.retool > 0 ? ` ${chip('warn', `retooling ${rec.methods.retool} wk`, { icon: 'wrench' })}` : '')
    + sect('supply', 'trade', 'Supply chain: inputs and outputs', supplyHtml(store, tables, me, i, rec?.methods))
    + sect('held', 'crate', 'Goods held', held)
    + `<div class="bd-grid">${sect('loans', 'bank', 'Loans', debt + loans)}${sect('owners', 'ig', 'Owners', owners + cash)}</div>`
    + sect('elsewhere', 'state', `${typeName(tables, b.type)} in your other states`, elsewhere, `<small>${others.length}</small>`);
}

// ---------------------------------------------------------------- browser part

/** Shared row-card styles (also used by the state view's Buildings tab). */
export const ROW_CSS = `
.bthumb { position: relative; flex: none; display: block; border-radius: 3px; overflow: hidden; background: radial-gradient(circle at 50% 30%, #4a5a64, #343d44);
  border: 2px solid var(--gold); box-shadow: 0 0 0 1px #000, inset 0 0 10px #000a, 0 2px 5px #000c; }
.bthumb > .ic { width: 100% !important; height: 100% !important; object-fit: cover; display: block; font-size: 30px !important; line-height: 60px; }
.bthumb b { position: absolute; left: 4px; bottom: 1px; font: 700 16px var(--serif); color: #fff; text-shadow: 0 0 3px #000, 0 1px 2px #000, 0 0 6px #000; }
.br-filters { margin: 0 0 8px; padding: 6px 10px 8px; background: var(--noise), linear-gradient(180deg, #3c474e, #1a252d); border: 1px solid #6f603888; box-shadow: inset 0 1px 0 #ffffff10; }
.br-fh { display: flex; gap: 6px; align-items: center; font: 600 14px var(--title); font-variant: small-caps; color: var(--gold-hi); margin-bottom: 4px; }
.br-fh small { margin-left: auto; font: italic 12px var(--serif); color: var(--ink); }
.br-fr { display: flex; gap: 10px; align-items: center; margin-top: 3px; }
.br-fr > span { width: 64px; color: var(--dim); font-size: 12.5px; }
.br-fr > div { display: flex; gap: 4px; flex-wrap: wrap; }
button.sq { width: 46px; height: 28px; padding: 0; justify-content: center; border-radius: 2px; background: linear-gradient(180deg, #2c4a68, #3e4751 60%, #353d45); border-color: #4c6a88; }
button.sq.on { border-color: var(--gold-hi); background: linear-gradient(180deg, #4b6d90, #2b4c6c); box-shadow: 0 0 8px #e6c66f55, inset 0 1px 0 #fff4; }
.br-cols { display: grid; grid-template-columns: 1fr 1fr 120px; padding: 3px 10px; font: 600 12.5px var(--title); font-variant: small-caps; color: var(--gold);
  background: linear-gradient(180deg, #00000000, #0000004d); border-bottom: 1px solid var(--gold-lo); }
.br-cols span:last-child { text-align: right; }
.br-sh { width: 100%; justify-content: flex-start; border-radius: 0; border-left: none; border-right: none; box-shadow: none; padding: 4px 10px; }
.br-sh .chev, .br-chev { font-size: 18px; width: 14px; color: var(--gold); text-align: center; line-height: 1; }
.br-sh small { margin-left: auto; font: 12px var(--serif); color: var(--dim); }
.br-sect.shut > .br-list, .bd-sect.shut > .bd-in { display: none; }
.br-type { margin: 0 0 4px; }
.br-card { display: flex; gap: 10px; padding: 5px 8px 5px 5px; background: var(--noise), var(--row); border: 1px solid #6f603866; box-shadow: inset 0 1px 0 #ffffff14, 0 2px 4px #0009; }
.br-type.open > .br-card { border-color: var(--gold-lo); background: var(--noise), var(--row-hi); }
.br-mid { flex: 1; min-width: 0; display: flex; flex-direction: column; justify-content: space-between; gap: 4px; }
.br-top { display: flex; gap: 6px; align-items: center; padding: 2px 6px; background: linear-gradient(90deg, #00000055, #0000002a); border-radius: 2px; }
.br-chev { background: none; border: none; box-shadow: none; padding: 0 4px; }
.br-name { font: 600 16px var(--serif); color: #f4ecd6; text-shadow: 0 1px 2px #000; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
button.br-name { min-width: 0; padding: 2px 0; border: none; background: none; box-shadow: none; display: block; text-align: left; }
button.br-name:hover { color: var(--gold-hi); text-decoration: underline; }
.br-n { color: var(--dim); }
.br-range { margin-left: auto; display: inline-flex; gap: 4px; align-items: center; font-size: 14.5px; }
.br-dash { color: var(--dim); }
.br-pf { font-weight: 600; }
.pf-pos { color: var(--pos); } .pf-neg { color: var(--neg); }
.br-row2 { display: flex; gap: 8px; align-items: center; }
.br-ms { display: flex; gap: 4px; flex-wrap: wrap; }
.br-mi { position: relative; display: grid; place-items: center; width: 36px; height: 34px; border-radius: 3px; background: linear-gradient(180deg, #3a3426, #24201a); border: 1px solid #6f6038; box-shadow: inset 0 1px 0 #fff2; }
.br-mi b { position: absolute; right: -4px; top: -5px; min-width: 15px; height: 15px; border-radius: 8px; display: grid; place-items: center; font: 700 10px var(--serif); color: #fff; background: #3b3b3b; border: 1px solid #000; }
.br-acts { margin-left: auto; display: flex; gap: 4px; }
button.md { width: 32px; height: 32px; padding: 0; border-radius: 50%; justify-content: center; color: #dfe9ef;
  background: radial-gradient(circle at 50% 35%, var(--enamel-hi), var(--enamel) 50%, var(--enamel-dk)); border: 2px solid #9aa7b0; box-shadow: 0 0 0 1px #000, inset 0 2px 3px #fff4, inset 0 -3px 6px #0009; }
button.md:hover:not([disabled]) { border-color: var(--gold-hi); }
button.md.sm { width: 26px; height: 26px; }
.br-nomethod { color: var(--dim); font-size: 12px; display: inline-flex; gap: 4px; align-items: center; }
.br-sub { display: none; flex-direction: column; gap: 4px; padding: 4px 0 6px 18px; border-left: 2px solid var(--gold-lo); margin-left: 34px; }
.br-type.open > .br-sub, .br-sub.on { display: flex; }
.br-it { background: var(--noise), linear-gradient(180deg, #363f46, #172027); border: 1px solid #00000080; box-shadow: inset 0 1px 0 #ffffff0d, 0 1px 3px #0009; padding: 5px 6px; display: flex; flex-direction: column; gap: 5px; }
.br-it-h { display: flex; gap: 8px; align-items: center; }
.br-st { flex: 1; min-width: 0; justify-content: flex-start; border-radius: 3px; padding: 2px 10px 2px 4px; font-size: 14px; color: #e9e0c9;
  background: linear-gradient(180deg, #33455a, #3e4751); border: 1px solid #0008; box-shadow: inset 0 1px 0 #fff2; white-space: nowrap; overflow: hidden; }
.br-st .flag { display: inline-block; width: 20px; height: 13px; border: 1px solid #000; box-shadow: inset 0 0 0 1px #fff3; flex: none; }
.br-res .ic { border-radius: 50%; border: 1px solid var(--gold-lo); background: #0005; }
.br-sm { display: inline-flex; gap: 3px; } .br-sm:empty { display: none; }
.br-sm .chip { font-size: 11px; padding: 0 5px 0 3px; }
.br-lv { display: inline-flex; flex-direction: column; align-items: center; gap: 1px; min-width: 64px; padding: 1px 6px 3px; background: #0006; border: 1px solid #6f603866; border-radius: 3px; text-decoration: none; }
.br-lv b { font: 700 13px var(--serif); line-height: 1.1; }
.br-lv .seg { display: flex; gap: 2px; }
.br-lv .seg i { width: 9px; height: 5px; border-radius: 1px; background: linear-gradient(90deg, #6fb6de calc(var(--f) * 100%), #e08c5c calc(var(--f) * 100%)); box-shadow: inset 0 0 0 1px #0006; }
.br-own { display: grid; place-items: center; width: 26px; height: 26px; border-radius: 50%; background: radial-gradient(circle at 50% 35%, #6a5a34, #2c2412); border: 1px solid var(--gold); color: var(--gold-hi); }
.br-it-b { display: flex; gap: 10px; align-items: center; }
.br-tiles { display: flex; gap: 5px; flex-wrap: wrap; }
.br-tile { position: relative; display: grid; place-items: center; width: 44px; height: 44px; border-radius: 3px; background: linear-gradient(180deg, #3a3426, #211d17); border: 1px solid #5a4e30; box-shadow: inset 0 1px 0 #fff2, 0 1px 2px #000a; opacity: .7; }
.br-tile.on { opacity: 1; border-color: var(--gold-hi); box-shadow: 0 0 0 1px #000, 0 0 8px #e6c66f66, inset 0 1px 0 #fff4; }
.br-tile.lk { opacity: .4; filter: grayscale(.8); }
.br-tile i { position: absolute; right: 1px; bottom: 0; color: var(--dim); } .br-tile i.ck { color: var(--gold-hi); right: 1px; top: 0; bottom: auto; }
.br-bars { flex: 1; min-width: 180px; display: flex; flex-direction: column; gap: 4px; }
.bb { position: relative; height: 20px; border-radius: 3px; background: #0a0f13; border: 1px solid #000; box-shadow: inset 0 2px 4px #000; overflow: hidden; text-decoration: none; }
.bb i { position: absolute; left: 0; top: 0; bottom: 0; }
.bb.blue i { background: linear-gradient(180deg, #4d9bb8, #2c6a84 60%, #1f5068); }
.bb.gold i { background: linear-gradient(180deg, #d6a25a, #a8742e 60%, #7c5420); box-shadow: 0 0 6px #e6c66f55; }
.bb b { position: relative; display: flex; gap: 5px; align-items: center; height: 100%; padding: 0 8px; font: 600 12.5px var(--serif); color: #fff; text-shadow: 0 1px 2px #000; }
.bb b small { color: #f6e3a6; font-weight: 400; }
.br-bars.wide { margin-bottom: 6px; }
`;

const CSS = `
.bd-hero { display: flex; gap: 14px; align-items: center; padding: 8px; margin-bottom: 8px; background: var(--noise), var(--damask), linear-gradient(180deg, #4b5861, #374047);
  border: 1px solid var(--gold-lo); box-shadow: inset 0 1px 0 #f6e3a633, 0 2px 6px #000a; }
.bd-hero-b { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.bd-hero h2 { margin: 0; font-size: 21px; color: #f4ecd6; text-shadow: 0 2px 2px #000; }
.bd-hero h2 small { color: var(--dim); font: 400 12px var(--serif); }
.bd-hero-r { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.bd-hero-r .br-st { flex: none; }
.bd-big { display: inline-flex; flex-direction: column; padding: 2px 12px 2px 0; margin-right: 6px; border-right: 1px solid #f6e3a622; }
.bd-big > .num, .bd-big > .br-pf, .bd-big > .na { font: 600 18px var(--serif); }
.bd-big small { color: var(--dim); font-size: 11.5px; }
.bd-strip { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; justify-content: space-between; padding: 6px 8px; margin-bottom: 6px; background: var(--row); border: 1px solid #6f603866; }
.bd-acts { display: flex; gap: 6px; flex-wrap: wrap; }
button.bd-good { padding: 2px 5px; gap: 4px; }
.bd-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0 12px; }
.bd-sect { margin-bottom: 4px; min-width: 0; }
.bd-sect .sect-h { margin: 8px 0 4px; }
.bd-in { padding: 2px 6px; overflow-x: auto; }
.bd-row, .bd-kv { display: flex; gap: 6px; align-items: center; padding: 3px 6px; flex-wrap: wrap; background: linear-gradient(90deg, #ffffff08, transparent); border-bottom: 1px solid #ffffff0a; }
.bd-row > span:not(.ic), .bd-kv > .ic + span { flex: 1; }
.bd-row > .ic, .bd-kv > .ic { width: 18px !important; text-align: center; }
.bd-row.info { color: var(--dim); }
.bd-row.tot { border-top: 1px solid var(--gold-lo); margin-top: 3px; padding-top: 4px; font-weight: 700; background: #0003; }
.bd-row.tot span { display: inline-flex; gap: 5px; align-items: center; }
.bd-hint { color: var(--dim); display: flex; gap: 5px; align-items: center; font-size: 12px; margin-top: 3px; }
.bd-sect .br-sub { margin-left: 0; }
@media (max-width: 700px) { .bd-grid { grid-template-columns: 1fr; } }
`;
const MC_CSS = `.mc-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap: 6px; }
.mc { border: 1px solid #6f603866; border-radius: 3px; padding: 6px 8px; background: #00000022; display: flex; flex-direction: column; gap: 3px; }
.mc.on { border-color: var(--gold-hi); box-shadow: inset 0 0 0 1px #d8b45a55; background: #d8b45a14; }
.mc.lk { opacity: .62; }
.mc-h { display: flex; justify-content: space-between; align-items: center; gap: 6px; } .mc-h b { color: #f4ecd6; }
.mc-r { display: grid; grid-template-columns: 62px 1fr; gap: 4px; align-items: start; font-size: 12.5px; }
.mc-r > span:last-child { display: flex; flex-wrap: wrap; gap: 3px 6px; }
.mc-k { color: var(--dim); display: inline-flex; gap: 3px; align-items: center; }
.mc-st { display: inline-flex; gap: 3px; align-items: center; } .mc-st b { color: #f4ecd6; font-weight: 600; }
.mc-rep { color: var(--warn); display: inline-flex; gap: 3px; align-items: center; } .mc-add { color: var(--dim); display: inline-flex; gap: 3px; align-items: center; }
.mc-p { display: flex; gap: 5px; align-items: baseline; border-top: 1px solid #ffffff12; padding-top: 3px; margin-top: 2px; } .mc-p small { color: var(--dim); }
.mc-d { margin-left: auto; } .mc-d.pos { color: var(--pos); } .mc-d.neg { color: var(--neg); }
.mc-now { color: var(--gold-hi); display: inline-flex; gap: 3px; align-items: center; font-size: 12px; }
.mc-lock { color: var(--dim); display: inline-flex; gap: 3px; align-items: center; font-size: 11.5px; text-align: right; }
.bd-hold { border: 1px solid #c9973a66; background: #c9973a12; border-radius: 3px; padding: 6px 10px; margin: 6px 0; }
.bd-hold-h { color: var(--warn); font-weight: 600; display: flex; gap: 6px; align-items: center; }
.bd-hold ul { margin: 4px 0 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 3px; }
.bd-hold li { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; font-size: 13px; } .bd-hold li > span { flex: 1 1 260px; }
.bd-hold li .gbtn { padding: 1px 6px; min-height: 0; font-size: 12px; }
.mc-note, .mc-why { color: var(--dim); font-size: 12.5px; display: flex; gap: 6px; align-items: center; margin: 0 0 6px; } .mc-why { color: #e8dcc0; }`;

export function injectCss(key, css) {
  if (typeof document === 'undefined') return;
  let st = document.getElementById(key);
  if (!st) { st = document.createElement('style'); st.id = key; document.head.append(st); }
  st.textContent = css;
}

let el = null, ctxR = null, bi = -1, d = {}, dWeek = -1, request = null, mode = 'page';
const ui = { open: new Set(), shut: new Set(), sector: 'all', status: 'all', sort: { key: null, dir: -1 } };
const pageShut = new Set();

async function fetchAll(force = false) {
  if (!el || bi < 0 || mode !== 'page') return;
  const store = ctxR.store;
  if (!force && (dWeek === store.week || request?.week === store.week)) return;
  const token = request = { week: store.week };
  const want = bi, bid = store.lists.buildings[want].id;
  const get = (what, x) => ctxR.detail(what, x).catch((e) => ({ error: e.message }));
  try {
    const [rec, bprofit, buse, decay, bstaff] = await Promise.all([get('building', String(want)), get('explain', `bprofit:${bid}`), get('explain', `buse:${bid}`),
      get('explain', `decay:${bid}`), get('explain', `bstaff:${bid}`)]);
    if (request !== token) return;
    d = { rec, bprofit, buse, decay, bstaff }; dWeek = token.week;
  } finally { if (request === token) request = null; }
  draw();
}

function draw() {
  if (!el || !ctxR.store.snap) return;
  const head = el.querySelector('.bd-head'), body = el.querySelector('.bd-body');
  if (mode === 'registry') {
    head.innerHTML = '';
    const m = registryModel(ctxR.store, ctxR.tables, ctxR.me, { sector: ui.sector, status: ui.status });
    body.innerHTML = registryHtml(m, { ...ui, known: knownFn(ctxR.store, ctxR.me) });
    return;
  }
  if (bi < 0) { head.innerHTML = ''; body.innerHTML = `<p>${icon('info')}This building is no longer available.</p>`; return; }
  head.innerHTML = headerHtml(ctxR.store, ctxR.tables, bi);
  if (pendingMethod && d.rec?.method === pendingMethod) pendingMethod = null;
  body.innerHTML = pageHtml(ctxR.store, ctxR.tables, ctxR.me, bi, d, { shut: pageShut, good: ctxR.args?.good, role: ctxR.args?.role, pending: pendingMethod });
}

function onClick(e) {
  const so = e.target.closest('[data-sort-scope="registry"]');
  if (so) { ui.sort = nextSort(ui.sort, so.dataset.sort, so.dataset.sort !== 'name'); draw(); return; }
  const js = e.target.closest('[data-jump-sect]');
  if (js && el.contains(js)) { const k = js.dataset.jumpSect; pageShut.delete(k); draw(); el.querySelector(`[data-toggle-sect="${k}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }); return; }
  const ng = e.target.closest('[data-nudge],[data-nudge-cancel]');
  if (ng && el.contains(ng)) { nudge(ng); return; }
  const sm = e.target.closest('[data-set-method]');
  if (sm && el.contains(sm)) { switchMethod(sm); return; }
  const si = e.target.closest('[data-set-idle]');
  if (si && el.contains(si) && !si.disabled) { setIdle(si.dataset.setIdle); return; }
  const ob = e.target.closest('[data-open-building]');
  if (ob && el.contains(ob)) { ctxR.open('building', { building: ob.dataset.openBuilding, good: ctxR.args?.good, role: ctxR.args?.role }); return; }
  const tt = e.target.closest('[data-toggle-type]');
  if (tt) { const k = tt.dataset.toggleType; if (ui.open.has(k)) ui.open.delete(k); else ui.open.add(k); draw(); return; }
  const ts = e.target.closest('[data-toggle-sect]');
  if (ts) { const set = mode === 'page' ? pageShut : ui.shut, k = ts.dataset.toggleSect; if (set.has(k)) set.delete(k); else set.add(k); draw(); return; }
  const fs = e.target.closest('[data-f-sector]');
  if (fs) { ui.sector = fs.dataset.fSector; draw(); return; }
  const fst = e.target.closest('[data-f-status]');
  if (fst) { ui.status = fst.dataset.fStatus; draw(); }
}

function nudge(btn) {
  const bdRec = ctxR.store.lists.buildings[bi];
  if (!bdRec) return;
  const bname = typeName(ctxR.tables, bdRec.type), nu = d.rec?.nudges;
  let args, title, body;
  if (btn.dataset.nudgeCancel != null) {
    args = { cancel: Number(btn.dataset.nudgeCancel) };
    title = `Stop ${btn.dataset.nudgeWhat}?`;
    body = `<p>${icon('info')}The treasury stops paying from the next week.</p>`;
  } else if (btn.dataset.nudge === 'subsidy') {
    args = { kind: 'subsidy', type: bdRec.type, rate: 0.05 };
    title = `Subsidise every ${bname}?`;
    body = `<p>${icon('coin')}Each week the treasury pays every private ${esc(bname)} in your nation 5% of its sales, booked on the Subsidies spending line. Their profit rises by the same amount, so owners expect a better return when they choose what to build.</p>`
      + `<p>${icon('info')}At most ${esc(num(nu?.subsidyMax ?? 2))} building types can be subsidised at once. You can stop it at any time from any of their pages.</p>`;
  } else {
    args = { kind: 'guarantee', building: bdRec.id };
    title = `Guarantee this ${bname}'s return?`;
    body = `<p>${icon('shield')}For ${esc(num(nu?.guaranteeYears ?? 20))} years, whenever its profit falls short of ${esc(pct(nu?.guaranteeReturn ?? 0.05))} a year of its book value (${esc(money(nu?.book ?? 0))}), the treasury pays the difference.</p>`
      + `<p>${icon('warning')}The guarantees you hold may not exceed 2 years of tax revenue in book value.</p>`;
  }
  import('../kit/dialog.js').then(({ openDialog }) => openDialog({ title, icon: 'coin', body,
    actions: [{ label: 'Take the decision', icon: 'check', kind: 'info', onClick: () => { ctxR.send({ kind: 'nudge', args: { ...args, buildingName: bname } }); } }, { label: 'Cancel', icon: 'cross' }] })).catch(() => {});
}

function setIdle(op) {
  const bdRec = ctxR.store.lists.buildings[bi];
  if (!bdRec) return;
  const bname = typeName(ctxR.tables, bdRec.type), idle = op === 'idle';
  import('../kit/dialog.js').then(({ openDialog }) => openDialog({ title: idle ? `Idle one level of the ${bname}?` : `Reopen one level of the ${bname}?`,
    icon: idle ? 'gear-idle' : 'gear-run',
    body: idle
      ? `<p>${icon('coin')}An idle level pays no wages and no upkeep, but idle levels wear away slowly.</p><p>${icon('lock')}Owners will not reopen a level you idled; reopen it yourself when you want it back.</p>`
      : `<p>${icon('worker')}One idle level runs again and hires its staff from next week.</p>`,
    actions: [{ label: idle ? 'Idle a level' : 'Reopen a level', icon: 'check', kind: 'info',
      onClick: () => { ctxR.send({ kind: 'set_idle', args: { building: bdRec.id, op, buildingName: bname } }); } }, { label: 'Cancel', icon: 'cross' }] })).catch(() => {});
}

let pendingMethod = null;
function switchMethod(btn) {
  const bdRec = ctxR.store.lists.buildings[bi];
  if (!bdRec) return;
  const method = btn.dataset.setMethod, name = btn.dataset.methodName, dP = Number(btn.dataset.dprofit);
  const bname = typeName(ctxR.tables, bdRec.type);
  const go = () => {
    pendingMethod = method;
    ctxR.send({ kind: 'set_method', args: { building: bdRec.id, method, methodName: name, buildingName: bname } });
    draw();
  };
  import('../kit/dialog.js').then(({ openDialog }) => openDialog({ title: `Switch to ${name}?`, icon: 'gear-run',
    body: `<p>${icon('wrench')}The ${esc(bname)} retools: its output is ${esc(pct(d.rec?.methods?.retoolShare ?? 0.5))} for ${esc(num(d.rec?.methods?.retoolWeeks ?? 4))} weeks while inputs are still bought in full.</p>`
      + `<p>${icon('coin')}Expected change at today's prices once retooled: <b>${Number.isFinite(dP) ? esc(signed(money, dP)) : '—'}</b> a week.</p>`
      + `<p>${icon('timer')}No further change for 8 weeks.</p>`,
    actions: [{ label: 'Switch', icon: 'check', kind: 'info', onClick: go }, { label: 'Cancel', icon: 'cross' }] })).catch(() => {});
}

export function captureVisit() {
  return { sector: ui.sector, status: ui.status, sort: ui.sort, open: [...ui.open], shut: [...ui.shut], pageShut: [...pageShut] };
}

export function restoreVisit(data) {
  if (!data) return;
  ui.sector = data.sector;
  ui.status = data.status;
  if (data.sort) ui.sort = data.sort;
  ui.open = new Set(data.open);
  ui.shut = new Set(data.shut);
  pageShut.clear();
  for (const key of data.pageShut) pageShut.add(key);
}

export function mount(target, ctx) {
  pageShut.clear();
  injectCss('css-brow', ROW_CSS);
  injectCss('css-building', CSS + SORT_CSS + `table.bd-sup { width: 100%; } table.bd-sup tr.bd-sh th { text-align: left; color: var(--gold-hi); padding-top: 6px; } table.bd-sup tr.bd-hint td { color: var(--dim); padding: 0 6px 4px; }
.bd-gos { display: inline-flex; gap: 3px; flex-wrap: wrap; align-items: center; } .bd-go { padding: 1px 4px; min-height: 0; background: none; box-shadow: none; border-color: #6f603866; gap: 2px; } .bd-go:hover:not([disabled]) { border-color: var(--gold-hi); background: #ffffff10; } .bd-go.gb { border: none; padding: 0; } .bd-go small { font-size: 10.5px; color: var(--gold-hi); }
.br-sortable > span, .br-c2 > span { padding: 1px 4px; border-radius: 2px; } .br-c2 { display: inline-flex; gap: 4px; }`);
  el = target; ctxR = ctx; d = {}; dWeek = -1; pendingMethod = null;
  injectCss('css-mcards', MC_CSS);
  mode = ctx.args?.building == null ? 'registry' : 'page';
  bi = buildingIndex(ctx.store, ctx.args, ctx.me);
  el.innerHTML = `<section class="bd" data-screen="building"><div class="bd-head"></div><div class="bd-body"></div></section>`;
  el.addEventListener('click', onClick);
  if (mode === 'page' && bi >= 0) ctx.bus.emit('select', { type: 'building', id: ctx.store.lists.buildings[bi].id });
  if (ctx.store.snap) { draw(); fetchAll(true); }
}

export function update(snap, ctx) {
  if (!el) return;
  ctxR = { ...ctxR, ...ctx };
  draw();
  fetchAll(false);
}

export function unmount() { el?.removeEventListener('click', onClick); el = null; request = null; d = {}; }
