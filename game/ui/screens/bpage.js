// Building page (side panel) and method comparison (UI rework step 4, docs/ledger/UI-REWORK.md s.4; pictures: reference/ui/mockups/
// building-page.png, method-compare.png). Top to bottom: header (tile, name, state, status, owner bar, rank) and stat tiles; Process
// (inputs -> outputs with price chips, in £ a week, lines that add up to the profit); what holds it back; method slots; tabs History /
// Workforce / Owners / Modifiers. A method slot opens the comparison: one two-line row per method (output <- inputs, staff, profit at
// today's prices, change against the active one, break-even wage, switch bill, ramp, locked by), with a V3-style prediction card on hover
// (balance, goods with price before -> after, jobs, switch bill and ramp; click pins it).
//
// Pure parts (Node-testable): pageHtml, headerHtml, processHtml, methodSlotsHtml, compareHtml, predictCard, predictHtml, tabHtml, priceAfter.
// The controller (createPage) fetches the `building` detail, the explain entries and the 52-week rings once a week while open.

import { esc } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { money, num, pct, ok, DASH, ARROW, MINUS, signed, kHeads } from '../kit/fmt.js';
import { table } from '../kit/table.js';
import { priceChip } from '../kit/pricechip.js';
import { ownerBar } from '../kit/buildrow.js';
import { histChart, seriesOf, bindHistCharts } from '../kit/histchart.js';
import { CEILING } from '../../core/market/shortage.js';
import { value, chip } from '../kit/chips.js';
import { goodName, stateName, priceId } from '../kit/pricetip.js';
import { methodCostHtml, hiresHtml, rampNote } from '../kit/peasants.js';
import { holdBackHtml, nudgeBtns, levelsHtml, ledgerHtml } from './building.js';
import { siteModel, rankOf, methodRows, methodIconId, processOf, typeName, v3Productivity, productivityAverages } from './bmodel.js';

export const UI = { tab: 'history', compare: false };

const num1 = (v) => num(v, Math.abs(v) < 10 && v !== Math.trunc(v) ? 1 : 0);
const sgn = (v, f = money) => (Math.abs(v) < 0.005 ? '±0' : `${v > 0 ? '+' : MINUS}${f(Math.abs(v))}`);
const upDown = (v) => (Math.abs(v) < 0.005 ? '·' : v > 0 ? ARROW.up : ARROW.down);
const toneOf = (v) => (Math.abs(v) < 0.005 ? '' : v > 0 ? 'rt-up' : 'rt-down');

/** priceAfter(price, base, supply, demand, dSupply, dDemand) -> the price the market clearing rule would quote after the change
 *  (core/market/clearing.js targetPrice: base x (1 + 0.75 x (buy - sell) / min(buy, sell)), between 0.25x and the ceiling). */
export function priceAfter(base, supply, demand, dSupply = 0, dDemand = 0) {
  const sell = Math.max(0, supply + dSupply), buy = Math.max(0, demand + dDemand);
  if (!(base > 0)) return null;
  if (buy <= 0 && sell <= 0) return base;
  if (buy <= 0) return base * 0.25;
  if (sell <= 0) return base * CEILING;
  return Math.min(base * CEILING, Math.max(base * 0.25, base * (1 + 0.75 * (buy - sell) / Math.min(buy, sell))));
}

// ---------------------------------------------------------------- the page

const goodsInfo = (store, tables, site) => {
  const A = store.snap?.arrays ?? {}, gids = store.static?.ids?.goods ?? [], nG = gids.length, s = site.stateIdx;
  return (g) => {
    const gi = gids.indexOf(g), k = s * nG + gi;
    return gi < 0 ? { price: null, base: null } : { gi, price: A.price?.[k], base: A.goodsLocalBase?.[k] ?? store.static?.goodsBase?.[gi] ?? tables?.goods?.rows?.find((r) => r.id === g)?.basePrice, supply: A.supply?.[k], demand: A.demand?.[k] };
  };
};

export function headerHtml(site, rank, ownerWords) {
  const idle = site.statusId;
  const st = `<span class="bp-st bp-${esc(idle)}">${icon(idle === 'running' ? 'gear-run' : idle === 'losing' ? 'cracked-coin' : idle === 'mothballed' ? 'gear-idle' : 'warning', { size: 13 })}${esc(site.status)}</span>`;
  return `<header class="bp-head"><span class="bp-art">${icon(`b-${site.type}`, { size: 72, label: site.typeName })}<b title="levels built${site.building > 0 ? ' + being built' : ''}">${num(site.levels)}${site.building > 0 ? `+${num(site.building)}` : ''}</b></span>`
    + `<div class="bp-id"><h2>${esc(site.typeName)}</h2><div class="bp-chips"><a role="link" tabindex="0" class="bp-state" data-open="state" data-args="${esc(JSON.stringify({ state: site.stateId, tab: 'buildings' }))}">${icon('flag', { size: 13 })}${esc(site.stateName)} ↗</a>${st}`
    + (rank?.of > 1 ? `<span class="bp-rank" title="Rank among your ${esc(site.typeName)} sites by profit a week">${icon('trend', { size: 13 })}#${num(rank.rank)} of ${num(rank.of)}</span>` : '') + `</div>`
    + `<div class="bp-own">${ownerBar(site.owner)}<small>${esc(ownerWords)}</small></div></div>`
    + `<div class="bp-btns">${site.buildable ? `<button type="button" data-build-direct="${esc(JSON.stringify({ type: site.type, state: site.stateId }))}" title="Build one more level here">${icon('crane', { size: 14 })}Build more</button><button type="button" data-open="planner" data-args="${esc(JSON.stringify({ type: site.type, state: site.stateId, plan: true }))}" title="Choose where and how many in Construction">${icon('flag', { size: 14 })}Choose a state</button>` : ''}`
    + `<button type="button" data-open="map" data-args="${esc(JSON.stringify({ overlay: 'room', type: site.type }))}" title="Room and return for this type on the map">${icon('map', { size: 14 })}Show on map</button>`
    + `<button type="button" data-watch='${esc(JSON.stringify({ kind: 'building', building: site.id }))}' title="Pin its weekly profit in the Outliner">${icon('pin', { size: 14 })}Pin</button></div></header>`;
}

