// Building page (side panel) and method comparison, in Victoria 3's layout (reference/ui/v3/buildings/building-information.jpg):
// header (name, "Building in <state>"), then tabs Information / Workforce / Modifiers / History. Information: art, ranks, average
// wage, productivity box; action icons with the level control (− idle, + build); method tiles beside the employment and cash bars;
// Process (input pills and wages -> output pills, weekly balance, throughput); Stockpile; what holds it back; Vacancies; Owners. A method slot opens its dropdown;
// "Compare" opens the comparison: one row per method (output <- inputs, staff, profit at today's prices, change against the active
// one, break-even wage, locked by), with a V3-style prediction card on hover (click pins it). A switch is free and instant (17 Dec 2026).
//
// Pure parts (Node-testable): pageHtml, headerHtml, processHtml, methodSlotsHtml, compareHtml, predictCard, predictHtml, tabHtml.
// The controller (createPage) fetches the `building` detail, the explain entries and the 52-week rings once a week while open.

import { esc } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { money, num, pct, ok, DASH, ARROW, MINUS, signed, kHeads } from '../kit/fmt.js';
import { table } from '../kit/table.js';
import { priceChip, priceTone } from '../kit/pricechip.js';
import { histChart, seriesOf, bindHistCharts } from '../kit/histchart.js';
import { priceAfter, coverOf, etaOf } from '../../core/market/curve.js';
import { value, chip } from '../kit/chips.js';
import { weeksText } from '../kit/cover.js';
import { tone } from '../kit/tone.js';
import { goodName, stateName, nationName, priceId } from '../kit/pricetip.js';
import { methodCostHtml, hiresHtml, rampNote } from '../kit/peasants.js';
import { holdBackHtml, nudgeBtns, levelsHtml, ledgerHtml, tradeHtml } from './building.js';
import { saleButton } from '../kit/buildrow.js';
import { orderSale, siteModel, rankOf, methodRows, methodIconId, processOf, typeName, v3Productivity, productivityAverages, stepIconId, pmEffect } from './bmodel.js';
import { stepRow } from '../../core/pm.js';

export const UI = { tab: 'info', compare: false, pm: null };   // pm: the method group whose dropdown is open

const num1 = (v) => num(v, Math.abs(v) < 10 && v !== Math.trunc(v) ? 1 : 0);
const sgn = (v, f = money) => (Math.abs(v) < 0.005 ? '±0' : `${v > 0 ? '+' : MINUS}${f(Math.abs(v))}`);
const upDown = (v) => (Math.abs(v) < 0.005 ? '·' : v > 0 ? ARROW.up : ARROW.down);
const toneOf = (v) => (Math.abs(v) < 0.005 ? '' : v > 0 ? 'rt-up' : 'rt-down');

// ---------------------------------------------------------------- the page

const goodsInfo = (store, tables, site) => {
  const A = store.snap?.arrays ?? {}, gids = store.static?.ids?.goods ?? [], nG = gids.length, s = site.stateIdx;
  return (g) => {
    const gi = gids.indexOf(g), k = s * nG + gi;
    const curve = tables?.goods?.rows && gi < tables.goods.rows.length ? { cover: coverOf(tables, gi), eta: etaOf(tables, gi) } : {};
    return gi < 0 ? { price: null, base: null } : { gi, price: A.price?.[k], base: A.goodsLocalBase?.[k] ?? store.static?.goodsBase?.[gi] ?? tables?.goods?.rows?.find((r) => r.id === g)?.basePrice, supply: A.sellOrd?.[k] ?? A.supply?.[k], demand: A.demand?.[k], ...curve };
  };
};

/** headerHtml(site) -> Victoria 3's building header: the name, and "Building in <state> →" (opens the state's buildings). */
export function headerHtml(site) {
  return `<header class="bp-head"><h2>${esc(site.typeName)}</h2><a role="link" tabindex="0" class="bp-state" data-open="state" data-args="${esc(JSON.stringify({ state: site.stateId, tab: 'buildings' }))}" title="Open ${esc(site.stateName)}: its buildings">Building in <b>${esc(site.stateName)}</b> →</a></header>`;
}

/** infoHtml(ctx) -> the top of the Information tab, as in Victoria 3: art with levels; rank in the nation and the world, average
 *  annual wage and status; the productivity box (history and value, coloured against the type's average); the action icons with
 *  levels and owners; the employment and cash bars. */
function infoHtml({ site, rank, v, series, cash, proc, bstaff, nu, me, lv }) {
  const idle = site.statusId, tn = site.typeName;
  // short of staff says what the building is doing about it (the staff outlook: hiring, hiring paused, not hiring, laying off);
  // a click opens the why (bstaff)
  const move = idle === 'short-staff' && bstaff?.short ? bstaff.short : '';
  const hiring = move === 'hiring';
  const st = `<span class="bp-st bp-${esc(idle)}${hiring ? ' bp-hiring' : ''}"${move ? ` data-explain="bstaff:${esc(site.id)}" title="${esc(String(bstaff.value))}"` : ''}>`
    + `${icon(hiring ? 'worker' : idle === 'running' ? 'gear-run' : idle === 'losing' ? 'cracked-coin' : idle === 'mothballed' ? 'gear-idle' : 'warning', { size: 13 })}${esc(site.status)}${move ? ` · ${esc(move)}` : ''}</span>`;
  const heads = ok(site.heads) && site.heads > 0 ? site.heads : null;
  const wageYr = proc && heads ? proc.wages * 1000 / heads * 52 : null;   // £ a year per 1,000 workers, the game's wage unit
  const fact = (ic, big, small, tip, cls = '') => `<div class="bp-fact${cls}" title="${esc(tip)}">${icon(ic, { size: 18 })}<b>${big}</b><span>${small}</span></div>`;
  const profTip = `Productivity = (revenue − inputs) ÷ workers × 52: the value 1,000 workers add in a year.`
    + (ok(v.vsType) ? ` Profitability ${signPct(v.vsType)} against the average ${tn}${ok(v.typeAvg) ? ` (${money(v.typeAvg)})` : ''}` : '')
    + (ok(v.vsAll) ? `; ${signPct(v.vsAll)} against every building in the world${ok(v.allAvg) ? ` (${money(v.allAvg)})` : ''}.` : '.');
  const have = (series?.profit ?? []).filter(ok).length >= 2;
  const spark = have ? histChart([{ label: 'balance', values: series.profit }], { fromWeek: series.fromWeek ?? 0, base: 0, width: 120, height: 46, fmt: money }) : `<span class="na">No historical data</span>`;
  const ib = (attrs, ic, tip) => `<button type="button" class="bp-ib" ${attrs} title="${esc(tip)}" aria-label="${esc(tip)}">${icon(ic, { size: 18 })}</button>`;
  // Victoria 3's level control: − idles a level (where the nation may), + builds one more, the bar shows levels against the limit
  const fixed = site.type === 'trade_centre';   // one per state, sized by its trade (markets-trade.md)
  const why = fixed ? 'Every state has one trade centre: it follows the state\'s trade each month and is never built, idled or demolished' : !lv ? 'Loading…' : lv.closed ? 'Closed for good' : !lv.canChange ? 'Owners decide (private building outside a Command Economy)' : !(lv.open > 0) ? 'No level is open' : '';
  const minus = `<button type="button" class="bp-lvb" data-set-idle="idle"${why ? ` disabled` : ''} title="${esc(why || 'Idle one level: it keeps the level but stops its staff and inputs')}" aria-label="Idle one level">${MINUS}</button>`;
  const plus = site.buildable && !fixed ? `<button type="button" class="bp-lvb" data-build-direct="${esc(JSON.stringify({ type: site.type, state: site.stateId }))}" title="Click to queue 1 level here, paid from the construction budget." aria-label="Build one more level">+</button>`
    : `<button type="button" class="bp-lvb" disabled title="${fixed ? 'Every state has one trade centre: it follows the state\'s trade each month and is never built, idled or demolished' : 'No more levels can be built here'}">+</button>`;
  const fill = ok(site.cap) && site.cap > 0 ? Math.min(1, site.levels / site.cap) : 1;
  const lvTip = `${num(site.levels)} levels built, ${num(site.queued || 0)} under construction${ok(site.cap) ? `; at most ${num(site.cap)} levels here (level limit)` : ''}`;
  return `<div class="bp-info"><span class="bp-art" title="${esc(`${num(site.levels)} levels built${site.queued > 0 ? ` / ${num(site.queued)} queued or under construction` : ''}`)}">${icon(`b-${site.type}`, { size: 92, label: tn })}</span><div class="bp-facts">`
    + (rank?.of > 0 ? fact('trend', `#${num(rank.rank)}`, esc(tn), `Rank among your ${num(rank.of)} ${tn} sites by balance a week`, ' bp-fact1') : '')
    + (v.rankAll ? fact('map', `#${num(v.rankAll)}`, 'in the world', `Rank by productivity among ${num(v.ofAll)} buildings in the world`) : '')
    + (ok(wageYr) ? fact('coin', `<u>${esc(money(wageYr))}</u>`, 'Average Annual Wage', 'Wages paid last week × 52, per 1,000 workers', ' bp-wage') : '')
    + `<div class="bp-fact">${st}</div></div>`
    + `<div class="bp-prod ${v.vsType > 0.005 ? 'pos' : v.vsType < -0.005 ? 'neg' : ''}" title="${esc(profTip)}">${spark}<b>${ok(v.prod) ? esc(money(v.prod)) : DASH}</b><small>productivity${ok(v.vsType) ? ` · ${esc(signPct(v.vsType))} vs ${esc(tn)}` : ''}</small></div></div>`
    + `<div class="bp-acts3">`
    + (site.buildable && !fixed ? ib(`data-open="planner" data-args="${esc(JSON.stringify({ type: site.type, state: site.stateId, plan: true }))}"`, 'flag', 'Choose where and how many in Construction') : '')
    + ib(`data-open="map" data-args="${esc(JSON.stringify({ overlay: 'room', type: site.type }))}"`, 'map', 'Show room and return for this type on the map')
    + ib(`data-watch='${esc(JSON.stringify({ kind: 'building', building: site.id }))}'`, 'pin', 'Pin its weekly balance in the Outliner')
    + subsidyIb(nu, me)
    + saleButton(site, true)
    + `<span class="bp-lvc" title="${esc(lvTip)}">${minus}<span class="bp-lvn"><b>${num(site.levels)}${site.queued > 0 ? `<small>+${num(site.queued)}</small>` : ''}</b><i><em style="width:${(fill * 100).toFixed(1)}%"></em></i></span>${plus}</span>`
    + `<button type="button" class="bp-ib bp-menu" data-compare="1" title="Compare production methods" aria-label="Compare production methods">${icon('scales', { size: 18 })}</button></div>`;
}

/** barsHtml(staff, heads, cash, reserve) -> Victoria 3's two bars beside the method tiles: employment (blue, staff at work against
 *  the jobs its levels offer) and cash (gold, filled by the cash reserve it keeps against its costs). Pure. */
export function barsHtml(staff, heads, cash, reserve) {
  const emp = staff?.need > 0 ? Math.min(1, staff.emp / staff.need) : heads ? 1 : 0;
  const empTxt = staff?.need > 0 ? kHeads(staff.emp) : heads ? kHeads(heads / 1000) : DASH;
  const res = ok(reserve) ? Math.max(0, Math.min(1, reserve)) : ok(cash) && cash > 0 ? 1 : 0;
  return `<div class="bp-bars"><div class="bp-vb bp-vb-emp" title="${esc(`Employment: ${staff?.need > 0 ? `${kHeads(staff.emp)} of ${kHeads(staff.need)} jobs filled (${pct(emp)})` : 'staff at work'}`)}"><i style="width:${(emp * 100).toFixed(1)}%"></i><b>${esc(empTxt)}</b></div>`
    + `<div class="bp-vb bp-vb-cash" title="${esc(`Cash the building holds${ok(reserve) ? `: ${pct(Math.min(1, reserve))} of the reserve it keeps against its costs` : ''}`)}"><i style="width:${(res * 100).toFixed(1)}%"></i><b>${ok(cash) ? esc(money(cash)) : DASH}</b></div></div>`;
}

/** subsidyIb(nu, me) -> Victoria 3's subsidise toggle among the building's action icons: lit while the treasury covers
 *  this building's loss (design/ownership-investment.md "A subsidy works as in Victoria 3"); nothing for another nation's
 *  building or one that cannot be subsidised. The click goes through the page's data-nudge handler. Pure. */
export function subsidyIb(nu, me) {
  if (!nu || nu.nation !== me || nu.subsidy?.eligible === false) return '';
  const on = !!nu.subsidy?.on, wait = nu.subsidy?.pending ? ' Ordered: takes effect at the next weekly tick.' : '', paid = nu.subsidy?.paid > 0 ? ` Last week it paid ${money(nu.subsidy.paid)}.` : '';
  const tip = on ? `Subsidised: the treasury covers this building's loss each week, so it keeps its staff and wages.${paid} Press to stop.${wait}`
    : `Subsidise: the treasury covers this building's loss each week, so it keeps its staff and wages. Booked on Subsidies.${wait}`;
  return `<button type="button" class="bp-ib${on ? ' on' : ''}" data-nudge="${on ? 'unsubsidy' : 'subsidy'}" aria-pressed="${on}" title="${esc(tip)}" aria-label="${esc(tip)}">${icon('coin', { size: 18 })}</button>`;
}

/** subsidyShown(nu, want, id) -> the nudges block with a subsidy just ordered on this building shown as ordered (pending) until
 *  the tick applies it; orders wait for the weekly tick, so the button answers the click at once. Pure. */