/** v3Figures(site, avg) -> Victoria 3's figures for a building: productivity (£ per worker a year), and profitability = its
 *  productivity against the worker-weighted average of its type and of every building in the world (+25% = a quarter above). */
export function v3Figures(site, avg) {
  const prod = v3Productivity(site.revenue, site.inputs, site.heads), ty = avg?.byType?.get(site.type);
  const rel = (a) => (ok(prod) && ok(a) && a > 0 ? prod / a - 1 : null);
  return { prod, vsType: rel(ty?.avg), vsAll: rel(avg?.all), typeAvg: ty?.avg ?? null, allAvg: avg?.all ?? null,
    rankType: ty?.rank?.get(site.id) ?? null, ofType: ty?.count ?? 0, rankAll: avg?.rankAll?.get(site.id) ?? null, ofAll: avg?.count ?? 0 };
}

const signPct = (v) => `${v >= 0 ? '+' : MINUS}${pct(Math.abs(v))}`;

function tiles(site, A, avg) {
  const t = (cls, big, small, tip, attrs = '') => `<div class="st ${cls}" title="${esc(tip)}"${attrs}><b>${big}</b><span>${small}</span></div>`;
  const p = site.profitWeek, v = v3Figures(site, avg), tn = site.typeName;
  const profTip = `Profitability: this building's Productivity against the average ${tn} in the world`
    + (ok(v.typeAvg) ? ` (${money(v.typeAvg)} a year)` : '') + (v.rankType ? `; #${v.rankType} of ${v.ofType} ${tn}` : '') + '.'
    + (ok(v.vsAll) ? ` Against every building in the world: ${signPct(v.vsAll)}${ok(v.allAvg) ? ` (average ${money(v.allAvg)} a year)` : ''}${v.rankAll ? `; #${v.rankAll} of ${v.ofAll}` : ''}.` : '');
  return `<div class="bl-tiles bp-tiles">`
    + t(p >= 0 ? 'pos' : 'neg', ok(p) ? `${p >= 0 ? ARROW.up : ARROW.down} ${esc(money(p))}` : DASH, 'balance/wk', 'Balance last week: revenue − inputs − wages − upkeep. Split between the owners and the cash the building keeps.', ` data-explain="bprofit:${esc(site.id)}" tabindex="0"`)
    + t('', ok(v.prod) ? esc(money(v.prod)) : DASH, 'productivity/yr per 1k workers', 'Productivity (as in Victoria 3) = (revenue − inputs) ÷ workers × 52: the value 1,000 workers add in a year. Set it against their wages (Wages line below) to see the balance.')
    + t(v.vsType > 0 ? 'pos' : v.vsType < 0 ? 'neg' : '', ok(v.vsType) ? `${esc(signPct(v.vsType))}${ok(v.vsAll) ? ` <small>${esc(signPct(v.vsAll))} all</small>` : ''}` : DASH, `profitability vs ${esc(tn)}`, profTip)
    + t('', ok(site.revenue) ? esc(money(site.revenue)) : DASH, 'revenue/wk', 'Revenue: what it sold last week')
    + t('gold', ok(A.bCash) ? esc(money(A.bCash)) : DASH, 'cash', 'Cash the building holds')
    + `</div>`;
}

/** processHtml(store, tables, site, proc) -> inputs, outputs, wages, upkeep and the balance; lines add up to the profit. */
export function processHtml(store, tables, site, proc) {
  if (!proc) return `<section class="bp-sec"><h3>${icon('gear-run', { size: 16 })}Process</h3><p class="na">${icon('info')}Family plots make food for the household: nothing is bought or sold.</p></section>`;
  const info = goodsInfo(store, tables, site), sid = site.stateId;
  const line = (x, sign) => {
    const g = info(x.good);
    return `<tr><td class="bp-g">${icon(`g-${x.good}`, { size: 18, label: x.name })}${esc(x.name)}</td><td class="n">${esc(num1(x.qty))}</td><td>${priceChip(g.price, g.base, { good: x.good, name: x.name, explain: priceId(sid, x.good) })}</td><td class="n ${sign > 0 ? 'rt-up' : 'rt-down'}">${sign > 0 ? '+' : MINUS}${esc(money(x.value))}</td></tr>`;
  };
  const heads = ok(site.heads) ? site.heads : null, avg = heads > 0 ? proc.wages * 1000 / heads : null;   // £ a week per 1,000 workers, the game's wage unit
  const bal = proc.profit;
  const sum = `${money(proc.revenue)} − ${money(proc.inputCost)} − ${money(proc.wages)} − ${money(proc.upkeep)}`;
  return `<section class="bp-sec bp-proc"><h3>${icon('gear-run', { size: 16 })}Process<span class="bp-thr" data-explain="buse:${esc(site.id)}" tabindex="0" title="What limits its output: input supply, staff and wear. Click to pin the breakdown.">${icon('gauge', { size: 13 })}Output <b>${esc(pct(Math.min(1, proc.throughput)))}</b> ⓘ</span></h3>`
    + `<table class="bp-pt"><thead><tr><th>Inputs</th><th class="n">per wk</th><th>Price</th><th class="n">£</th></tr></thead><tbody>`
    + (proc.inputs.length ? proc.inputs.map((x) => line(x, -1)).join('') : `<tr><td colspan="4" class="na">No inputs: it makes goods from labour and land.</td></tr>`)
    + `<tr class="bp-band"><th colspan="4">Outputs</th></tr>`
    + (proc.outputs.length ? proc.outputs.map((x) => line(x, 1)).join('') : `<tr><td colspan="4" class="na">Nothing made last week.</td></tr>`)
    + `<tr><td class="bp-g">${icon('worker', { size: 18, label: 'wages' })}Wages <small>${ok(heads) ? `${esc(kHeads(heads / 1000))} staff${ok(avg) ? ` · avg ${esc(money(avg))} per 1k a week` : ''}` : ''}</small></td><td></td><td></td><td class="n rt-down">${MINUS}${esc(money(proc.wages))}</td></tr>`
    + `<tr><td class="bp-g">${icon('wrench', { size: 18, label: 'upkeep' })}Upkeep <small>${num(site.levels)} levels</small></td><td></td><td></td><td class="n rt-down">${MINUS}${esc(money(proc.upkeep))}</td></tr>`
    + `<tr class="bp-bal"><td colspan="3">Balance per week <small>= ${esc(sum)}</small></td><td class="n ${toneOf(bal)}"><b class="ar">${upDown(bal)}</b>${esc(sgn(bal))}</td></tr></tbody></table></section>`;
}

/** methodSlotsHtml(tables, site, rec) -> one slot per method group (the tables have one chain per type): the active method, click opens the comparison. */
export function methodSlotsHtml(tables, site, rec) {
  const ms = methodRows(tables, site.type);
  if (!ms.length) return '';
  const active = ms.find((m) => m.id === site.methodId) ?? ms[0];
  const groups = rec?.methods?.groups ?? [];
  if (groups.some((g) => g.group !== 'technique')) return groupSlotsHtml(tables, site, rec, groups);   // TECH-REWORK s.2: one slot per group
  const cards = rec?.methods?.cards ?? [];
  const locked = cards.filter((c) => !c.open && !c.current);
  const more = ms.length - 1;
  const slot = (m, on, lk, tip) => `<button type="button" class="bp-slot${on ? ' on' : ''}${lk ? ' lk' : ''}" data-compare="1" title="${esc(tip)}">${icon(methodIconId(ms.find((x) => x.id === m.id) ?? m), { size: 34, label: m.name })}<span><small>Method</small><b>${esc(m.name)}</b>${on ? `<em>${icon('check', { size: 11 })}active</em>` : lk ? `<em>${icon('lock', { size: 11 })}${esc(m.needsText || (m.needs ?? []).join(', '))}</em>` : ''}</span></button>`;
  const next = cards.find((c) => !c.current && !c.open);
  const fresh = freshOf(cards, cards.find((c) => c.current) ?? cards[0]);
  const first = fresh.length ? slot(active, true, false, `Compare this method with the others\nNew from technology: ${fresh.map((c) => c.name).join(', ')}`)
    .replace(/<em>.*?<\/em>/, `<em class="bp-new">${icon('rp', { size: 11 })}new: ${esc(fresh.map((c) => c.name).join(', '))}</em>`).replace(/<\/button>$/, '<i class="bp-dot" aria-label="new method available"></i></button>')
    : slot(active, true, false, 'Compare this method with the others');
  return `<section class="bp-sec"><h3>${icon('gear-run', { size: 16 })}Methods<small>one slot per method group · click opens the comparison</small></h3><div class="bp-slots">${first}`
    + (next ? slot({ id: next.id, name: next.name, needsText: next.needsText, needs: next.needs }, false, true, `${next.name}: locked`) : '')
    + `</div>${more > 0 ? `<p class="bp-more"><button type="button" class="lnk" data-compare="1">${icon('scales', { size: 13 })}Compare ${num(ms.length)} methods</button>${locked.length ? ` <small>${num(locked.length)} locked by technology</small>` : ''}</p>` : ''}</section>`;
}

// ---------------------------------------------------------------- tabs

function historyTab(series) {
  if (!series) return `<p class="na">${icon('timer')}loading…</p>`;
  const from = series.fromWeek ?? 0;
  const big = histChart([{ label: 'profit', values: series.profit ?? [] }], { fromWeek: from, base: 0, width: 400, height: 120, title: 'Profit per week', fmt: money });
  const out = histChart([{ label: 'output', values: series.made ?? [], color: '#d98fb0' }], { fromWeek: from, width: 196, height: 70, title: 'Output a week', fmt: (v) => num1(v) });
  const staff = histChart([{ label: 'staff', values: (series.emp ?? []).map((v) => (ok(v) ? v * 1000 : null)), color: '#78b4e6' }], { fromWeek: from, width: 196, height: 70, title: 'Staff', fmt: (v) => num(Math.round(v)) });
  return `${big}<div class="bp-two">${out}${staff}</div>`;
}

function workforceTab(rec, site, tables) {
  if (!rec) return `<p class="na">${icon('timer')}loading…</p>`;
  const rows = (rec.workforce ?? []).map((w) => ({ key: w.prof, cells: {
    p: `${icon('worker', { size: 14 })}${esc(w.name)}`, s: `${esc(kHeads(w.employed))} / ${esc(kHeads(w.need))}`, w: esc(money(w.wage)), l: ok(w.sol) ? esc(num(w.sol, 0)) : DASH,
    g: w.spend.length ? w.spend.map((x) => `<span title="${esc(goodName(tables, x.good))}: ${esc(money(x.value))} a week">${icon(`g-${x.good}`, { size: 16, label: goodName(tables, x.good) })}</span>`).join('') : DASH } }));
  return table({ sortId: 'bp-work', cls: 'bp-wt', cols: [{ key: 'p', label: 'Profession', sort: true }, { key: 'w', label: 'Wage/wk', sort: true, num: true, title: 'The going wage a week in this state' }, { key: 's', label: 'Staff', sort: true, num: true, title: 'Employed / needed' },
    { key: 'l', label: 'SoL', sort: true, num: true, title: 'Standard of living of that group' }, { key: 'g', label: 'Spends on', title: 'The goods that profession spent most on last week' }], rows: rows.map((r) => ({ ...r, cells: { ...r.cells } })), empty: 'No hired staff' })
    + (rec.hires ? hiresHtml(rec.hires) : '') + (rec.staffFill != null ? `<p class="bp-note">${icon('worker')}Jobs filled <b>${esc(pct(rec.staffFill))}</b></p>` : '');
}

function ownersTab(rec, site, store, tables, me, d) {
  if (!rec) return `<p class="na">${icon('timer')}loading…</p>`;
  const OWNER_TYPE = { 1: 'a building', 2: 'pops', 3: 'private owners (Aristocrats and Capitalists)', 4: 'the state', 5: 'traders', 7: 'overseas' };
  const loans = table({ sortId: 'bd-loans', cols: [{ key: 'k', sort: true, label: 'Loan' }, { key: 'p', sort: true, label: 'Owed', num: true }, { key: 'r', sort: true, label: 'Rate', num: true }, { key: 'w', sort: true, label: 'A week', num: true }],
    rows: (rec.loans ?? []).map((L) => ({ key: String(L.id), cells: { k: `${icon('bank')}${esc(L.kind ?? 'loan')}${L.foreign ? ` ${chip('info', 'foreign', { icon: 'flag' })}` : ''}`, p: value(L.principal, 'money'), r: value(L.rate, 'pct', { icon: 'trend' }), w: value(L.weekly, 'money') } })), empty: 'No loans' });
  const A = store.snap?.arrays ?? {}, i = site.i;
  return `<div class="bp-kv"><span>${icon('ig')}Owned by</span><b>${esc(OWNER_TYPE[rec.owners?.type] ?? 'owners')}</b></div>`
    + `<div class="bp-kv"><span>${icon('coin')}Cash</span><b>${esc(ok(A.bCash?.[i]) ? money(A.bCash[i]) : DASH)}</b></div>`
    + `<div class="bp-kv"><span>${icon('bank')}Debt (loans + arrears)</span><b>${esc(ok(A.bDebt?.[i]) ? money(A.bDebt[i]) : DASH)}</b></div>`
    + loans
    + `<div class="bp-acts">${nudgeBtns(rec.nudges, me, typeName(tables, site.type))}</div>${levelsHtml(rec.levels)}`;
}

function modifiersTab(d, site, store) {
  const A = store.snap?.arrays ?? {}, i = site.i, line = (ic, label, val, src) => `<div class="bp-mod">${icon(ic, { size: 14 })}<span>${esc(label)}</span><b>${val}</b><small>${esc(src)}</small></div>`;
  const outM = A.bOutM?.[i], uf = A.bUpkFill?.[i], built = A.bBuilt?.[i], cap = A.bCap?.[i];
  const lost = ok(built) && built > 0 && ok(cap) ? Math.max(0, built - cap) / built : null;
  return `<div class="bp-mods">`
    + line('gauge', 'Output run', esc(pct(Math.min(1, A.bRun?.[i] ?? 0))), 'staff, inputs and idle levels (below)')
    + (ok(outM) ? line('warning', 'Turmoil, laws and events', outM >= 0.995 ? '±0' : `${MINUS}${esc(pct(1 - outM))}`, 'Interest Groups, laws, strikes') : '')
    + (ok(uf) ? line('wrench', 'Upkeep crew at work', esc(pct(uf)), 'workers who keep it up; unmanned it wears') : '')
    + (lost != null ? line('wrench', 'Capacity worn away', lost > 0.005 ? `${MINUS}${esc(pct(lost))}` : '±0', 'idle weeks and missing upkeep') : '')
    + `</div>${ledgerHtml(d.buse)}${ledgerHtml(d.decay)}${d.bstaff ? ledgerHtml(d.bstaff) : ''}`;
}

export const TABS = [['history', 'History', 'trend'], ['workforce', 'Workforce', 'worker'], ['owners', 'Owners', 'ig'], ['modifiers', 'Modifiers', 'scales']];

export function tabHtml(tab, ctx) {
  const { rec, site, store, tables, me, d, series } = ctx;
  const body = tab === 'workforce' ? workforceTab(rec, site, tables) : tab === 'owners' ? ownersTab(rec, site, store, tables, me, d) : tab === 'modifiers' ? modifiersTab(d, site, store) : historyTab(series);
  return `<section class="bp-sec bp-tabs"><div class="bp-tabbar" role="tablist">${TABS.map(([k, label, ic]) => `<button type="button" role="tab" aria-selected="${tab === k}" class="${tab === k ? 'on' : ''}" data-tab="${k}">${icon(ic, { size: 14 })}${label}</button>`).join('')}</div><div class="bp-tabbody">${body}</div></section>`;
}

/** lockTextOf(card) -> why a card cannot be chosen now: the technology it needs, or the group step a gate names ("needs Steam engine here"); '' when open. */
export const lockTextOf = (c) => (c.open || c.current ? '' : c.lock?.code === 'gate' ? c.lock.text : c.lock?.text ?? `needs ${c.needsText ?? ''}`);

/** freshOf(cards, on) -> the group's options a technology opened (not start options) that rank above the active one and are not in
 *  use: the slot's dot (Victoria 3 style: where the player sees what a new technology did). */
export const freshOf = (cards, on) => cards.filter((c) => c.open && !c.current && (c.needs ?? []).length > 0 && (c.step ?? c.order ?? 0) > (on?.step ?? on?.order ?? 0));

/** groupSlotsHtml(tables, site, rec, groups) -> one slot per method group (technique, power, labour saving, secondary): the active option, and the next locked one with its reason. */
function groupSlotsHtml(tables, site, rec, groups) {
  const slots = groups.map((g) => {
    const on = g.cards.find((c) => c.current) ?? g.cards[0], next = g.cards.find((c) => !c.current && !c.open && c.step > on.step) ?? g.cards.find((c) => !c.current && !c.open);
    const art = g.group === 'technique' ? methodIconId(methodRows(tables, site.type).find((x) => x.id === on.id) ?? on) : (site.pms?.find((x) => x.group === g.group)?.icon ?? 'gear-run');
    const fresh = freshOf(g.cards, on);
    return `<button type="button" class="bp-slot on" data-compare="1" title="${esc(`${g.label}: ${on.name}${fresh.length ? `\nNew from technology: ${fresh.map((c) => c.name).join(', ')}` : ''}`)}">${icon(art, { size: 34, label: on.name })}<span><small>${esc(g.label)}</small><b>${esc(on.name)}</b>`
      + (fresh.length ? `<em class="bp-new">${icon('rp', { size: 11 })}new: ${esc(fresh.map((c) => c.name).join(', '))}</em>`
        : next ? `<em title="${esc(next.name)}">${icon('lock', { size: 11 })}${esc(next.name)} ${esc(lockTextOf(next))}</em>` : `<em>${icon('check', { size: 11 })}active</em>`)
      + `</span>${fresh.length ? '<i class="bp-dot" aria-label="new method available"></i>' : ''}</button>`;
  });
  const locked = groups.reduce((a, g) => a + g.cards.filter((c) => !c.open && !c.current).length, 0), total = groups.reduce((a, g) => a + g.cards.length, 0);
  return `<section class="bp-sec"><h3>${icon('gear-run', { size: 16 })}Methods<small>one slot per method group · click opens the comparison</small></h3><div class="bp-slots">${slots.join('')}</div>`
    + `<p class="bp-more"><button type="button" class="lnk" data-compare="1">${icon('scales', { size: 13 })}Compare ${num(total)} methods</button>${locked ? ` <small>${num(locked)} locked</small>` : ''}</p></section>`;
}

// ---------------------------------------------------------------- the method comparison

/** predictCard(card, cur, store, tables, site, lvl) -> the V3-style prediction for switching to `card`:
 *  { balance: [now, after], made: [{ good, qty:[a,b], price:[a,b] }], used: [...], jobs: [{ prof, delta }], upkeep: [a, b], bill, ramp } */
export function predictCard(card, cur, store, tables, site) {
  const info = goodsInfo(store, tables, site);
  const goods = new Set([...card.outputs.map((x) => x.good), ...card.inputs.map((x) => x.good), ...cur.outputs.map((x) => x.good), ...cur.inputs.map((x) => x.good)]);
  const q = (xs, g, f = 'qty') => xs.find((x) => x.good === g)?.[f] ?? 0;
  const px = new Map();
  let after = -(card.wages ?? 0) - (card.upkeep ?? 0);
  for (const g of goods) {
    const i = info(g), dS = q(card.outputs, g) - q(cur.outputs, g), dD = q(card.inputs, g) - q(cur.inputs, g);
    const p1 = ok(i.price) && ok(i.base) && ok(i.supply) && ok(i.demand) ? priceAfter(i.base, i.supply, i.demand, dS, dD) : i.price;
    px.set(g, { before: i.price, after: p1 });
    after += q(card.outputs, g) * (p1 ?? 0) - q(card.inputs, g) * (p1 ?? 0);
  }
  const row = (xs, ys) => [...new Set([...xs.map((x) => x.good), ...ys.map((x) => x.good)])].map((g) => ({ good: g, name: goodName(tables, g.replace(/^service:/, '')), qty: [q(ys, g), q(xs, g)], price: [px.get(g)?.before, px.get(g)?.after] }));
  return {
    balance: [cur.profit, after], made: row(card.outputs, cur.outputs).filter((x) => x.qty[0] > 0 || x.qty[1] > 0),
    used: row(card.inputs, cur.inputs).filter((x) => x.qty[0] > 0 || x.qty[1] > 0),
    jobs: Object.entries(card.staffDelta ?? {}).filter(([, v]) => Math.abs(v) > 0.0005).map(([prof, delta]) => ({ prof, delta })),
    upkeep: [cur.upkeep ?? 0, card.upkeep ?? 0], bill: card.equipCost ?? 0, ramp: card.rampMonths, name: card.name,
  };
}

export function predictHtml(p, tables) {
  const g = (x) => `<div class="pr-r">${icon(`g-${x.good.replace(/^service:/, '')}`, { size: 14 })}<span>${esc(x.name)} ${esc(num1(x.qty[0]))} ${ARROW.right} <b>${esc(num1(x.qty[1]))}</b>/wk</span>`
    + `<span class="pr-p">${ok(x.price[0]) ? esc(money(x.price[0])) : DASH} ${ARROW.right} ${ok(x.price[1]) ? esc(money(x.price[1])) : DASH} <b class="ar ${toneOf(((x.price[1] ?? 0) - (x.price[0] ?? 0)))}">${upDown((x.price[1] ?? 0) - (x.price[0] ?? 0))}</b></span></div>`;
  const dBal = p.balance[1] - p.balance[0];
  const prof = (id) => tables?.professions?.rows?.find((r) => r.id === id)?.name ?? id;
  return `<div class="pr-h">Switch to ${esc(p.name)}</div>`
    + `<div class="pr-r"><span>Weekly balance</span><span><b>${esc(money(p.balance[0]))}</b> ${ARROW.right} <b>${esc(money(p.balance[1]))}</b> <b class="${toneOf(dBal)}">${upDown(dBal)} ${esc(sgn(dBal))}</b></span></div>`
    + `<div class="pr-s">Goods made</div>${p.made.map(g).join('') || '<div class="pr-r na">nothing</div>'}`
    + `<div class="pr-s">Goods used</div>${p.used.map(g).join('') || '<div class="pr-r na">nothing</div>'}`
    + (p.jobs.length ? `<div class="pr-s">Jobs</div><div class="pr-r pr-jobs">${p.jobs.map((j) => `<span class="${toneOf(j.delta)}">${icon('worker', { size: 13 })}${esc(prof(j.prof))} <b>${upDown(j.delta)} ${esc(kHeads(Math.abs(j.delta)))}</b></span>`).join('')}</div>` : '')
    + `<div class="pr-r"><span>${icon('wrench', { size: 13 })}Upkeep</span><span>${esc(money(p.upkeep[0]))} ${ARROW.right} <b>${esc(money(p.upkeep[1]))}</b></span></div>`
    + `<div class="pr-s">Switch bill <b>${esc(money(p.bill))}</b> · ramp <b>${ok(p.ramp) ? esc(num(p.ramp, 1)) : DASH} months</b></div>`
    + `<div class="pr-f">Prices after the market responds; the table's change uses today's prices.</div>`;
}

/** compareHtml(ctx) -> the comparison for the building's type: one two-line row per method, the active one marked. */
export function compareHtml({ rec, tables, site, store, me }) {
  const mc = rec?.methods;
  if (!mc?.cards?.length) return `<section class="bp-sec"><h3>${icon('scales', { size: 16 })}Compare methods</h3><p class="na">${icon('info')}This building has a single production method.</p></section>`;
  const groups = mc.groups?.length ? mc.groups : [{ group: 'technique', label: 'Technique', cards: mc.cards }];
  const all = groups.flatMap((g) => g.cards);
  const freshIds = new Set(groups.flatMap((g) => freshOf(g.cards, g.cards.find((c) => c.current) ?? g.cards[0]).map((c) => c.id)));
  const cur = all.find((c) => c.current) ?? mc.cards[0], info = goodsInfo(store, tables, site);
  const lvl = rec.capacity > 0 ? rec.capacity : Math.max(1, site.levels);
  const sid = site.stateId, techName = (x) => tables?.techs?.rows?.find((r) => r.id === x)?.name ?? x;
  const why = mc.canSwitch ? (mc.lockLeft > 0 ? `Changed recently: the next change is allowed in ${num(mc.lockLeft)} weeks.` : '')
    : 'Private owners run this building and keep its production method. You can switch state-owned buildings, or any building under a Command Economy.';
  const rowOf = (c) => {
    const dP = c.profit - cur.profit;
    const chipOf = (x) => { const g = info(x.good); return `<span class="cp-g">${icon(`g-${x.good.replace(/^service:/, '')}`, { size: 14 })}${esc(num1((x.qty ?? 0) / lvl))}${x.good.startsWith('service:') ? '' : ` ${priceChip(g.price, g.base, { good: x.good, name: goodName(tables, x.good), explain: priceId(sid, x.good), open: false, icon: false })}`}</span>`; };
    const outs = c.outputs.map(chipOf).join(' '), ins = c.inputs.length ? c.inputs.map(chipOf).join(' ') : '<span class="na">no inputs</span>';
    const heads = Object.values(c.staff).reduce((a, x) => a + x, 0) / lvl;
    const be = c.breakEven;
    const un = c.unskilled;
    const brk = c.current ? '' : un ? `<span class="${un.pays ? 'rt-up' : 'rt-down'}" title="Saves ${esc(un.prof)}: it pays when their weekly wage is above ${esc(money(un.wStar))} (now ${esc(money(un.wageNow))}), at today's prices.">${un.pays ? ARROW.up : ARROW.down} ${esc(money(un.wStar))}<small> better above</small></span>`
      : be?.any === 'always' ? `<span class="rt-up" title="Earns more than the active method at every wage level, at today's prices">${ARROW.up} better at any wage</span>`
      : be?.any === 'never' ? `<span class="rt-down" title="Earns less than the active method at every wage level, at today's prices">${ARROW.down} never better</span>`
        : be ? `<span class="${be.pays ? 'rt-up' : 'rt-down'}" title="The wage level at which this method and the active one earn the same at today's prices. Pays ${be.side === 'below' ? 'below' : 'above'} it. Wage now ${esc(money(be.wageNow))}.">${be.pays ? ARROW.up : ARROW.down} ${esc(money(be.wage))}<small>${be.side === 'below' ? ' worse above' : ' better above'}</small></span>` : '';
    const lock = !c.open && !c.current && c.lock?.code === 'gate' ? `<span class="cp-lock">${icon('lock', { size: 12 })}${esc(c.lock.text)}</span>`
      : !c.open && !c.current ? `<span class="cp-lock">${icon('lock', { size: 12 })}needs ${(c.needs ?? []).map((x) => `<a role="link" tabindex="0" data-open="techtree" data-args="${esc(JSON.stringify({ tech: x }))}">${esc(techName(x))}</a>`).join(', ') || esc(c.needsText)}</span>` : '';
    const sw = c.current ? `<span class="cp-now">${icon('check', { size: 12 })}active</span>`
      : !c.open ? '' : mc.canSwitch && !(mc.lockLeft > 0) ? `<button type="button" class="gbtn" data-set-method="${esc(c.id)}" data-method-name="${esc(c.name)}" data-dprofit="${esc(String(dP))}" title="The equipment bill ${esc(money(c.equipCost ?? 0))} is bought from the market, then output ramps from 50% to full over ${esc(num(c.rampMonths ?? 12, 1))} months.">${icon('gear-run', { size: 13 })}Switch · ${esc(money(c.equipCost ?? 0))} · ${esc(num(c.rampMonths ?? 12, 0))} mo</button>` : '';
    return `<div class="cp${c.current ? ' on' : ''}${!c.open && !c.current ? ' lk' : ''}" data-card="${esc(c.id)}" tabindex="0">`
      + `<div class="cp-1">${icon(methodIconId(methodRows(tables, site.type).find((x) => x.id === c.id) ?? c), { size: 26 })}<b class="cp-n">${esc(c.name)}${c.current ? ` ${icon('check', { size: 12 })}` : ''}${freshIds.has(c.id) ? ` <em class="bp-new" title="Opened by a technology you know; not in use here">● new</em>` : ''}</b>`
      + `<span class="cp-pf num ${c.profit >= 0 ? 'rt-up' : 'rt-down'}">${c.profit >= 0 ? ARROW.up : ARROW.down} ${esc(money(c.profit))}</span><span class="cp-d num ${c.current ? '' : toneOf(dP)}">${c.current ? '—' : `${upDown(dP)} ${esc(sgn(dP))}`}</span><span class="cp-be">${brk || (c.current ? '—' : '')}</span></div>`
      + `<div class="cp-2"><span class="cp-io">${outs} <i>←</i> ${ins}</span><span class="cp-x" title="Staff per level">${icon('worker', { size: 13 })}${esc(kHeads(heads))}</span>${lock}${sw}</div></div>`;
  };
  const rows = groups.map((g) => (groups.length > 1 ? `<h4 class="cp-grp">${esc(g.label)}</h4>` : '') + g.cards.map(rowOf).join('')).join('');
  return `<section class="bp-sec bp-cmp"><h3>${icon('scales', { size: 16 })}Compare methods<small>per level a week · profit is for the whole building at today's prices</small><button type="button" class="bp-x" data-compare="0" title="Back to the building" aria-label="close the comparison">${icon('cross', { size: 14 })}</button></h3>`
    + `<div class="cp-head"><span>Method · output ← inputs · staff</span><span>Profit/wk</span><span>Δ vs active</span><span>Break-even wage</span></div>${rows}`
    + (why ? `<p class="bp-note">${icon('lock')}${esc(why)}</p>` : '') + `<p class="bp-note">${icon('info')}Hover a method for what switching would do; click it to pin the card. ${esc(rampNote)}</p></section>`;
}

/** pageHtml(ctx) -> the whole page; ctx = { store, tables, me, site, sites, rec, d, series, ui } */
export function pageHtml(ctx) {
  const { store, tables, site, rec, d, ui = UI } = ctx;
  const A = store.snap?.arrays ?? {}, i = site.i;
  const ownerWords = site.owner.state ? '100% state' : site.owner.foreign ? '100% foreign' : '100% private';
  const head = headerHtml(site, rankOf(ctx.sites ?? [], site), ownerWords) + tiles(site, { bCash: A.bCash?.[i] }, ctx.avg ?? productivityAverages(store));
  if (ui.compare) return `${head}${compareHtml({ rec, tables, site, store, me: ctx.me })}`;
  const proc = ctx.proc;
  const hold = holdBackHtml(tables, store.lists.buildings[i], site.stateId, d ?? {}, A, i, rec?.staffShort);
  return `${head}${processHtml(store, tables, site, proc)}${hold}${methodSlotsHtml(tables, site, rec)}${tabHtml(ui.tab, ctx)}`;
}

// ---------------------------------------------------------------- the controller

export function createPage() {
  let el = null, ctx = null, bi = -1, d = {}, rec = null, series = null, dWeek = -1, token = null, pending = null, pinned = null, card = null;

  const find = () => {
    const sites = siteModel(ctx.store, ctx.tables, ctx.me, { any: true });
    return { sites, site: sites.find((s) => s.i === bi) ?? null };
  };

  async function fetchAll(force = false) {
    if (!el || bi < 0) return;
    const store = ctx.store;
    if (!force && (dWeek === store.week || token?.week === store.week)) return;
    const t = token = { week: store.week };
    const bid = store.lists.buildings[bi].id, get = (what, x, a) => ctx.detail(what, x, a).catch((e) => ({ error: e.message }));
    const [r, bprofit, buse, decay, bstaff, sp, sm, se] = await Promise.all([get('building', String(bi)), get('explain', `bprofit:${bid}`), get('explain', `buse:${bid}`), get('explain', `decay:${bid}`), get('explain', `bstaff:${bid}`),
      seriesOf(ctx, 'bProfit', bi).catch(() => null), seriesOf(ctx, 'bMade', bi).catch(() => null), seriesOf(ctx, 'bEmp', bi).catch(() => null)]);
    if (token !== t) return;
    rec = r?.error ? null : r; d = { rec, bprofit, buse, decay, bstaff };
    series = sp ? { fromWeek: sp.fromWeek, profit: sp.values?.[0], made: sm?.values?.[0], emp: se?.values?.[0] } : null;
    dWeek = t.week; token = null;
    if (pending && rec?.method === pending) pending = null;
    draw();
  }

  function draw() {
    if (!el || !ctx.store.snap) return;
    const { sites, site } = find();
    if (!site) { el.innerHTML = `<section class="bp"><p>${icon('info')}This building is no longer available.</p></section>`; return; }
    const scroll = el.scrollTop;
    el.innerHTML = `<section class="bp kr" data-screen="building">${pageHtml({ store: ctx.store, tables: ctx.tables, me: ctx.me, site, sites, rec, d, series, ui: UI, proc: processOf(ctx.store, ctx.tables, bi) })}</section>`;
    el.scrollTop = scroll;
  }

  function hideCard() { document.querySelector('.bp-pred')?.remove(); }
  function showCard(row, pin) {
    const { site } = find(); const mc = rec?.methods;
    if (!site || !mc) return;
    const all = (mc.groups?.length ? mc.groups.flatMap((g) => g.cards) : mc.cards);
    const c = all.find((x) => x.id === row.dataset.card), cur = all.find((x) => x.current) ?? mc.cards[0];
    if (!c || c.current) return hideCard();
    hideCard();
    const box = document.createElement('div'); box.className = `bp-pred${pin ? ' pinned' : ''}`;
    box.innerHTML = predictHtml(predictCard(c, cur, ctx.store, ctx.tables, site), ctx.tables);
    document.body.append(box);
    const r = row.getBoundingClientRect(), w = box.offsetWidth, h = box.offsetHeight;
    box.style.left = `${Math.min(window.innerWidth - w - 8, r.right + 8)}px`; box.style.top = `${Math.max(8, Math.min(window.innerHeight - h - 8, r.top))}px`;
  }

  const nudge = (btn) => {
    const rb = ctx.store.lists.buildings[bi]; if (!rb) return;
    const bname = typeName(ctx.tables, rb.type), nu = rec?.nudges;
    let args, title, body, go;
    if (btn.dataset.nudgeCancel != null) { args = { cancel: Number(btn.dataset.nudgeCancel) }; go = 'Stop it'; title = `Stop ${btn.dataset.nudgeWhat}?`; body = `<p>${icon('info')}The treasury stops paying from the next week.</p>`; }
    else if (btn.dataset.nudge === 'subsidy') {
      args = { kind: 'subsidy', type: rb.type, rate: 0.05 }; go = 'Start subsidy'; title = `Subsidise every ${bname}?`;
      body = `<p>${icon('coin')}Each week the treasury pays every private ${esc(bname)} in your nation 5% of its sales, booked on the Subsidies spending line. Their profit rises by the same amount, so owners expect a better return when they choose what to build.</p><p>${icon('info')}It builds nothing itself. At most ${esc(num(nu?.subsidyMax ?? 2))} building types can be subsidised at once; stop it any time.</p>`;
    } else {
      args = { kind: 'guarantee', building: rb.id }; go = 'Guarantee it'; title = `Guarantee this ${bname}'s return?`;
      body = `<p>${icon('shield')}For ${esc(num(nu?.guaranteeYears ?? 20))} years, whenever its profit falls short of ${esc(pct(nu?.guaranteeReturn ?? 0.05))} a year of its book value (${esc(money(nu?.book ?? 0))}), the treasury pays the difference.</p><p>${icon('warning')}The guarantees you hold may not exceed 2 years of tax revenue in book value.</p>`;
    }
    import('../kit/dialog.js').then(({ openDialog }) => openDialog({ title, icon: 'coin', body, actions: [{ label: go, icon: 'check', kind: 'info', onClick: () => ctx.send({ kind: 'nudge', args: { ...args, buildingName: bname } }) }, { label: 'Cancel', icon: 'cross' }] })).catch(() => {});
  };
  const setIdle = (op) => {
    const rb = ctx.store.lists.buildings[bi]; if (!rb) return;
    const bname = typeName(ctx.tables, rb.type), idle = op === 'idle';
    import('../kit/dialog.js').then(({ openDialog }) => openDialog({ title: idle ? `Idle one level of the ${bname}?` : `Reopen one level of the ${bname}?`, icon: idle ? 'gear-idle' : 'gear-run',
      body: idle ? `<p>${icon('coin')}An idle level pays no wages and no upkeep, but idle levels wear away slowly.</p><p>${icon('lock')}Owners will not reopen a level you idled; reopen it yourself when you want it back.</p>` : `<p>${icon('worker')}One idle level runs again and hires its staff from next week.</p>`,
      actions: [{ label: idle ? 'Idle a level' : 'Reopen a level', icon: 'check', kind: 'info', onClick: () => ctx.send({ kind: 'set_idle', args: { building: rb.id, op, buildingName: bname } }) }, { label: 'Cancel', icon: 'cross' }] })).catch(() => {});
  };
  const switchMethod = (btn) => {
    const rb = ctx.store.lists.buildings[bi]; if (!rb) return;
    const method = btn.dataset.setMethod, name = btn.dataset.methodName, dP = Number(btn.dataset.dprofit), c = (rec?.methods?.groups?.flatMap((g) => g.cards) ?? rec?.methods?.cards)?.find((x) => x.id === method), bname = typeName(ctx.tables, rb.type);
    const go = () => { pending = c?.mix ?? method; ctx.send({ kind: 'set_method', args: { building: rb.id, method, methodName: name, buildingName: bname } }); hideCard(); draw(); };
    import('../kit/dialog.js').then(({ openDialog }) => openDialog({ title: `Switch to ${name}?`, icon: 'gear-run',
      body: `<p>${icon('wrench')}The ${esc(bname)} retools: the equipment bill ${esc(money(c?.equipCost ?? 0))} is bought from the market, then its output starts at 50% and climbs to 100% over ${esc(num(c?.rampMonths ?? 12, 1))} months while inputs are still bought in full.</p>`
        + `<p>${icon('coin')}Expected change at today's prices once retooled: <b>${Number.isFinite(dP) ? esc(signed(money, dP)) : DASH}</b> a week.</p><p>${icon('timer')}No further change for 8 weeks.</p>`,
      actions: [{ label: 'Switch', icon: 'check', kind: 'info', onClick: go }, { label: 'Cancel', icon: 'cross' }] })).catch(() => {});
  };

  const click = (e) => {
    const t = e.target;
    const tab = t.closest('[data-tab]'); if (tab) { UI.tab = tab.dataset.tab; draw(); return; }
    const cmp = t.closest('[data-compare]'); if (cmp) { UI.compare = cmp.dataset.compare === '1'; hideCard(); draw(); return; }
    const ng = t.closest('[data-nudge],[data-nudge-cancel]'); if (ng) { nudge(ng); return; }
    const sm = t.closest('[data-set-method]'); if (sm) { switchMethod(sm); return; }
    const si = t.closest('[data-set-idle]'); if (si && !si.disabled) { setIdle(si.dataset.setIdle); return; }
    const js = t.closest('[data-jump-sect]'); if (js) { UI.compare = true; draw(); return; }
    const row = t.closest('.cp[data-card]');
    if (row && !t.closest('a, button')) { pinned = pinned === row.dataset.card ? null : row.dataset.card; if (pinned) showCard(row, true); else hideCard(); }
  };
  const over = (e) => { const row = e.target.closest?.('.cp[data-card]'); if (row && row !== card && !pinned) { card = row; showCard(row, false); } };
  const out = (e) => { const row = e.target.closest?.('.cp[data-card]'); if (row && !row.contains(e.relatedTarget) && !pinned) { card = null; hideCard(); } };
  const key = (e) => { if (e.key === 'Escape') { pinned = null; hideCard(); } };

  let unbindHc = null;
  return {
    mount(target, context) {
      el = target; ctx = context; d = {}; rec = null; series = null; dWeek = -1; pending = null; pinned = null; card = null;
      const store = ctx.store, a = ctx.args?.building;
      bi = typeof a === 'number' ? a : /^\d+$/.test(String(a)) ? Number(a) : (store.lists?.buildings ?? []).findIndex((b) => b.id === a);
      if (ctx.args?.compare != null) UI.compare = !!ctx.args.compare;
      el.addEventListener('click', click); el.addEventListener('mouseover', over); el.addEventListener('mouseout', out); document.addEventListener('keydown', key);
      unbindHc = bindHistCharts(el);
      if (bi >= 0) ctx.bus.emit('select', { type: 'building', id: store.lists.buildings[bi].id });
      if (store.snap) { draw(); fetchAll(true); }
    },
    update(snap, context) { if (!el) return; ctx = { ...ctx, ...context }; draw(); fetchAll(false); },
    unmount() {
      if (!el) return;
      el.removeEventListener('click', click); el.removeEventListener('mouseover', over); el.removeEventListener('mouseout', out); document.removeEventListener('keydown', key);
      unbindHc?.(); hideCard(); el = null; token = null; d = {}; rec = null;
    },
    captureVisit() { return { tab: UI.tab, compare: UI.compare }; },
    restoreVisit(v) { if (v) Object.assign(UI, v); },
  };
}