export function subsidyShown(nu, want, id) {
  if (!nu || !want || want.id !== id || !!nu.subsidy?.on === want.on) return nu;
  return { ...nu, subsidy: { ...nu.subsidy, on: want.on, pending: true } };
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

/** coinStack(tone) -> Victoria 3's price mark: a stack of coins, taller the dearer the good against its base price. Pure. */
const STACK = { cheap: 2, low: 3, normal: 4, high: 5, dear: 6 };
export const coinStack = (t) => `<span class="bp-cs cs-${t ?? 'normal'}" aria-hidden="true">${'<i></i>'.repeat(STACK[t] ?? 4)}</span>`;

function officeHtml(admin, mine) {
  if (!admin) return '<p class="na">Calculating Bureaucracy…</p>';
  const { effective, rate, points, staff, inputs, run } = admin;
  const title = esc(`${num(effective,2)} effective levels × ${rate} points. Staffing ${pct(staff)}, operation ${pct(run)}, inputs ${pct(inputs)}. This capacity funds public services each week.`);
  const output = `${icon('book',{size:16})} <b>+${esc(num(points,1))} Bureaucracy</b><br><small>${esc(num(effective,2))} levels × ${rate}</small>`;
  return mine ? `<button class="bp-admin" type="button" data-open="laws" data-args="{&quot;tab&quot;:&quot;institutions&quot;}" title="${title}">${output}<br>Institutions →</button>`
    : `<div class="bp-admin" title="${title}">${output}</div>`;
}

/** processHtml(store, tables, site, proc) -> Victoria 3's Process box: inputs on the left as pills (good icon, amount a week, its £
 *  for the whole building, the price mark: a coin stack against base, hover or click explains the price), Wages under them, an
 *  arrow, outputs on the right; per-level amounts are in each pill's hover. Weekly Balance in the band, Throughput at the foot.
 *  sv (the building detail's stockView): a line under the box when inputs bind; the stocks themselves are stockpileHtml's. */
export function processHtml(store, tables, site, proc, sv = null, admin = null) {
  const band = (right = '') => `<h3 class="bp-band">Process${right}</h3>`;
  if (!proc) return `<section class="bp-sec">${band()}<p class="na">${icon('info')}Family plots make food for the household: nothing is bought or sold.</p></section>`;
  const info = goodsInfo(store, tables, site), sid = site.stateId;
  const lv = proc.cap > 0 ? proc.cap : Math.max(1, site.levels ?? 1), perLv = (v) => v / lv;
  const line = (x) => {
    const g = info(x.good), tone = priceTone(g.price, g.base);
    const d = ok(g.price) && ok(g.base) && g.base > 0 ? g.price / g.base - 1 : null;
    const tip = `${x.name}: ${num1(x.qty)} a week, ${money(x.value)}\nPer level: ${num1(perLv(x.qty))} a week, ${money(perLv(x.value))}`
      + `${ok(g.price) ? `\nPrice ${money(g.price)}${ok(g.base) ? ` (base ${money(g.base)})` : ''}` : ''}\nClick: open it in ${site.stateName ?? sid}`;
    // icon, amount and £ open the good at this building's state; the coin stack keeps its hover and pinned "why this price"
    const go = ` data-open="good" data-args="${esc(JSON.stringify({ good: x.good, state: sid }))}" title="${esc(tip)}"`;
    const mark = tone ? `<span class="bp-pm" data-explain="${esc(priceId(sid, x.good))}" tabindex="0" title="${esc(`${money(g.price)} each, ${d >= 0 ? '+' : MINUS}${pct(Math.abs(d ?? 0))} against base. Click to see why.`)}">(${coinStack(tone)})</span>` : '';
    return `<div class="bp-gl"><span class="bp-gi"${go}>${icon(`g-${x.good}`, { size: 40, label: x.name })}</span><b class="bp-q"${go}>${esc(num1(x.qty))}</b><span class="n"${go}>${esc(money(x.value))}</span>${mark}</div>`;
  };
  const heads = ok(site.heads) ? site.heads : null, avg = heads > 0 ? proc.wages * 1000 / heads : null;   // £ a week per 1,000 workers, the game's wage unit
  const bal = proc.balance ?? proc.profit;
  const row = (label, v, tip, cls = '') => `<div class="bp-row${cls}" title="${esc(tip)}"><span>${esc(label)}</span><b>${v}</b></div>`;
  const fees = proc.fees ?? 0;
  const sum = `${money(proc.revenue)} − ${money(proc.inputCost)} − ${money(proc.wages)}${fees ? ` ${fees > 0 ? '+' : '−'} ${money(Math.abs(fees))}` : ''}`;
  return `<section class="bp-sec bp-proc">${band(`<span class="bp-balh" data-explain="bprofit:${esc(site.id)}" tabindex="0" title="Balance a week = ${esc(sum)} (revenue − inputs − wages${fees > 0 ? ' + subsidy' : fees < 0 ? ' − licence fee' : ''})">Weekly <em>Balance</em>: <b class="${toneOf(bal)}">${esc(sgn(bal))}</b></span>`)}`
    + `<div class="bp-io"><div class="bp-col">`
    + (proc.inputs.length ? proc.inputs.map(line).join('') : `<p class="na">No inputs: labour and land.</p>`)
    + row('Wages', esc(money(proc.wages)), `Wages a week${ok(heads) ? ` for ${kHeads(heads / 1000)} workers` : ''}${ok(avg) ? `: ${money(avg)} per 1,000 workers` : ''}\nPer level: ${money(perLv(proc.wages))}`)
    + (fees ? row(fees > 0 ? 'Subsidy' : 'Licence fee', esc(sgn(fees)), fees > 0 ? 'Paid by the treasury to cover the loss of the week (or a guaranteed return)' : 'Licence fee paid to the treasury: a share of revenue') : '')
    + `</div><span class="bp-arrow" aria-hidden="true"></span><div class="bp-col">`
    + (site.type === 'government_offices' ? officeHtml(admin, site.buildable) : proc.outputs.length ? proc.outputs.map(line).join('') : `<p class="na">Nothing made last week.</p>`)
    + `</div></div>${shortHtml(sv, proc)}<p class="bp-thr" data-explain="buse:${esc(site.id)}" tabindex="0" title="What limits its output: input supply and staff. Click to pin the breakdown.">Throughput: <b>${esc(pct(Math.min(1, proc.throughput)))}</b></p></section>`;
}

/** vacanciesHtml(rec) -> Victoria 3's Vacancies: one row per profession it is short of (jobs open, the wage it offers), or
 *  "Building Is Fully Employed". Each row opens that profession's jobs and unemployed. '' until the detail loads. Pure. */
export function vacanciesHtml(rec) {
  if (!rec?.workforce) return '';
  const open = rec.workforce.filter((w) => w.need - w.employed > 0.0005);
  const body = open.length ? open.map((w) => `<button type="button" class="bp-vac" data-open="workforce" data-args="${esc(JSON.stringify({ prof: w.prof }))}" title="${esc(`${w.name}: ${kHeads(w.employed)} of ${kHeads(w.need)} jobs filled. Click: where the unemployed ${w.name} are`)}">${icon('worker', { size: 18 })}<span>${esc(w.name)}</span><b>${esc(kHeads(w.need - w.employed))}</b><small>${esc(money(w.wage))}/wk</small></button>`).join('')
    : `<p class="bp-full">Building Is Fully Employed</p>`;
  return `<section class="bp-sec bp-vacs"><h3 class="bp-band">Vacancies</h3>${body}</section>`;
}

/** ownersHtml(rec, site, store, tables, me) -> Victoria 3's Owners on the Information tab: a bar split by share, each part in its
 *  owner nation's colour with its mark, then Owner / Levels Owned / Dividends; under it the building's cash, debt, loans, the
 *  subsidy and guarantee buttons and the idle levels. Pure. */
export function ownersHtml(rec, site, store, tables, me) {
  if (!rec) return '';
  const S = rec.shares ?? [], A = store.snap?.arrays ?? {}, i = site.i;
  const KIND = { owners: 'Private owners', state: 'The state', bank: 'Held by the bank' }, MARK = { owners: 'ig', state: 'flag', bank: 'bank' };
  const nOf = (s) => (s.kind === 'bank' ? s.bank : s.nation);
  const colour = (s) => (s.kind === 'bank' ? '#6b7178' : store.static?.nationColour?.[nOf(s)] ?? '#3d6fb8');
  const who = (s) => { const nid = store.static?.ids?.nations?.[nOf(s)]; return { kind: KIND[s.kind] ?? s.kind, nation: nid ? nationName(tables, nid) : '' }; };
  const tot = S.reduce((a, s) => a + (s.pct ?? 0), 0) || 1;
  const bar = S.length ? `<div class="bp-obar">${S.map((s) => { const w = who(s); return `<span style="width:${((s.pct ?? 0) / tot * 100).toFixed(1)}%;--oc:${esc(colour(s))}" title="${esc(`${w.kind}${w.nation ? ` of ${w.nation}` : ''}: ${pct(s.pct)}`)}"><i class="bp-flag">${icon(MARK[s.kind] ?? 'ig', { size: 18 })}</i></span>`; }).join('')}</div>` : '';
  const rows = S.map((s) => { const w = who(s); return `<div class="bp-orow"><span class="bp-on"><i class="bp-flag" style="--oc:${esc(colour(s))}">${icon(MARK[s.kind] ?? 'ig', { size: 14 })}</i><span class="bp-onw"><b>${esc(w.nation || w.kind)}</b>${w.nation ? `<small>${esc(w.kind)}</small>` : ''}</span></span><span class="num">${esc(num(s.lv))}</span><span class="num ${s.div > 0 ? 'rt-up' : s.div < 0 ? 'rt-down' : ''}" title="Dividend paid (or loss covered) last week">${s.div ? esc(money(s.div)) : DASH}</span></div>`; }).join('');
  const table0 = S.length ? `<div class="bp-otab"><div class="bp-ohd"><span>Owner</span><span>Levels Owned</span><span>Dividends</span></div>${rows}</div>`
    : `<p class="na">${icon('ig')}Owned by ${esc({ 1: 'a building', 2: 'pops', 3: 'private owners', 4: 'the state', 5: 'traders', 7: 'overseas' }[rec.owners?.type] ?? 'owners')}</p>`;
  const kv = (ic, label, val) => `<div class="bp-kv"><span>${icon(ic)}${esc(label)}</span><b>${val}</b></div>`;
  const loans = (rec.loans ?? []).length ? table({ sortId: 'bd-loans', cols: [{ key: 'k', sort: true, label: 'Loan' }, { key: 'p', sort: true, label: 'Owed', num: true }, { key: 'r', sort: true, label: 'Rate', num: true }, { key: 'w', sort: true, label: 'A week', num: true }],
    rows: rec.loans.map((L) => ({ key: String(L.id), cells: { k: `${icon('bank')}${esc(L.kind ?? 'loan')}${L.foreign ? ` ${chip('info', 'foreign', { icon: 'flag' })}` : ''}`, p: value(L.principal, 'money'), r: value(L.rate, 'pct', { icon: 'trend' }), w: value(L.weekly, 'money') } })) }) : '';
  return `<section class="bp-sec bp-owners"><h3 class="bp-band">Owners</h3>${bar}${table0}`
    + `<div class="bp-fin">${kv('coin', 'Cash', esc(ok(A.bCash?.[i]) ? money(A.bCash[i]) : DASH))}${kv('bank', 'Debt (loans + arrears)', esc(ok(A.bDebt?.[i]) ? money(A.bDebt[i]) : DASH))}</div>`
    + loans + `<div class="bp-acts">${nudgeBtns(rec.nudges, me, typeName(tables, site.type))}</div>${natHtml(site.nat)}${levelsHtml(rec.levels)}</section>`;
}

/** natLine(l) -> one hover line of a nationalisation quote (fiscal/nationalize.js quote lines). */
const natLine = (l) => `${l.label}: ${l.fmt === 'money' ? money(l.value) : l.fmt === 'pct' ? signPct(l.value) : signed(l.value)}`;

/** natHtml(nat) -> Victoria 3's Nationalise action under the owners: how many private levels, the price per level, a level count,
 *  then Nationalise (paid) and, under Command Economy, Without compensation; the hover lists what sets the price and what follows.
 *  '' when the state may not nationalise anything here. Pure. */
export function natHtml(nat) {
  if (!nat?.levels) return '';
  const tip = (nat.lines ?? []).map(natLine).join('\n');
  if (nat.code === 'law') return `<div class="bp-acts bp-nat"><button type="button" class="gbtn" disabled title="Market Economy forbids nationalisation">${icon('lock', { size: 14 })}Nationalise · Market Economy forbids it</button></div>`;
  const opts = Array.from({ length: nat.levels }, (_, k) => `<option value="${k + 1}"${k + 1 === nat.levels ? ' selected' : ''}>${k + 1}</option>`).join('');
  return `<div class="bp-acts bp-nat" title="${esc(tip)}"><span>${icon('flag', { size: 14 })}${esc(num(nat.levels))} private level${nat.levels === 1 ? '' : 's'} · ${esc(money(nat.perLevel))} a level</span>`
    + `<select data-nat-levels aria-label="Levels to nationalise">${opts}</select>`
    + `<button type="button" class="gbtn" data-nationalize="paid" title="${esc(tip)}">${icon('coin', { size: 14 })}Nationalise</button>`
    + (nat.unpaid ? `<button type="button" class="gbtn" data-nationalize="unpaid" title="${esc('Without compensation: owners are paid nothing; three times the radicals and relations hit.\n' + tip)}">${icon('cross', { size: 14 })}Without compensation</button>` : '')
    + `</div>`;
}

/** stockpileHtml(tables, sv, sid) -> the building's Stockpile section (design/markets-trade.md "Prices and stocks"): one row per
 *  good it holds, inputs first: units held, a bar whose gold mark is the normal level (inputs: the weeks a building keeps; outputs:
 *  the good's normal cover), the weeks it holds, and what it does now: a short input costs output, an overfull shelf asks less.
 *  A row opens the good at this state, where Build and Import act on it. '' without stock data. */
export function stockpileHtml(tables, sv, sid) {
  const ins = (sv?.inputs ?? []).filter((y) => !y.service && ok(y.weeks)), outs = (sv?.outputs ?? []).filter((y) => ok(y.weeks));
  if (!ins.length && !outs.length) return '';
  const floor = sv.floor ?? 0.5;
  const row = (good, role, qty, weeks, normal, status, kind, tip) => {
    const name = goodName(tables, good), w = Math.max(0, Math.min(1, weeks / (2 * normal)));
    const go = ` data-open="good" data-args="${esc(JSON.stringify({ good, state: sid }))}"`;
    return `<div class="bp-sk"${go} title="${esc(`${tip}\nClick: open ${name} here, to build or import more.`)}">${icon(`g-${good}`, { size: 22, label: name })}`
      + `<span class="bp-skn">${esc(name)}<small>${role}</small> <b class="num">${esc(num1(qty))}</b></span>`
      + `<span class="bp-skbar" aria-label="${esc(`${weeksText(weeks)} against a normal ${weeksText(normal)}`)}"><i class="${kind ? `tn-${kind}` : ''}" style="width:${(w * 100).toFixed(1)}%"></i><em></em></span>`
      + `<span class="bp-skw num">${esc(weeksText(weeks))} <small>/ ${esc(weeksText(normal))}</small></span>`
      + (status ? `<span class="bp-sks">${status}</span>` : '') + `</div>`;
  };
  const rows = ins.map((y) => {
    const cost = (1 - (y.fill ?? 1)) * (1 - floor), kind = cost > 0.0005 ? (y.fill < 0.5 ? 'neg' : 'warn') : null;
    const status = kind ? chip(kind, `short: output ${MINUS}${pct(cost)}`, { icon: 'warning' }) : '';
    return row(y.good, 'input', y.stock, y.weeks, y.normal ?? 4, status, kind,
      `Input stock: ${num1(y.stock)} = ${weeksText(y.weeks)} of this week's need (${num1(y.need)} a week). Buildings keep about ${weeksText(y.normal ?? 4)}.`
      + `\nOutput = ${pct(floor)} + the rest × the scarcest input's stock over the week's need${cost > 0.0005 ? `: this one costs ${pct(cost)}` : ''}.`);
  }).concat(outs.map((y) => {
    const d = ok(y.ask) ? y.ask - 1 : null, glut = ok(d) && d < -0.05, low = ok(d) && d > 0.05;
    const status = glut ? chip('warn', `piling up: asks ${MINUS}${pct(-d)}`, { icon: 'warning' }) : low ? chip('info', `low: asks +${pct(d)}`, { sign: ARROW.up }) : '';
    return row(y.good, 'unsold', y.held, y.weeks, y.cover, status, glut ? 'warn' : null,
      `Unsold: ${num1(y.held)} = ${weeksText(y.weeks)} of its normal output (${num1(y.normal)} a week); a normal shelf holds ${weeksText(y.cover)}.`
      + `\nA fuller shelf asks less, an emptier one more: it asks ${ok(y.ask) ? pct(y.ask) : DASH} of its normal price.${glut ? '\nFind buyers (an export route) or cut output.' : ''}`);
  }));
  return `<section class="bp-sec bp-stock"><h3 class="bp-band">Stockpile</h3>`
    + `<p class="bp-skh">Goods held here, in weeks of use or output; the gold mark is the normal level.</p>${rows.join('')}</section>`;
}

/** shortHtml(sv, proc) -> one line when inputs bind: output held to the input factor, naming the scarcest input. */
export function shortHtml(sv, proc) {
  if (!sv || !((sv.factor ?? 1) < 0.9995)) return '';
  const worst = (sv.inputs ?? []).reduce((w, y) => ((y.fill ?? 1) < (w?.fill ?? 1) ? y : w), null);
  const name = worst ? (proc?.inputs?.find((x) => x.good === worst.good)?.name ?? worst.good) : 'an input';
  const t = tone(sv.factor < 0.75 ? 'neg' : 'warn', { icon: 'warning' });
  return `<p class="bp-short ${t.cls}" title="${esc(`Output = ${pct(sv.floor ?? 0.5)} + the rest × the scarcest input's stock over the week's need. A shortage costs at most half.`)}">${icon('warning', { size: 14 })}Inputs short: output at <b>${esc(pct(sv.factor))}</b>, ${esc(name)} scarcest</p>`;
}

/** methodSlotsHtml(tables, site, rec) -> one slot per method group (the tables have one chain per type): the active method, click opens the comparison. */
export function methodSlotsHtml(tables, site, rec, bars = '') {
  const ms = methodRows(tables, site.type);
  const wrap = (tiles, drop = '') => `<section class="bp-sec bp-pms"><div class="bp-pmrow"><div class="bp-slots">${tiles}</div>${bars}</div>${drop}</section>`;
  if (!ms.length) return bars ? wrap('') : '';
  const active = ms.find((m) => m.id === site.techniqueId) ?? ms[0];
  const groups = rec?.methods?.groups ?? [];
  if (groups.some((g) => g.group !== 'technique')) return groupSlotsHtml(tables, site, rec, groups, wrap);   // TECH-REWORK s.2: one slot per group
  const cards = rec?.methods?.cards ?? [];
  const open = cards.filter((c) => c.open || c.current).length || 1;
  const slot = (m, on, lk, tip, n = 0) => `<button type="button" class="bp-slot${on ? ' on' : ''}${lk ? ' lk' : ''}" data-compare="1" title="${esc(tip)}">${icon(methodIconId(ms.find((x) => x.id === m.id) ?? m), { size: 52, label: m.name })}${n > 1 ? `<i class="bp-cnt">${num(n)}</i>` : ''}${lk ? `<i class="bp-lk">${icon('lock', { size: 14 })}</i>` : ''}</button>`;
  const next = cards.find((c) => !c.current && !c.open);
  const fresh = freshOf(cards, cards.find((c) => c.current) ?? cards[0]);
  const first = slot(active, true, false, `${active.name} (active)\nCompare this method with the others${fresh.length ? `\nNew from technology: ${fresh.map((c) => c.name).join(', ')}` : ''}`, open)
    .replace(/<\/button>$/, fresh.length ? '<i class="bp-dot" aria-label="new method available"></i></button>' : '</button>');
  return wrap(first + (next ? slot({ id: next.id, name: next.name }, false, true, `${next.name}: locked, ${noCode(next.needsText || (next.needs ?? []).join(', '))}`) : ''));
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

function modifiersTab(d, site, store) {
  const A = store.snap?.arrays ?? {}, i = site.i, line = (ic, label, val, src) => `<div class="bp-mod">${icon(ic, { size: 14 })}<span>${esc(label)}</span><b>${val}</b><small>${esc(src)}</small></div>`;
  const outM = A.bOutM?.[i];
  return `<div class="bp-mods">`
    + line('gauge', 'Output run', esc(pct(Math.min(1, A.bRun?.[i] ?? 0))), 'staff, inputs and idle levels (below)')
    + (ok(outM) ? line('warning', 'Turmoil, laws and events', outM >= 0.995 ? '±0' : `${MINUS}${esc(pct(1 - outM))}`, 'Interest Groups, laws, strikes') : '')
    + `</div>${ledgerHtml(d.buse)}${d.bstaff ? ledgerHtml(d.bstaff) : ''}`;
}

export const TABS = [['info', 'Information', 'info'], ['workforce', 'Workforce', 'worker'], ['modifiers', 'Modifiers', 'scales'], ['history', 'History', 'trend']];

/** infoTab(ctx) -> Victoria 3's Information tab: info block, action icons with the level control, method tiles beside the
 *  employment and cash bars, Process, then ours: Stockpile and what holds it back; then Vacancies and Owners as in Victoria 3. */
function infoTab(ctx) {
  const { store, tables, site, rec, d = {}, series } = ctx;
  const A = store.snap?.arrays ?? {}, i = site.i, proc = ctx.proc;
  const val = (k) => d.bstaff?.lines?.find((x) => x.key === k)?.value;
  const emp = val('employed'), need = val('need');   // thousands of workers
  const staff = ok(emp) && ok(need) ? { emp, need } : null;
  const v = v3Figures(site, ctx.avg ?? productivityAverages(store));
  const hold = holdBackHtml(tables, store.lists.buildings[i], site.stateId, d, A, i, rec?.staffShort, !!site.buildable, rec?.nudges);
  const bars = barsHtml(staff, ok(site.heads) && site.heads > 0 ? site.heads : null, A.bCash?.[i], A.bReserve?.[i]);
  return infoHtml({ site, rank: rankOf(ctx.sites ?? [], site), v, series, cash: A.bCash?.[i], proc, bstaff: d.bstaff?.error ? null : d.bstaff, nu: rec?.nudges, me: ctx.me, lv: rec?.levels })
    + methodSlotsHtml(tables, site, rec, bars)
    + (rec?.trade ? `<section class="bp-sec"><h3 class="bp-band">Trade in this state</h3>${tradeHtml(tables, rec.trade, A.bCap?.[i])}</section>` : processHtml(store, tables, site, proc, rec?.stockView, rec?.admin)) + stockpileHtml(tables, rec?.stockView, site.stateId) + hold
    + vacanciesHtml(rec) + ownersHtml(rec, site, store, tables, ctx.me);
}

export function tabHtml(tab, ctx0) {
  const ctx = ctx0.subWant && ctx0.rec ? { ...ctx0, rec: { ...ctx0.rec, nudges: subsidyShown(ctx0.rec.nudges, ctx0.subWant, ctx0.site.id) } } : ctx0;
  const { rec, site, store, tables, me, d, series } = ctx;
  const body = tab === 'workforce' ? workforceTab(rec, site, tables) : tab === 'modifiers' ? modifiersTab(d, site, store) : tab === 'history' ? historyTab(series) : infoTab(ctx);
  return `<section class="bp-sec bp-tabs"><div class="bp-tabbar" role="tablist">${TABS.map(([k, label, ic]) => `<button type="button" role="tab" aria-selected="${tab === k}" class="${tab === k ? 'on' : ''}" data-tab="${k}">${icon(ic, { size: 14 })}${label}</button>`).join('')}</div><div class="bp-tabbody">${body}</div></section>`;
}

/** lockTextOf(card) -> why a card cannot be chosen now: the technology it needs, or the group step a gate names ("needs Steam engine here"); '' when open. */
/** noCode(text) -> the text without technology ids ("needs P-29 Power loom" -> "needs Power loom"): ids are for designers. */
export const noCode = (t) => String(t ?? '').replace(/\b[A-Z]{1,2}-\d+[a-z]?\s*/g, '');
export const lockTextOf = (c) => noCode(c.open || c.current ? '' : c.lock?.code === 'gate' ? c.lock.text : c.lock?.text ?? `needs ${c.needsText ?? ''}`);

/** freshOf(cards, on) -> the group's options a technology opened (not start options) that rank above the active one and are not in
 *  use: the slot's dot (Victoria 3 style: where the player sees what a new technology did). */
export const freshOf = (cards, on) => cards.filter((c) => c.open && !c.current && (c.needs ?? []).length > 0 && (c.step ?? c.order ?? 0) > (on?.step ?? on?.order ?? 0));

/** groupSlotsHtml(tables, site, rec, groups) -> one slot per method group (technique, power, labour saving, secondary): the active option, and the next locked one with its reason. */
function groupSlotsHtml(tables, site, rec, groups, wrap) {
  const slots = groups.map((g) => {
    const on = g.cards.find((c) => c.current) ?? g.cards[0], next = g.cards.find((c) => !c.current && !c.open && c.step > on.step) ?? g.cards.find((c) => !c.current && !c.open);
    const art = g.group === 'technique' ? methodIconId(methodRows(tables, site.type).find((x) => x.id === on.id) ?? on) : (site.pms?.find((x) => x.group === g.group)?.icon ?? 'gear-run');
    const fresh = freshOf(g.cards, on), to = g.cards.find((c) => c.switchTo), got = Math.round((rec?.methods?.switching?.got ?? 0) * 100);
    const n = g.cards.filter((c) => c.open || c.current).length;
    const tip = `${g.label}: ${on.name}` + (to ? `\nSwitching to ${to.name}: ${got}% of equipment in` : fresh.length ? `\nNew: ${fresh.map((c) => c.name).join(', ')}` : next ? `\nNext: ${next.name}, ${lockTextOf(next)}` : '') + `\n${num(n)} available · click to change`;
    return `<button type="button" class="bp-slot on${UI.pm === g.group ? ' pm-open' : ''}${to ? ' bp-swing' : ''}" data-pmg="${esc(g.group)}" aria-expanded="${UI.pm === g.group}" title="${esc(tip)}">${icon(art, { size: 52, label: on.name })}`
      + (n > 1 ? `<i class="bp-cnt">${num(n)}</i>` : '') + (to ? `<i class="bp-swp" title="It keeps ${esc(on.name)} until all its equipment is delivered">${esc(num(got))}%</i>` : '')
      + `${fresh.length ? '<i class="bp-dot" aria-label="new method available"></i>' : ''}</button>`;
  });
  const og = groups.find((g) => g.group === UI.pm);
  return wrap(slots.join(''), og ? pmDropHtml(tables, site, rec, og) : '');
}

/** ioHtml(tables, c) -> a method card's inputs -> outputs and its jobs, as Victoria 3's picker shows them: amounts a week for the
 *  whole building (the hover card gives them per level). */
export function ioHtml(tables, c) {
  const ch = (x) => { const id = x.good.replace(/^service:/, ''); return `<span class="cp-g" title="${esc(goodName(tables, id))}">${icon(`g-${id}`, { size: 14, label: goodName(tables, id) })}${esc(num1(x.qty ?? 0))}</span>`; };
  const ins = (c.inputs ?? []).filter((x) => x.qty > 0), outs = (c.outputs ?? []).filter((x) => x.qty > 0);
  const heads = Object.values(c.staff ?? {}).reduce((a, x) => a + x, 0);
  return `<span class="cp-io">${ins.length ? ins.map(ch).join(' ') : '<span class="na">no inputs</span>'} <i>${ARROW.right}</i> ${outs.length ? outs.map(ch).join(' ') : c.bureaucracy ? esc(c.bureaucracy)+' Bureaucracy / level' : '<span class="na">nothing</span>'}</span>`
    + `<span class="cp-x" title="Jobs, whole building">${icon('worker', { size: 13 })}${esc(kHeads(heads))}</span>`;
}

/** effectHtml(tables, e, own) -> a method option's effect (bmodel pmEffect, per level a week) as Victoria 3 lists it on each method:
 *  goods used -> goods made, then jobs by profession. own = a power, labour or secondary option: signed changes over the base option. */
export function effectHtml(tables, e, own = false) {
  const prof = (id) => tables?.professions?.rows?.find((r) => r.id === id)?.name ?? id;
  const q = (v) => (own ? signed(num1, v) : num1(v));
  const g = (x, verb) => { const id = x.good.replace(/^service:/, ''), n = goodName(tables, id);
    return `<span class="cp-g" title="${esc(`${n}: ${q(x.qty)} ${verb} a week, per level`)}">${icon(`g-${id}`, { size: 14, label: n })}${esc(q(x.qty))}</span>`; };
  const j = (x) => `<span class="cp-g" title="${esc(`${prof(x.prof)}: ${own ? signed(kHeads, x.qty) : kHeads(x.qty)} jobs per level`)}">${icon('worker', { size: 13 })}${esc(own ? signed(kHeads, x.qty) : kHeads(x.qty))} ${esc(prof(x.prof))}</span>`;
  if (!e.inputs.length && !e.outputs.length && !e.staff.length) return `<span class="na">${own ? 'no change: the base option' : 'no goods or jobs'}</span>`;
  const goods = own
    ? [e.inputs.length ? `<span class="cp-io">uses ${e.inputs.map((x) => g(x, 'used')).join(' ')}</span>` : '', e.outputs.length ? `<span class="cp-io">makes ${e.outputs.map((x) => g(x, 'made')).join(' ')}</span>` : '']
    : [`<span class="cp-io">${e.inputs.length ? e.inputs.map((x) => g(x, 'used')).join(' ') : '<span class="na">no inputs</span>'} <i>${ARROW.right}</i> ${e.outputs.length ? e.outputs.map((x) => g(x, 'made')).join(' ') : e.bureaucracy ? esc(e.bureaucracy)+' Bureaucracy' : '<span class="na">nothing</span>'}</span>`];
  return goods.filter(Boolean).join('') + (e.staff.length ? `<span class="cp-io">${e.staff.map(j).join(' ')}</span>` : '');
}

/** pmDropHtml(tables, site, rec, g) -> the V3 dropdown under a slot: every option of the group with its profit change, the active one
 *  marked, locked ones with their reason, and a Switch button where the building may switch (hover a row: the prediction card). */
export function pmDropHtml(tables, site, rec, g) {
  const mc = rec?.methods ?? {}, on = g.cards.find((c) => c.current) ?? g.cards[0];
  const sw = mc.switching, swTo = g.cards.find((c) => c.switchTo);
  const why = !mc.canSwitch ? 'Only the nation that owns these states can change its methods.'
    : sw ? `A switch${swTo ? ` to ${swTo.name}` : ''} is waiting for its equipment (${num(Math.round((sw.got ?? 0) * 100))}% delivered). The building keeps its current method until all of it is in.`
    : mc.lockLeft > 0 ? `Changed recently: next change in ${num(mc.lockLeft)} weeks.` : '';
  const row = (c) => {
    const dP = (c.profit ?? 0) - (on.profit ?? 0);
    // a technique shows its whole-building goods and jobs; a power, labour or secondary option what it adds over the base option
    // (the whole mix hid it: Horse machinery read the same as None), per level a week
    const io = `<span class="pd-io">${g.group === 'technique' ? ioHtml(tables, c) : effectHtml(tables, pmEffect(tables, site.methodId, c.id, g.group), true)}</span>`;
    const lock = !c.open && !c.current ? `<span class="pd-lk">${icon('lock', { size: 12 })}${esc(lockTextOf(c))}</span>` : '';
    const act = c.current ? `<span class="pd-on">${icon('check', { size: 12 })}active</span>`
      : c.switchTo ? `<span class="pd-sw">${icon('wrench', { size: 12 })}switching · ${esc(num(Math.round((sw?.got ?? 0) * 100)))}% of equipment in</span>`
      : !c.open || !mc.canSwitch || mc.lockLeft > 0 || sw ? ''
        : `<button type="button" class="gbtn" data-set-method="${esc(c.send ?? c.id)}" data-method-name="${esc(c.name)}" data-dprofit="${esc(String(dP))}"${c.with?.length ? ` title="Also switches ${esc(c.with.join(', '))}, which this method needs here"` : ''}>${icon('gear-run', { size: 13 })}Switch${c.with?.length ? ` <small>+ ${esc(c.with.join(', '))}</small>` : ''}</button>`;
    const art = g.group === 'technique' ? methodIconId(methodRows(tables, site.type).find((x) => x.id === c.id) ?? c) : stepIconId(stepRow(tables, c.id) ?? { id: c.id }, g.group);
    return `<div class="cp pd-r${c.current ? ' on' : ''}${!c.open && !c.current ? ' lk' : ''}" data-card="${esc(c.id)}" tabindex="0">${icon(art, { size: 24, label: c.name })}`
      + `<b class="pd-n">${esc(c.name)}</b><span class="pd-d num ${c.current ? '' : toneOf(dP)}" title="Change in weekly profit at today's prices">${c.current ? '' : `${upDown(dP)} ${esc(sgn(dP))}/wk`}</span>${io}${lock}${act}</div>`;
  };
  return `<div class="bp-pmdd" role="listbox" aria-label="${esc(g.label)}"><div class="pd-h">${esc(g.label)}<button type="button" class="bp-x" data-pmg="" title="Close" aria-label="close">${icon('cross', { size: 12 })}</button></div>`
    + g.cards.map(row).join('') + (why ? `<p class="pd-why">${icon('lock', { size: 12 })}${esc(why)}</p>` : '') + `</div>`;
}

// ---------------------------------------------------------------- the method comparison

/** predictCard(card, cur, store, tables, site, lvl) -> the V3-style method tooltip: the active method's totals, or what switching to `card` changes.
 *  { active, name, group, lvl, balance: [now, after], made/used: [{ good, name, qty:[now, after], price:[now, after] }],
 *    jobs: [{ prof, qty:[now, after] }], bill, ramp, lock } */
export function predictCard(card, cur, store, tables, site, lvl = 1, group = '') {
  const info = goodsInfo(store, tables, site), active = card.id === cur.id;
  const goods = new Set([...card.outputs.map((x) => x.good), ...card.inputs.map((x) => x.good), ...cur.outputs.map((x) => x.good), ...cur.inputs.map((x) => x.good)]);
  const q = (xs, g, f = 'qty') => xs.find((x) => x.good === g)?.[f] ?? 0;
  const px = new Map();
  let after = -(card.wages ?? 0);
  for (const g of goods) {
    const i = info(g), dS = q(card.outputs, g) - q(cur.outputs, g), dD = q(card.inputs, g) - q(cur.inputs, g);
    // today's price moved by the switch's own effect: next week's clearing (core/market/curve.js priceAfter) with and without the
    // change, as a ratio (the book with no change already differs from today's price, and that gap must not read as the switch's)
    const x = { base: i.base, price: i.price, F: i.supply, D: i.demand, cover: i.cover, eta: i.eta };
    const f0 = ok(i.base) && ok(i.supply) && ok(i.demand) && i.cover > 0 ? priceAfter(x) : null;
    const f1 = f0 > 0 ? priceAfter({ ...x, dS, dD }) : null;
    const p1 = ok(i.price) && f0 > 0 && ok(f1) ? i.price * f1 / f0 : i.price;
    px.set(g, { before: i.price, after: p1 });
    after += q(card.outputs, g) * (p1 ?? 0) - q(card.inputs, g) * (p1 ?? 0);
  }
  const row = (xs, ys) => [...new Set([...xs.map((x) => x.good), ...ys.map((x) => x.good)])].map((g) => ({ good: g, name: goodName(tables, g.replace(/^service:/, '')), qty: [q(ys, g), q(xs, g)], price: [px.get(g)?.before, px.get(g)?.after] }));
  const profs = [...new Set([...Object.keys(card.staff ?? {}), ...Object.keys(cur.staff ?? {})])];
  return {
    active, name: card.name, group, lvl: lvl > 0 ? lvl : 1,
    balance: [cur.profit, active ? cur.profit : after], made: row(card.outputs, cur.outputs).filter((x) => x.qty[0] > 0 || x.qty[1] > 0),
    used: row(card.inputs, cur.inputs).filter((x) => x.qty[0] > 0 || x.qty[1] > 0),
    jobs: profs.map((prof) => ({ prof, qty: [cur.staff?.[prof] ?? 0, card.staff?.[prof] ?? 0] })).filter((j) => j.qty[0] > 0.0005 || j.qty[1] > 0.0005),
    bill: card.equipCost ?? 0, ramp: card.rampMonths,
    lock: !card.open && !active ? lockTextOf(card) : '',
  };
}

/** ownPart(on, base, ...) -> the predictCard record of what the active option `on` of a power, labour or secondary group adds to the
 *  building over the group's base option `base` (Muscle, None), at today's prices: the slot's hover, as V3 shows each method's own part. */
export function ownPart(on, base, store, tables, site, lvl = 1, group = '') {
  const p = predictCard(on, base, store, tables, site, lvl, group);
  const moved = (x) => Math.abs(x.qty[1] - x.qty[0]) > 0.0005;
  return { ...p, own: true, base: on.id === base.id ? '' : base.name, balance: [base.profit ?? 0, on.profit ?? 0], lock: '', made: p.made.filter(moved), used: p.used.filter(moved) };
}

/** predictHtml(p, tables) -> the card, in Victoria 3's order: name, weekly balance (and its change), goods production, goods consumption,
 *  employment (increased / decreased when switching), then the switch bill and what unlocks it. Every amount per level
 *  (the page around it shows the building's totals). */
export function predictHtml(p, tables) {
  const L = p.lvl, prof = (id) => tables?.professions?.rows?.find((r) => r.id === id)?.name ?? id;
  const more = (d, f) => (Math.abs(d) < 0.0005 ? 'no change' : `${d > 0 ? '+' : MINUS}${f(Math.abs(d))} ${d > 0 ? 'more' : 'less'}`);
  const price = (x, sign) => {
    const [a, b] = x.price;
    if (x.good.startsWith('service:') || !ok(a)) return '';
    return p.active || p.own || !ok(b) || Math.abs(b - a) < 0.005 ? `<span class="pr-p">${esc(money(a))}</span>`
      : `<span class="pr-p">${esc(money(a))} ${ARROW.right} <b class="${toneOf((b - a) * sign)}">${esc(money(b))}</b></span>`;
  };
  // goods: sign + for production, - for consumption; switching shows the change ("+4 more"), the active method its amounts
  const goods = (x, sign) => {
    const [a, b] = x.qty, d = b - a, good = sign > 0 ? d : -d;
    const big = p.active ? `${sign > 0 ? '+' : MINUS}${num1(b / L)}` : more(d / L, num1);
    return `<div class="pr-r">${icon(`g-${x.good.replace(/^service:/, '')}`, { size: 16, label: x.name })}<span class="pr-n">${esc(x.name)}</span>`
      + `<span class="pr-q"><b class="${p.active ? '' : toneOf(good)}">${esc(big)}</b></span>${price(x, sign)}</div>`;
  };
  const jobRow = (j) => {
    const [a, b] = j.qty, d = b - a;
    const big = p.active ? kHeads(b / L) : `${d > 0 ? '+' : MINUS}${kHeads(Math.abs(d) / L)}`;
    return `<div class="pr-r">${icon('worker', { size: 15 })}<span class="pr-n">${esc(prof(j.prof))}</span><span class="pr-q"><b>${esc(big)}</b></span></div>`;
  };
  const sec = (title, rows) => (rows ? `<div class="pr-s">${title}</div>${rows}` : '');
  const made = p.made.map((x) => goods(x, 1)).join(''), used = p.used.map((x) => goods(x, -1)).join('');
  const changed = (j) => Math.abs(j.qty[1] - j.qty[0]) > 0.0005;
  if (p.own) {
    const dB = p.balance[1] - p.balance[0];
    return `<div class="pr-h">${esc(p.name)}${p.group ? `<small>${esc(p.group)} · active</small>` : ''}</div>`
      + (p.base ? `<div class="pr-r pr-bal"><span>Adds to the weekly balance</span><b class="${toneOf(dB)}">${esc(sgn(dB / L))}</b></div><hr class="pr-hr">`
        + sec('Goods production', made) + sec('Goods consumption', used)
        + sec('Increased employment', p.jobs.filter((j) => changed(j) && j.qty[1] > j.qty[0]).map(jobRow).join(''))
        + sec('Decreased employment', p.jobs.filter((j) => changed(j) && j.qty[1] < j.qty[0]).map(jobRow).join(''))
        + `<div class="pr-f">Per level, a week · compared with ${esc(p.base)} · today's prices</div>`
        : `<div class="pr-r">The base option: it adds no goods, inputs or jobs. Click to see the other options.</div>`);
  }
  const jobs = p.active ? sec('Employment', p.jobs.map(jobRow).join(''))
    : sec('Increased employment', p.jobs.filter((j) => changed(j) && j.qty[1] > j.qty[0]).map(jobRow).join(''))
      + sec('Decreased employment', p.jobs.filter((j) => changed(j) && j.qty[1] < j.qty[0]).map(jobRow).join(''));
  const dBal = p.balance[1] - p.balance[0];
  return `<div class="pr-h">${p.active ? esc(p.name) : `Switch to ${esc(p.name)}`}${p.group ? `<small>${esc(p.group)}${p.active ? ' · active' : ''}</small>` : ''}</div>`
    + (p.active ? `<div class="pr-r pr-bal"><span>Weekly balance</span><b class="${toneOf(p.balance[0])}">${esc(money(p.balance[0] / L))}</b></div>`
      : `<div class="pr-r pr-bal"><span>Predicted weekly balance</span><span><b>${esc(money(p.balance[1] / L))}</b> <b class="${toneOf(dBal)}">(${esc(sgn(dBal / L))} from current)</b></span></div>`)
    + `<hr class="pr-hr">`
    + sec('Goods production', made) + sec('Goods consumption', used) + jobs
    + (p.lock ? `<div class="pr-lock">${icon('lock', { size: 13 })}${esc(p.lock)}</div>` : '')
    + `<div class="pr-f">Per level, a week${p.active ? '' : ' · prices after the market responds'}</div>`;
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
    : 'Only the nation that owns these states can change its methods.';
  const rowOf = (c) => {
    const dP = c.profit - cur.profit;
    const be = c.breakEven;
    const un = c.unskilled;
    const brk = c.current ? '' : un ? `<span class="${un.pays ? 'rt-up' : 'rt-down'}" title="Saves ${esc(un.prof)}: it pays when their weekly wage is above ${esc(money(un.wStar))} (now ${esc(money(un.wageNow))}), at today's prices.">${un.pays ? ARROW.up : ARROW.down} ${esc(money(un.wStar))}<small> better above</small></span>`
      : be?.any === 'always' ? `<span class="rt-up" title="Earns more than the active method at every wage level, at today's prices">${ARROW.up} better at any wage</span>`
      : be?.any === 'never' ? `<span class="rt-down" title="Earns less than the active method at every wage level, at today's prices">${ARROW.down} never better</span>`
        : be ? `<span class="${be.pays ? 'rt-up' : 'rt-down'}" title="The wage level at which this method and the active one earn the same at today's prices. Pays ${be.side === 'below' ? 'below' : 'above'} it. Wage now ${esc(money(be.wageNow))}.">${be.pays ? ARROW.up : ARROW.down} ${esc(money(be.wage))}<small>${be.side === 'below' ? ' worse above' : ' better above'}</small></span>` : '';
    const lock = !c.open && !c.current && c.lock?.code === 'gate' ? `<span class="cp-lock">${icon('lock', { size: 12 })}${esc(c.lock.text)}</span>`
      : !c.open && !c.current ? `<span class="cp-lock">${icon('lock', { size: 12 })}needs ${(c.needs ?? []).map((x) => `<a role="link" tabindex="0" data-open="techtree" data-args="${esc(JSON.stringify({ tech: x }))}">${esc(techName(x))}</a>`).join(', ') || esc(noCode(c.needsText))}</span>` : '';
    const sw = c.current ? `<span class="cp-now">${icon('check', { size: 12 })}active</span>`
      : c.switchTo ? `<span class="pd-sw">${icon('wrench', { size: 12 })}switching · ${esc(num(Math.round((mc.switching?.got ?? 0) * 100)))}% of equipment in</span>`
      : !c.open ? '' : mc.canSwitch && !(mc.lockLeft > 0) && !mc.switching ? `<button type="button" class="gbtn" data-set-method="${esc(c.send ?? c.id)}" data-method-name="${esc(c.name)}" data-dprofit="${esc(String(dP))}" title="Changes at once, at no cost${c.with?.length ? `. Also switches ${esc(c.with.join(', '))}, which this method needs here` : ''}">${icon('gear-run', { size: 13 })}Switch${c.with?.length ? ` <small>+ ${esc(c.with.join(', '))}</small>` : ''}</button>` : '';
    return `<div class="cp${c.current ? ' on' : ''}${!c.open && !c.current ? ' lk' : ''}" data-card="${esc(c.id)}" tabindex="0">`
      + `<div class="cp-1">${icon(methodIconId(methodRows(tables, site.type).find((x) => x.id === c.id) ?? c), { size: 26 })}<b class="cp-n">${esc(c.name)}${c.current ? ` ${icon('check', { size: 12 })}` : ''}${freshIds.has(c.id) ? ` <em class="bp-new" title="Opened by a technology you know; not in use here">● new</em>` : ''}</b>`
      + `<span class="cp-pf num ${c.profit >= 0 ? 'rt-up' : 'rt-down'}">${c.profit >= 0 ? ARROW.up : ARROW.down} ${esc(money(c.profit))}</span><span class="cp-d num ${c.current ? '' : toneOf(dP)}">${c.current ? '—' : `${upDown(dP)} ${esc(sgn(dP))}`}</span><span class="cp-be">${brk || (c.current ? '—' : '')}</span></div>`
      + `<div class="cp-2">${ioHtml(tables, c)}${lock}${sw}</div></div>`;
  };
  const rows = groups.map((g) => (groups.length > 1 ? `<h4 class="cp-grp">${esc(g.label)}</h4>` : '') + g.cards.map(rowOf).join('')).join('');
  return `<section class="bp-sec bp-cmp"><h3>${icon('scales', { size: 16 })}Compare methods<small>amounts a week for the whole building, at today's prices · hover a row for per-level values</small><button type="button" class="bp-x" data-compare="0" title="Back to the building" aria-label="close the comparison">${icon('cross', { size: 14 })}</button></h3>`
    + `<div class="cp-head"><span>Method · output ← inputs · staff</span><span>Profit/wk</span><span>Δ vs active</span><span>Break-even wage</span></div>${rows}`
    + (why ? `<p class="bp-note">${icon('lock')}${esc(why)}</p>` : '') + `<p class="bp-note">${icon('info')}Hover a method for what switching would do; click it to pin the card. ${esc(rampNote)}</p></section>`;
}

/** pageHtml(ctx) -> the whole page; ctx = { store, tables, me, site, sites, rec, d, series, ui } */
export function pageHtml(ctx) {
  const { store, tables, site, rec, ui = UI } = ctx;
  const head = headerHtml(site);
  if (ui.compare) return `${head}${compareHtml({ rec, tables, site, store, me: ctx.me })}`;
  return `${head}${tabHtml(TABS.some(([k]) => k === ui.tab) ? ui.tab : 'info', ctx)}`;
}

// ---------------------------------------------------------------- the controller

// Victoria 3 layout of the page (reference/ui/v3/buildings/building-information.jpg), scoped here like blist.js so theme.css stays as is.
const CSS = `
.bp .bp-head { display: block; text-align: center; padding: 8px 8px 6px; margin-bottom: 0; }
.bp .bp-head h2 { margin: 0; font: 600 22px var(--title); font-variant: small-caps; letter-spacing: .04em; color: var(--gold-hi); }
.bp .bp-head .bp-state { font-size: 13px; color: var(--gold); text-decoration: none; cursor: pointer; } .bp .bp-head .bp-state b { color: #9fd0ff; }
.bp .bp-head .bp-state:hover b { text-decoration: underline; }
.bp .bp-tabs { margin-top: 0; } .bp .bp-tabbar { flex-wrap: nowrap; } .bp .bp-tabbar button { flex: 1 1 0; min-width: 0; justify-content: center; gap: 3px; padding: 2px 3px; font-size: 12px; white-space: nowrap; overflow: hidden; }
.bp .bp-band { display: flex; align-items: center; gap: 6px; margin: 10px 0 8px; padding: 6px 12px; background: linear-gradient(180deg, #3b5874, #233a52 60%, #1d3046); border-top: 1px solid #ffffff1f; border-bottom: 2px solid #b8913f; font: 400 18px var(--serif); font-variant: normal; letter-spacing: .01em; color: #c3ccd4; }
.bp .bp-info { display: grid; grid-template-columns: auto minmax(0, 1fr) 112px; gap: 10px; align-items: center; padding: 6px 2px 10px; }
.bp .bp-art { position: relative; display: block; } .bp .bp-art .ic { border-radius: 4px; border: 2px solid #5b4a2e; box-shadow: 0 0 0 1px #000, 0 2px 6px #000a; }
.bp .bp-facts { display: grid; gap: 6px; min-width: 0; } .bp .bp-fact { display: flex; gap: 6px; align-items: baseline; font: 15px var(--serif); min-width: 0; color: #d6dbe0; }
.bp .bp-fact > .ic { align-self: center; } .bp .bp-fact b { color: #fff; font-variant-numeric: tabular-nums; } .bp .bp-fact span { min-width: 0; line-height: 1.15; }
.bp .bp-fact1 { font-size: 17px; } .bp .bp-wage b { color: #fff; } .bp .bp-wage u { text-decoration-color: #fff8; } .bp .bp-wage span { color: var(--gold); }
.bp .bp-prod { display: grid; justify-items: center; gap: 1px; padding: 4px; background: #0006; border: 1px solid #ffffff22; border-radius: 3px; cursor: help; text-align: center; }
.bp .bp-prod > b { font: 400 20px var(--serif); } .bp .bp-prod small { color: var(--dim); font-size: 11px; line-height: 1.15; }
.bp .bp-prod.pos > b { color: var(--pos); } .bp .bp-prod.neg > b { color: var(--neg); } .bp .bp-prod .hc { margin: 0; } .bp .bp-prod :is(.hc-h, .hc-lg, .hc-k, .hc-x, .hc-read, .hc-rv, .hc-bt) { display: none; } .bp .bp-prod .na { font-size: 11px; padding: 10px 0; }
.bp .bp-acts3 { display: flex; gap: 6px; align-items: center; padding: 8px 2px; border-top: 1px solid #ffffff14; }
.bp .bp-ib { width: 36px; height: 36px; min-height: 0; padding: 0; border-radius: 50%; justify-content: center; }
.bp .bp-ib.on { border-color: var(--gold); box-shadow: 0 0 0 1px var(--gold), inset 0 0 8px #d9b44a66; color: var(--gold); }
.bp .bp-lvc { margin-left: auto; display: inline-flex; align-items: center; gap: 4px; padding: 2px 4px; background: #0008; border: 1px solid #ffffff1f; border-radius: 20px; }
.bp .bp-lvb { width: 28px; height: 28px; min-height: 0; padding: 0; border-radius: 50%; justify-content: center; font: 700 18px/1 var(--serif); }
.bp .bp-lvn { display: grid; justify-items: center; gap: 2px; min-width: 70px; } .bp .bp-lvn b { font: 400 16px/1 var(--serif); color: #fff; } .bp .bp-lvn small { font-size: 11px; color: var(--gold); margin-left: 2px; }
.bp .bp-lvn i { display: block; width: 100%; height: 5px; background: #0c1620; border-radius: 3px; overflow: hidden; } .bp .bp-lvn em { display: block; height: 100%; background: linear-gradient(180deg, #5b8ee6, #2c58b8); }
.bp .bp-menu { margin-left: 4px; }
.bp .bp-pmrow { display: flex; gap: 8px; align-items: stretch; }
.bp .bp-slots { display: flex; flex-wrap: wrap; gap: 6px; flex: 1 1 auto; min-width: 0; }
.bp .bp-slot { position: relative; flex: 0 0 auto; width: 66px; height: 66px; min-height: 0; padding: 0; justify-content: center; border-radius: 3px; background: linear-gradient(180deg, #4a3f30, #2a241c); border: 1px solid #00000099; box-shadow: inset 0 0 0 1px #ffffff1a, 0 2px 4px #000a; }
.bp .bp-slot:hover, .bp .bp-slot.pm-open { box-shadow: inset 0 0 0 1px var(--gold-hi), 0 0 6px #e6c66f66; }
.bp .bp-slot.lk { filter: grayscale(.8) brightness(.7); }
.bp .bp-cnt { position: absolute; top: -5px; right: -5px; min-width: 18px; height: 18px; padding: 0 3px; border-radius: 9px; background: #1d3a2a; border: 1px solid #000; color: #7fe07f; font: 700 12px/16px var(--serif); font-style: normal; text-align: center; }
.bp .bp-lk { position: absolute; bottom: 2px; right: 2px; font-style: normal; } .bp .bp-swp { position: absolute; bottom: 2px; left: 2px; font: 700 11px var(--serif); font-style: normal; color: var(--gold-hi); text-shadow: 0 0 3px #000; }
.bp .bp-slot .bp-dot { position: absolute; top: 3px; left: 3px; }
.bp .bp-bars { display: grid; grid-template-rows: 1fr 1fr; gap: 6px; flex: 0 0 44%; }
.bp .bp-vb { position: relative; display: flex; align-items: center; min-height: 28px; border-radius: 3px; overflow: hidden; background: #0b1218; border: 1px solid #000; box-shadow: inset 0 0 0 1px #ffffff1f; }
.bp .bp-vb i { position: absolute; inset: 0 auto 0 0; } .bp .bp-vb b { position: relative; display: block; padding: 0 10px; font: 400 16px/1 var(--serif); color: #fff; text-shadow: 0 1px 2px #000; }
.bp .bp-vb-emp i { background: linear-gradient(180deg, #4d9ccf, #1e6aa0 55%, #17557f); }
.bp .bp-vb-cash { border-color: #6b4f1d; } .bp .bp-vb-cash i { background: linear-gradient(180deg, #d9a14e, #a8702a 55%, #7d5219); }
.bp .bp-io { display: grid; grid-template-columns: minmax(0, 1fr) 30px minmax(0, 1fr); gap: 6px; align-items: center; padding: 6px 2px 4px 8px; }
.bp .bp-col { display: grid; gap: 6px; min-width: 0; }
.bp .bp-arrow { justify-self: center; width: 26px; height: 26px; background: #4d9ccf; clip-path: polygon(0 32%, 52% 32%, 52% 4%, 100% 50%, 52% 96%, 52% 68%, 0 68%); filter: drop-shadow(0 1px 1px #000); }
.bp .bp-gl { position: relative; display: flex; gap: 6px; align-items: center; height: 36px; padding: 0 8px 0 36px; background: linear-gradient(180deg, #3f5770, #263b51 55%, #1d2f42); border: 1px solid #000a; border-radius: 4px; box-shadow: inset 0 1px 0 #ffffff26, 0 2px 3px #000a; min-width: 0; font: 15px var(--serif); color: #e8eef3; }
.bp .bp-gl .bp-gi { position: absolute; left: -8px; top: 50%; transform: translateY(-50%); line-height: 0; filter: drop-shadow(0 1px 2px #000); }
.bp .bp-admin { display:block; height:auto; box-sizing:border-box; white-space:normal; width:100%; padding:8px; font:inherit; color:#f2d490; background:#192d40; border:1px solid #897249; border-radius:4px; }
.bp button.bp-admin { cursor:pointer; }
.bp .bp-gl [data-open] { cursor: pointer; } .bp .bp-gl .bp-q { font-weight: 400; font-variant-numeric: tabular-nums; }
.bp .bp-gl .n { margin-left: auto; white-space: nowrap; font-variant-numeric: tabular-nums; } .bp .bp-gl:hover { border-color: var(--gold-lo); }
.bp .bp-pm { display: inline-flex; align-items: center; gap: 1px; padding: 0; border: 0; background: none; cursor: help; white-space: nowrap; color: #c3ccd4; }
.bp .bp-cs { display: inline-flex; flex-direction: column-reverse; justify-content: flex-start; width: 11px; height: 19px; gap: 1px; margin: 0 1px; }
.bp .bp-cs i { display: block; height: 2px; border-radius: 1px; background: #c6ccd2; box-shadow: 0 1px 0 #3a4048; }
.bp .bp-cs.cs-cheap i, .bp .bp-cs.cs-low i { background: #8fc6ec; } .bp .bp-cs.cs-high i { background: #e3c06a; } .bp .bp-cs.cs-dear i { background: #f2955a; }
.bp .bp-row { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 7px 10px; background: #00000040; border: 1px solid #ffffff14; border-radius: 3px; font: 15px var(--serif); color: #d6dbe0; cursor: help; }
.bp .bp-row b { font-weight: 400; color: #fff; font-variant-numeric: tabular-nums; }
.bp :is(.bp-balh, .bp-thr, .bp-pm) { text-decoration: none; }
.bp .bp-balh { margin-left: auto; font: 17px var(--serif); color: #c3ccd4; cursor: help; } .bp .bp-balh em { font-style: normal; color: var(--gold); } .bp .bp-balh b { font-weight: 400; }
.bp .bp-sk { display: grid; grid-template-columns: 26px minmax(0, 1fr) minmax(70px, 34%) auto; gap: 2px 8px; align-items: center; padding: 4px 6px; margin: 3px 0; background: linear-gradient(180deg, #2e3d4a, #1f2a33); border: 1px solid #ffffff1a; border-radius: 4px; cursor: pointer; }
.bp .bp-sk:hover { border-color: var(--gold); }
.bp .bp-skn { min-width: 0; white-space: normal; overflow-wrap: anywhere; } .bp .bp-skn small { color: var(--ink-dim, #b9c2c9); margin-left: 4px; }
.bp .bp-skbar { position: relative; height: 8px; background: #0e151b; border: 1px solid #ffffff22; border-radius: 4px; }
.bp .bp-skbar i { position: absolute; left: 0; top: 0; bottom: 0; border-radius: 3px; background: #6f9fc4; }
.bp .bp-skbar i.tn-warn { background: var(--warn, #d9a441); } .bp .bp-skbar i.tn-neg { background: var(--neg, #d9725f); }
.bp .bp-skbar em { position: absolute; left: 50%; top: -3px; bottom: -3px; width: 2px; background: var(--gold); }
.bp .bp-skw { white-space: nowrap; text-align: right; } .bp .bp-skw small { color: var(--ink-dim, #b9c2c9); }
.bp .bp-sks { grid-column: 2 / -1; font-size: 12px; }
.bp .bp-skh { margin: 0 0 4px; font-size: 12px; color: var(--ink-dim, #b9c2c9); }
.bp .bp-short { margin: 4px 0 0; padding: 2px 6px; font-size: 12px; }
.bp .bp-thr { margin: 6px 0 0; padding: 4px 10px; text-align: right; font: 19px var(--serif); color: #f0a35a; cursor: help; }
.bp .bp-thr b { font-weight: 400; color: var(--pos); }
.bp .bp-full { margin: 0; padding: 22px 0; text-align: center; font: 24px var(--serif); color: #8d969e; }
.bp .bp-vac { display: flex; width: 100%; gap: 8px; align-items: center; margin: 0 0 4px; padding: 5px 10px; background: #00000040; border: 1px solid #ffffff14; border-radius: 3px; font: 15px var(--serif); justify-content: flex-start; }
.bp .bp-vac span { flex: 1; text-align: left; } .bp .bp-vac b { color: var(--neg); font-weight: 400; } .bp .bp-vac small { color: var(--dim); min-width: 64px; text-align: right; }
.bp .bp-obar { display: flex; height: 52px; margin: 2px 0 8px; border: 1px solid #000; border-radius: 2px; overflow: hidden; box-shadow: inset 0 0 0 1px #ffffff26; }
.bp .bp-obar > span { display: flex; align-items: center; justify-content: center; background: linear-gradient(180deg, color-mix(in srgb, var(--oc) 80%, #fff), var(--oc) 45%, color-mix(in srgb, var(--oc) 70%, #000)); border-right: 1px solid #000; min-width: 0; }
.bp .bp-obar > span:last-child { border-right: 0; }
.bp .bp-flag { display: inline-grid; place-items: center; width: 30px; height: 22px; background: var(--oc, #3d6fb8); border: 1px solid #c9a24f; border-radius: 2px; box-shadow: 0 1px 3px #000; color: #fff; font-style: normal; }
.bp .bp-orow .bp-flag { width: 24px; height: 17px; }
.bp .bp-otab { display: grid; gap: 4px; }
.bp .bp-ohd, .bp .bp-orow { display: grid; grid-template-columns: minmax(0, 1fr) 88px 78px; gap: 3px; }
.bp .bp-ohd span { padding: 5px 4px; background: linear-gradient(180deg, #3a3326, #262118); border: 1px solid #5b4a2e; border-radius: 2px; font: 13px var(--serif); color: #c3ccd4; text-align: center; white-space: nowrap; } .bp .bp-ohd span:first-child { text-align: left; padding-left: 10px; }
.bp .bp-orow { align-items: center; padding: 6px 10px; background: linear-gradient(180deg, #2b4058, #1d2f42); border: 1px solid #000a; border-radius: 2px; font: 16px var(--serif); }
.bp .bp-on { display: flex; gap: 8px; align-items: center; min-width: 0; } .bp .bp-on b { font-weight: 400; color: var(--gold-hi); line-height: 1.15; } .bp .bp-onw { display: grid; min-width: 0; } .bp .bp-on small { color: var(--dim); font-size: 12px; }
.bp .bp-orow .num { text-align: center; font-variant-numeric: tabular-nums; }
.bp .bp-fin { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 12px; margin-top: 8px; } .bp .bp-owners .bp-acts { display: flex; gap: 6px; flex-wrap: wrap; margin: 6px 0; }
.bp .bd-hold-h { font: 16px var(--serif); }
@media (max-width: 520px) { .bp .bp-info { grid-template-columns: auto minmax(0, 1fr); } .bp .bp-prod { grid-column: 1 / -1; } .bp .bp-pmrow { flex-wrap: wrap; } .bp .bp-bars { flex-basis: 100%; } .bp .bp-io { grid-template-columns: minmax(0, 1fr); } .bp .bp-arrow { transform: rotate(90deg); justify-self: center; } }
`;
export function injectCss() {
  if (typeof document === 'undefined' || document.getElementById('css-bpage')) return;
  const st = document.createElement('style'); st.id = 'css-bpage'; st.textContent = CSS; document.head.append(st);
}

export function createPage() {
  let subWant = null;   // { id, on }: the subsidy just ordered here, shown until the weekly tick applies it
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
    const [r, bprofit, buse, bstaff, sp, sm, se] = await Promise.all([get('building', String(bi)), get('explain', `bprofit:${bid}`), get('explain', `buse:${bid}`), get('explain', `bstaff:${bid}`),
      seriesOf(ctx, 'bProfit', bi).catch(() => null), seriesOf(ctx, 'bMade', bi).catch(() => null), seriesOf(ctx, 'bEmp', bi).catch(() => null)]);
    if (token !== t) return;
    rec = r?.error ? null : r; d = { rec, bprofit, buse, bstaff };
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
    el.innerHTML = `<section class="bp kr" data-screen="building">${pageHtml({ store: ctx.store, tables: ctx.tables, me: ctx.me, site, sites, rec, d, series, ui: UI, proc: processOf(ctx.store, ctx.tables, bi), subWant })}</section>`;
    el.scrollTop = scroll;
  }

  function hideCard() { document.querySelector('.bp-pred')?.remove(); }
  function showCard(row, pin) {
    const { site } = find(); const mc = rec?.methods;
    if (!site || !mc) return;
    const groups = mc.groups?.length ? mc.groups : [{ group: 'technique', label: '', cards: mc.cards }];
    // a slot names its group (its active method); a dropdown or comparison row names its card. Compare within the card's own group.
    const g = row.dataset.pmg ? groups.find((x) => x.group === row.dataset.pmg) : groups.find((x) => x.cards.some((k) => k.id === row.dataset.card));
    if (!g) return hideCard();
    const cur = g.cards.find((x) => x.current) ?? g.cards[0], c = row.dataset.pmg ? cur : g.cards.find((x) => x.id === row.dataset.card);
    if (!c) return hideCard();
    hideCard();
    const box = document.createElement('div'); box.className = `bp-pred${pin ? ' pinned' : ''}`;
    const lvl = rec.capacity > 0 ? rec.capacity : Math.max(1, site.levels), label = groups.length > 1 ? g.label : '';
    const base = g.group !== 'technique' && row.dataset.pmg ? g.cards[0] : null;
    box.innerHTML = predictHtml(base ? ownPart(cur, base, ctx.store, ctx.tables, site, lvl, label) : predictCard(c, cur, ctx.store, ctx.tables, site, lvl, label), ctx.tables);
    document.body.append(box);
    const r = row.getBoundingClientRect(), w = box.offsetWidth, h = box.offsetHeight;
    box.style.left = `${Math.min(window.innerWidth - w - 8, r.right + 8)}px`; box.style.top = `${Math.max(8, Math.min(window.innerHeight - h - 8, r.top))}px`;
  }

  const nudge = (btn) => {
    const rb = ctx.store.lists.buildings[bi]; if (!rb) return;
    const bname = typeName(ctx.tables, rb.type);
    let args;
    if (btn.dataset.nudge === 'unsubsidy') args = { kind: 'subsidy', building: rb.id, on: false };
    else if (btn.dataset.nudgeCancel != null) args = { cancel: Number(btn.dataset.nudgeCancel) };
    else if (btn.dataset.nudge === 'subsidy') args = { kind: 'subsidy', building: rb.id, on: true };
    else args = { kind: 'guarantee', building: rb.id };
    ctx.send({ kind: 'nudge', args: { ...args, buildingName: bname } });
    if (args.kind === 'subsidy') { subWant = { id: rb.id, on: args.on }; draw(); }
  };
  const buyHeld = () => {
    const rb = ctx.store.lists.buildings[bi]; if (!rb) return;
    const bname = typeName(ctx.tables, rb.type);
    ctx.send({ kind: 'buy_held', args: { building: rb.id, buildingName: bname } });
  };
  const setIdle = (op) => {
    const rb = ctx.store.lists.buildings[bi]; if (!rb) return;
    const bname = typeName(ctx.tables, rb.type);
    ctx.send({ kind: 'set_idle', args: { building: rb.id, op, buildingName: bname } });
  };
  const downsize = () => {
    const rb = ctx.store.lists.buildings[bi]; if (!rb) return;
    ctx.send({ kind: 'downsize', args: { building: rb.id, buildingName: typeName(ctx.tables, rb.type) } });
  };
  const switchMethod = (btn) => {
    const rb = ctx.store.lists.buildings[bi]; if (!rb) return;
    const method = btn.dataset.setMethod, name = btn.dataset.methodName, c = (rec?.methods?.groups?.flatMap((g) => g.cards) ?? rec?.methods?.cards)?.find((x) => x.id === method || x.send === method), bname = typeName(ctx.tables, rb.type);
    const go = () => { pending = c?.mix ?? method; ctx.send({ kind: 'set_method', args: { building: rb.id, method, methodName: name, buildingName: bname } }); hideCard(); draw(); };
    go();
  };

  const click = (e) => {
    const t = e.target;
    const tab = t.closest('[data-tab]'); if (tab) { UI.tab = tab.dataset.tab; draw(); return; }
    const pg = t.closest('[data-pmg]'); if (pg) { const g = pg.dataset.pmg || null; UI.pm = UI.pm === g ? null : g; pinned = null; hideCard(); draw(); return; }
    const cmp = t.closest('[data-compare]'); if (cmp) { UI.compare = cmp.dataset.compare === '1'; UI.pm = null; hideCard(); draw(); return; }
    if (t.closest('[data-sale]')) {
      const { site } = find();
      if (site?.sale) { orderSale(ctx, site, !site.sale.on); draw(); }
      return;
    }
    const ng = t.closest('[data-nudge],[data-nudge-cancel]'); if (ng) { nudge(ng); return; }
    const bh = t.closest('[data-buy-held]'); if (bh) { buyHeld(); return; }
    const nz = t.closest('[data-nationalize]');
    if (nz) {
      const rb = ctx.store.lists.buildings[bi]; if (!rb) return;
      const levels = Number(nz.closest('.bp-nat')?.querySelector('[data-nat-levels]')?.value) || 1;
      ctx.send({ kind: 'nationalize', args: { building: rb.id, levels, paid: nz.dataset.nationalize !== 'unpaid', buildingName: typeName(ctx.tables, rb.type) } });
      return;
    }
    const sm = t.closest('[data-set-method]'); if (sm) { switchMethod(sm); return; }
    const dz = t.closest('[data-downsize]'); if (dz && !dz.disabled) { downsize(); return; }
    const si = t.closest('[data-set-idle]'); if (si && !si.disabled) { setIdle(si.dataset.setIdle); return; }
    const js = t.closest('[data-jump-sect]'); if (js) { UI.compare = true; draw(); return; }
    const row = t.closest('.cp[data-card]');
    if (row && !t.closest('a, button')) { pinned = pinned === row.dataset.card ? null : row.dataset.card; if (pinned) showCard(row, true); else hideCard(); }
  };
  const HOV = '.cp[data-card], .bp-slot[data-pmg]';
  const over = (e) => { const row = e.target.closest?.(HOV); if (row && row !== card && !pinned) { card = row; showCard(row, false); } };
  const out = (e) => { const row = e.target.closest?.(HOV); if (row && !row.contains(e.relatedTarget) && !pinned) { card = null; hideCard(); } };
  const key = (e) => { if (e.key === 'Escape') { pinned = null; hideCard(); if (UI.pm) { UI.pm = null; draw(); } } };

  let unbindHc = null;
  return {
    mount(target, context) {
      injectCss();
      el = target; ctx = context; d = {}; rec = null; subWant = null; series = null; dWeek = -1; pending = null; pinned = null; card = null;
      const store = ctx.store, a = ctx.args?.building;
      bi = typeof a === 'number' ? a : /^\d+$/.test(String(a)) ? Number(a) : (store.lists?.buildings ?? []).findIndex((b) => b.id === a);
      if (ctx.args?.compare != null) UI.compare = !!ctx.args.compare;
      UI.pm = ctx.args?.pm ?? null; if (UI.pm) UI.compare = false;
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
