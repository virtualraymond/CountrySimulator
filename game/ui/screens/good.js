// Good panel in Victoria 3's layout (design ai-and-ui.md; pictures: Raymond's V3 Fine Art screenshots, 18 Dec 2026).
// A side panel for one good (screen 'good': the map in price mode). Head plate "<Good> in the <Nation> Market ➔" with the pin star, then
// V3's four tabs in its order:
//   World Market: the world box (continent median, every state's sell and buy orders), your producer rank, dearest and cheapest states, overseas.
//   <Nation> Market: medallion and market box, rank, Consumption Taxes | Tariffs (the tariff steps act), Market Price chart, levers,
//     a foldable "Best partners for this good", then "Sold by" (sell orders, each building type with + to build) and "Bought by"
//     (buy orders, Pop Needs, each building type that uses it).
//   Local Prices: "Market Price: £X", a sortable row per state of yours: made, imports, used, exports, balance after trade, local price against base, levels with + to build where the state holds the deposit, land or climate.
//   Applications: "Can be produced by" building tiles, a foldable "Production Methods producing <good>" (active with counts, then not
//     currently active), "Can be used by" building tiles and the pop needs that consume it.
// Pure parts (Node-testable): goodHtml(model, ui, data) and the tab functions; the data come from gmodel.js, goodcard.js goodFacts and the
// worker's detail replies (series, prices overlay, hhbuy, overseas prices).

import { esc } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { ok, num, pct, DASH } from '../kit/fmt.js';
import { priceChip, priceText } from '../kit/pricechip.js';
import { balanceBar } from '../kit/bar.js';
import { table } from '../kit/table.js';
import { shortcuts } from './planner.js';
import { directArgs } from '../kit/directbuild.js';
import { needOf } from './planner.js';
import { goodName, stateName, KIT_CSS, typeName } from '../kit/pricetip.js';
import { vpState, vpSec, vpBind, vpCss } from '../kit/vpanel.js';
import { goodCardAction, topStates, abroadHtml, goodFacts, buildingIcon, orderAttrs, mktBoxHtml, rankHtml, producingHtml, consumedHtml, taxTariffHtml, priceBoxHtml, GX_CSS } from './goodcard.js';
import { worldShare, goodMarketRow, localRows, usesRows, makerType, worldOrders, needsOf, typeRows, methodRows, dutyOf } from './gmodel.js';
import { ownStates, capitalOf } from './market.js';
import { tariffModel, levelControlHtml, levelFlow } from './trade.js';
import { priceWatches } from './watch.js';

export const GOOD_TABS = Object.freeze([['world', 'World Market', 'scales'], ['mine', 'Market', 'market'], ['local', 'Local Prices', 'state'], ['apps', 'Applications', 'gear-run']]);
export const UI = { tab: 'mine' };
const VP = vpState();

const args = (a) => esc(JSON.stringify(a));
const marketName = (m) => `${m.nationName} Market`;

/** headerHtml(m) -> V3 head plate: the good's name, "in the <Nation> Market" with the open arrow, and the pin star. */
export function headerHtml(m) {
  const pinned = !!m.pinned;
  const star = m.capId ? `<button type="button" class="gd-star${pinned ? ' on' : ''}" ${pinned ? `data-unwatch='${esc(JSON.stringify({ kind: 'price', good: m.gid }))}'` : `data-watch='${esc(JSON.stringify({ kind: 'price', good: m.gid, state: m.capId }))}'`} title="${pinned ? 'Unpin from the Outliner' : 'Pin to the Outliner (Goods)'}" aria-pressed="${pinned}">${pinned ? '★' : '☆'}</button>` : '';
  const at = m.here?.row && ok(m.here.row.price) ? `<small class="gd-at">price in ${esc(m.here.name)}</small>` : '';
  return `<header class="gd-head" title="Right-click anywhere on this page: the buildings that make ${esc(m.name)}">${icon(`g-${m.gid}`, { size: 34, label: m.name })}`
    + `<div class="gd-id"><h2>${esc(m.name)}</h2><span class="gd-sub">in the <b>${esc(marketName(m))}</b><button type="button" class="gx-go" data-open="market" data-args="${args({ good: m.gid })}" title="Open the ${esc(marketName(m))}">➔</button></span>${at}</div>${star}</header>`;
}

export function tabsHtml(tab, nation = 'Your') {
  return `<div class="bp-tabbar gd-tabs" role="tablist">${GOOD_TABS.map(([k, label]) => `<button type="button" role="tab" aria-selected="${tab === k}" class="${tab === k ? 'on' : ''}" data-gtab="${k}">${esc(k === 'mine' ? `${nation} ${label}` : label)}</button>`).join('')}</div>`;
}

/** tariffCtl(m) -> { imp, exp, net } for taxTariffHtml, or null when the snapshot has no tariff levels (or it is a service). */
function tariffCtl(m) {
  const t = m.tariff; if (!t) return null;
  return { imp: levelControlHtml(t.m, t.row, 'import'), exp: levelControlHtml(t.m, t.row, 'export'), net: (t.row.impNet ?? 0) + (t.row.expNet ?? 0) };
}

/** soldBoughtHtml(m, hh) -> V3's two columns: Sold by (sell orders, each maker type with + to build) and Bought by (buy orders, Pop Needs, users). */
export function soldBoughtHtml(m, hh = null) {
  const r = m.row, f = m.facts, est = (v) => (ok(v) ? `≈${esc(num(v))}` : DASH);
  const amt = (list, type) => list?.find((x) => x.type === type)?.amount;
  const typeRow = (t, amount, build) => `<li><span class="gd-bt">${icon(buildingIcon(t.type), { size: 30, label: t.name })}</span>`
    + `<a class="lk" role="link" tabindex="0" data-open="planner" data-args="${args({ type: t.type })}">${esc(t.name)}</a>`
    + (build && !t.locked ? `<button type="button" class="gd-plus" data-build-direct="${directArgs(t.type)}" title="Build one level of ${esc(t.name)} in the best state">+<sup>${esc(num(t.levels))}</sup></button>` : '<span></span>')
    + `<b>${est(amount)}</b></li>`;
  const sellers = m.makers.filter((t) => t.levels > 0 || amt(f?.sold, t.type) > 0);
  const buyers = m.users.filter((t) => t.levels > 0 || amt(f?.bought, t.type) > 0);
  // the rows share the order totals above them: what the listed buildings and pops do not account for is one "other" row
  const sum = (ts, list) => ts.reduce((t, x) => t + (amt(list, x.type) || 0), 0);
  const bit = (v, tot) => ok(v) && ok(tot) && v > 0.005 * Math.max(1, tot);
  const sOther = ok(r.supply) ? r.supply - sum(sellers, f?.sold) : null;
  const other = bit(sOther, r.supply) ? `<li><span class="gd-bt">${icon('plot', { size: 26 })}</span><span title="Sell orders not from the buildings above: subsistence farms selling their surplus, stocks">Other sellers</span><span></span><b>${est(sOther)}</b></li>` : '';
  const popQ = hh && ok(hh.qty) ? hh.qty : null;
  const pops = popQ != null ? `<li><span class="gd-bt">${icon('people', { size: 22 })}</span><a class="lk" role="link" tabindex="0" data-open="population" data-args="{}">Pop Needs</a><span></span><b>${est(popQ)}</b></li>` : '';
  const bOther = ok(r.demand) ? r.demand - (popQ ?? 0) - sum(buyers, f?.bought) : null;
  const rest = bit(bOther, r.demand) ? `<li><span class="gd-bt">${icon('crate', { size: 26 })}</span><span title="Buy orders not from the pops and buildings above: traders buying to export, the state and its stores">${popQ != null ? 'Other buyers' : 'Pops and other buyers'}</span><span></span><b>${est(bOther)}</b></li>` : '';
  const col = (h, ord, total, rows, none) => `<div class="gd-col"><h4>${h}</h4><div class="gd-ord"><span>${ord}</span><b>${ok(total) ? esc(num(total)) : DASH}</b></div>`
    + (rows ? `<ul class="gd-who">${rows}</ul>` : `<p class="gd-dim">${none}</p>`) + `</div>`;
  return `<div class="gd-sb">${col('Sold by', 'Sell Orders', r.supply, sellers.map((t) => typeRow(t, amt(f?.sold, t.type), true)).join('') + other, `Nothing of yours makes ${esc(m.name)}.`)}`
    + `${col('Bought by', 'Buy Orders', r.demand, pops + buyers.map((t) => typeRow(t, amt(f?.bought, t.type), false)).join('') + rest, `No one of yours buys ${esc(m.name)}.`)}</div>`;
}

const HOLDER_NAME = { 3: 'Owners', 4: 'State stores', 6: 'Construction sites', 7: 'Overseas buyers' };

/** ordersHtml(m, o) -> V3's Sold by / Bought by from the worker's 'orders' detail: every placer of an order in your states, one row
 *  each, adding up to the column totals. Sold by: each building type (+ builds one), each source of imports. Bought by: Pop Needs
 *  (each profession under it), each building type, each construction site's building, the state stores, each export destination. */
export function ordersHtml(m, o) {
  const T = m.tables, est = (v) => `≈${esc(num(v))}`;
  const types = new Map([...(m.makers ?? []), ...(m.users ?? [])].map((t) => [t.type, t]));
  const bName = (id) => typeName(T, id);
  const nName = (id) => T?.nations?.rows?.find((r) => r.id === id)?.name ?? id;
  const where = (r, verb) => (r.region ? `${verb[1]} ${esc(T?.overseas_regions?.rows?.find((x) => x.id === r.region)?.name ?? r.region)}`
    : r.state ? `${r.own ? verb[0] : verb[1]} <a class="lk" role="link" tabindex="0" data-open="state" data-args="${args({ state: r.state })}">${esc(stateName(T, r.state))}</a>${r.own ? '' : ` <small>(${esc(nName(r.nation))})</small>`}` : verb[2]);
  const sub = (parts, label) => parts.map((p) => `<li class="gd-sub"><span>${label(p)}</span><b>${est(p.amount)}</b></li>`).join('');
  const li = (ic, label, amount, btn = '<span></span>', cls = '') => `<li${cls}><span class="gd-bt">${ic}</span><span>${label}</span>${btn}<b>${est(amount)}</b></li>`;
  const bRow = (id, amount, build) => {
    const t = types.get(id), name = bName(id);
    const plus = build && t && !t.locked ? `<button type="button" class="gd-plus" data-build-direct="${directArgs(id)}" title="Build one level of ${esc(name)} in the best state">+<sup>${esc(num(t.levels))}</sup></button>` : '<span></span>';
    return li(icon(buildingIcon(id), { size: 24, label: name }), `<a class="lk" role="link" tabindex="0" data-open="planner" data-args="${args({ type: id })}">${esc(name)}</a>`, amount, plus);
  };
  const row = (r, side) => {
    switch (r.kind) {
      case 'building': return bRow(r.type, r.amount, side === 'sell');
      case 'pops': return li(icon('people', { size: 22 }), `<a class="lk" role="link" tabindex="0" data-open="population" data-args="{}">Pop Needs</a>`, r.amount)
        + sub(r.parts, (p) => esc(T?.professions?.rows?.find((x) => x.id === p.prof)?.name ?? p.prof));
      case 'sites': return li(icon('crane', { size: 22 }), `<a class="lk" role="link" tabindex="0" data-open="works" data-args="{}" title="Materials ordered by building sites; opens the construction queue">Construction sites</a>`, r.amount)
        + sub(r.parts, (p) => esc(bName(p.type)));
      case 'freight': return li(icon('wagon', { size: 22 }), '<span>Trade routes</span>', r.amount);
      case 'store': return li(icon('basket', { size: 26 }), '<span title="Your state stores buying to fill their target">State stores</span>', r.amount);
      case 'exports': return li(icon('ship', { size: 22 }), `<a class="lk" role="link" tabindex="0" data-open="trade" data-args="${args({ tab: 'trade', sect: 'routes' })}" title="Traders buying here to ship it by trade route; opens Trade">Trade routes out</a>`, r.amount)
        + sub(r.parts, (p) => where(p, ['to', 'to', 'route stopped']));
      case 'imports': return li(icon('ship', { size: 22 }), `<a class="lk" role="link" tabindex="0" data-open="trade" data-args="${args({ tab: 'trade', sect: 'routes' })}" title="Goods landed by trade routes, offered from the traders' shelf; opens Trade">Trade routes in</a>`, r.amount)
        + sub(r.parts, (p) => where(p, ['from', 'from', 'landed earlier (no route now)']));
      default: return li(icon('crate', { size: 26 }), esc(HOLDER_NAME[r.holder] ?? 'Other'), r.amount);
    }
  };
  const col = (side, h, ord, total, rows, none) => `<div class="gd-col"><h4>${h}</h4><div class="gd-ord"><span>${ord}</span><b ${orderAttrs(m.gid, side)}>${esc(num(total))}</b></div>`
    + (rows.length ? `<ul class="gd-who">${rows.join('')}</ul>` : `<p class="gd-dim">${none}</p>`) + `</div>`;
  return `<div class="gd-sb">${col('sell', 'Sold by', 'Sell Orders', o.sellTotal, o.sell.map((r) => row(r, 'sell')), `Nothing of yours sells ${esc(m.name)}.`)}`
    + `${col('buy', 'Bought by', 'Buy Orders', o.buyTotal, o.buy.map((r) => row(r, 'buy')), `No one of yours buys ${esc(m.name)}.`)}</div>`;
}

/** partnersHtml(m, ov) -> Best partners for this good: the dearest states abroad to sell to and the cheapest to buy from (prices overlay). */
export function partnersHtml(m, ov) {
  if (!ov) return `<p class="gd-dim">${icon('timer', { size: 13 })}Loading…</p>`;
  const mine = new Set(m.ownIds ?? []), ref = m.row?.price;
  const top = topStates(ov, m.stateIds ?? [], 40);
  const abroad = (l) => l.filter((x) => !mine.has(x.sid)).slice(0, 3);
  const sell = ok(ref) ? abroad(top.dear).filter((x) => x.v > ref) : [], buy = ok(ref) ? abroad(top.cheap).filter((x) => x.v < ref) : [];
  const li = (x, verb) => `<li><span>${verb}</span><a class="lk" role="link" tabindex="0" data-open="state" data-args="${args({ state: x.sid, tab: 'prices', good: m.gid })}">${esc(stateName(m.tables, x.sid))}</a><b>${esc(priceText(x.v))}</b><small>${x.v > ref ? '+' : '−'}${esc(pct(Math.abs(x.v / ref - 1)))}</small></li>`;
  if (!sell.length && !buy.length) return `<p class="gd-dim">No partner pays more or sells for less than your market right now.</p>`;
  return `<ul class="gd-li gd-part">${sell.map((x) => li(x, 'Sell to')).join('')}${buy.map((x) => li(x, 'Buy from')).join('')}</ul>`;
}

/** mineHtml(m, d) -> the <Nation> Market tab. d = { series: { price }, world: { ov }, hh }. */
export function mineHtml(m, d = {}) {
  const r = m.row;
  if (!r) return `<p class="gd-dim">${icon('info', { size: 13 })}Not in your market yet.</p>`;
  const box = mktBoxHtml({ gid: m.gid, title: marketName(m), price: r.price, base: r.base, supply: r.supply, demand: r.demand, explain: r.explain, open: ['market', { good: m.gid }] });
  const levers = `<div class="gd-acts">` + (r.service ? '' : `<button type="button" data-act="trade" data-gid="${esc(m.gid)}" title="Embargo or tariff steps for ${esc(m.name)}: opens Trade">${icon('tax', { size: 14 })}Embargo</button>`
    + `<button type="button" data-act="ban" data-gid="${esc(m.gid)}" title="Ban exports for 26 weeks">${icon('shield', { size: 14 })}Ban exports</button>`)
    + (m.capId && !r.service ? `<button type="button" data-act="guarantee" data-gid="${esc(m.gid)}" data-cap="${esc(m.capId)}" title="Guarantee supply at the capital for 26 weeks">${icon('basket', { size: 14 })}Guarantee supply</button>` : '')
    + (m.buildType && m.local.some((x) => x.host) ? `<button type="button" class="gd-build" data-build-direct="${directArgs(m.buildType.type)}" title="Build one level of ${esc(m.buildType.name)} in the best state">${icon('crane', { size: 14 })}Build ${esc(m.buildType.name)}</button>` : '') + `</div>`;
  return hereHtml(m) + `<div class="gd-mt"><span class="gd-med">${icon(`g-${m.gid}`, { size: 56, label: m.name })}</span><div class="gd-mb">${box}${rankHtml(m.share, m.nid)}</div></div>`
    + taxTariffHtml(m.duty, tariffCtl(m)) + priceBoxHtml(d.series?.price, r.base, { loading: !d.series, label: `${m.name} price at the capital` }) + levers
    + vpSec(VP, 'partners', 'Best partners for this good', 'trade', '', partnersHtml(m, d.world?.ov))
    + (d.ord ? ordersHtml(m, d.ord) : soldBoughtHtml(m, d.hh));
}

/** hereHtml(m) -> "In <state>": the market the page was opened for (from a building's input or output row): its price and why,
 *  what is made and used there, where your states sell it cheapest and dearest, and the action that changes it: build a maker there. */
export function hereHtml(m) {
  const h = m.here; if (!h) return '';
  const x = h.row, r = m.row, n = (v) => (ok(v) ? num(v) : DASH);
  const hb = x?.base ?? r?.base;   // this state's own base, as the Local Prices tab uses
  const vs = x && ok(x.price) && ok(hb) && hb > 0 ? x.price / hb - 1 : null;
  const pr = vs == null ? 'No price here yet.' : Math.abs(vs) < 0.005 ? 'The price is at its base.' : `The price is ${Math.round(Math.abs(vs) * 100)}% ${vs > 0 ? 'over' : 'under'} base.`;
  const say = `Buildings in ${h.name} make ${n(x?.made)} a week and use ${n(x?.used)}. ${pr}${x && ok(x.price) ? ' Hover the price for what sets it.' : ''}`;
  const chip = x && ok(x.price) ? priceChip(x.price, hb, { good: m.gid, name: m.name, explain: x.explain, open: false }) : DASH;
  const st = (y, what) => (y ? `<li><span>${what}</span><b>${esc(y.name)}</b>${y.sid === h.sid ? '<small>(here)</small>' : ''}<em>${esc(priceText(y.price))}</em></li>` : '');
  const b = m.buildType;
  const build = b && x?.host ? `<button type="button" class="gd-build" data-build-direct="${directArgs(b.type, h.sid)}" title="Build one level of ${esc(b.name)} in ${esc(h.name)}: more ${esc(m.name)} made where it is bought">${icon('crane', { size: 14 })}Build ${esc(b.name)} in ${esc(h.name)}</button>` : '';
  return `<section class="gd-sec gd-here-sec"><h3>${icon('flag', { size: 16 })}In ${esc(h.name)}<small>${n(x?.levels)} maker levels here</small></h3>`
    + `<div class="gd-here-row">${chip}<span class="gd-dim">made ${n(x?.made)} · used ${n(x?.used)} a week</span></div>`
    + `<p class="gd-say">${esc(say)}</p>`
    + (m.cheap ? `<ul class="gd-li gd-ends">${st(m.cheap, 'Cheapest of your states')}${m.dear && m.dear.sid !== m.cheap.sid ? st(m.dear, 'Most expensive of your states') : ''}</ul>` : '')
    + `<div class="gd-acts">${build}<button type="button" data-gtab="local">${icon('state', { size: 14 })}Compare your states</button></div></section>`;
}

const pctBar = (d) => (d == null ? '' : `<span class="gd-pb"><i class="${d > 0 ? 'up' : 'dn'}" style="width:${Math.min(100, Math.abs(d) * 100).toFixed(0)}%"></i></span>`);

/** tradeCell(q, dir) -> a weekly import or export figure with its arrow; a dash when nothing moves. */
const tradeCell = (q, dir) => (ok(q) && q > 0.05 ? `<span class="gd-tr ${dir}">${dir === 'in' ? '↓' : '↑'}${esc(num(q))}</span>` : DASH);

/** localHtml(m) -> the Local Prices tab: "Market Price: £X" and a sortable row per state of yours. */
export function localHtml(m) {
  const rows = m.local, r = m.row, b = m.buildType;
  const head = `<div class="gd-mp">Market Price: <b>${r ? esc(priceText(r.price)) : DASH}</b>${icon('coin', { size: 20 })}</div>`;
  const cols = [{ key: 'state', label: 'State', sort: true }, { key: 'made', label: 'Made', num: true, sort: true, title: 'Made here a week' },
    { key: 'imp', label: 'Imports', num: true, sort: true, title: 'Shipped here by trade routes a week, from your other states and abroad (it lands after its transit)' },
    { key: 'used', label: 'Used', num: true, sort: true, title: 'Used here a week' },
    { key: 'exp', label: 'Exports', num: true, sort: true, title: 'Shipped out of here by trade routes a week' },
    { key: 'bal', label: 'Balance', num: true, sort: true, title: 'Sell orders minus buy orders here a week, as on the Market screen: plus is surplus, minus is shortage. Traders count: imports landed here are on sale, exports are bought' }, { key: 'price', label: 'Local Price', num: true, sort: true, title: 'Local price and how far it is from base' },
    { key: 'lv', label: 'Levels', num: true, sort: true, title: 'Levels of buildings here that make it, then (+N) levels being built or queued; the + button builds one more here' }];
  const tr = rows.map((x) => {
    const d = ok(x.price) && ok(x.base) && x.base > 0 ? x.price / x.base - 1 : null;
    return {
      key: x.sid, cls: x.sid === m.here?.sid ? 'gd-lrow gd-here' : 'gd-lrow', sv: { state: x.name.toLowerCase(), made: x.made ?? null, imp: x.imp ?? null, used: x.used ?? null, exp: x.exp ?? null, bal: x.balance ?? null, price: x.price ?? null, lv: x.levels },
      cells: {
        state: `<b class="gd-sn">${esc(x.name)}</b>`, made: ok(x.made) ? esc(num(x.made)) : DASH, used: ok(x.used) ? esc(num(x.used)) : DASH,
        imp: tradeCell(x.imp, 'in'), exp: tradeCell(x.exp, 'out'),
        bal: ok(x.offered) && ok(x.wanted) ? balanceBar(x.offered, x.wanted, { width: 54 }) : DASH,
        price: ok(x.price) ? `<span class="gd-lp"><span data-explain="${esc(x.explain)}" tabindex="0">${esc(priceText(x.price))}</span>${d == null ? '' : `<small class="${d > 0.005 ? 'up' : d < -0.005 ? 'dn' : ''}">${d > 0 ? '+' : d < 0 ? '−' : '±'}${esc(pct(Math.abs(d)))}</small>`}${pctBar(d)}</span>` : DASH,
        lv: `<span class="gd-lv"><b>${esc(num(x.levels))}</b><small${x.queued > 0 ? ` title="${esc(num(x.queued))} more being built or queued here"` : ''}>${x.queued > 0 ? `+${esc(num(x.queued))}` : ''}</small>${b && x.host ? `<button type="button" class="gd-plus" data-build-direct="${directArgs(b.type, x.sid)}" title="Build one level of ${esc(b.name)} in ${esc(x.name)}">+</button>` : '<span></span>'}</span>`,
      } };
  });
  const keys = b && rows.some(x => x.host) ? `<div class="gd-keys">${esc(shortcuts)}</div>` : '';
  return `${head}${keys}<div class="gd-tbl">${table({ cols, rows: tr, sortId: 'good-local', cls: 'gd-lt', empty: 'No states of yours.' })}</div>`;
}

/** appsHtml(m) -> the Applications tab: Can be produced by, Production Methods producing <good>, Can be used by. */
export function appsHtml(m) {
  const pm = (u) => `<li class="${u.locked ? 'lk-off' : ''}"${u.locked ? ` title="needs ${esc(u.needs.join(', '))}"` : ''}>${icon(buildingIcon(u.building), { size: 22, label: u.buildingName })}`
    + `${u.sites > 0 ? `<b>${esc(num(u.sites))}</b>` : ''}<span>${esc(u.methodName)}</span><small>${esc(u.buildingName)} · ${esc(num(u.qty))}/lvl</small>`
    + (u.locked ? `<span class="gd-lock">${icon('lock', { size: 12 })}${u.needs.map((t) => `<a class="lk" role="link" tabindex="0" data-open="techtree" data-args="${args({ tech: t })}">${esc(m.tables?.techs?.rows?.find((r) => r.id === t)?.name ?? t)}</a>`).join(', ')}</span>` : '') + `</li>`;
  const { active, idle } = m.methods;
  const pms = (active.length ? `<ul class="gd-pm">${active.map(pm).join('')}</ul>` : '')
    + (idle.length ? `<div class="gd-sub2">Not currently active</div><ul class="gd-pm">${idle.map(pm).join('')}</ul>` : '');
  return `<div class="gd-band">Can be produced by</div>${producingHtml(m.name, m.makers, { build: true, label: '' })}`
    + vpSec(VP, 'pms', `Production Methods producing ${esc(m.name)}`, 'gear-run', '', pms || `<p class="gd-dim">No production method makes it.</p>`)
    + `<div class="gd-band">Can be used by</div>${m.users.length ? producingHtml(m.name, m.users, { build: true, label: '' }) : ''}${consumedHtml(m.needs)}`;
}

/** worldHtml(m, w) -> the World Market tab. w = { ov (overlay prices reply), abroad (overseas rows) }. */
export function worldHtml(m, w = {}) {
  const ov = w.ov, h = ov?.header ?? {}, med = h.median ?? ov?.median, wo = m.world ?? {};
  const top = ov ? topStates(ov, m.stateIds ?? []) : null;
  const li = (x) => `<li><span>${esc(stateName(m.tables, m.stateIds?.[x.s]) || m.stateIds?.[x.s])}</span><b>${esc(priceText(x.v))}</b></li>`;
  return `<div class="gd-mt"><span class="gd-med">${icon(`g-${m.gid}`, { size: 56, label: m.name })}</span><div class="gd-mb">`
    + mktBoxHtml({ title: 'World Market', price: ok(med) ? med : null, base: m.row?.base, supply: wo.supply, demand: wo.demand })
    + rankHtml(m.share, m.nid) + (ok(h.spread) ? `<div class="gd-dim">Most expensive state ÷ cheapest: ${esc(num(h.spread, 1))}×</div>` : '') + `</div></div>`
    + (top ? `<div class="gd-two"><section class="gd-sec"><h3>${icon('trend', { size: 16 })}Most expensive states</h3><ul class="gd-li">${top.dear.map(li).join('') || `<li class="gd-dim">${DASH}</li>`}</ul></section>`
      + `<section class="gd-sec"><h3>${icon('trend', { size: 16 })}Cheapest states</h3><ul class="gd-li">${top.cheap.map(li).join('') || `<li class="gd-dim">${DASH}</li>`}</ul></section></div>` : `<p class="gd-dim">${icon('timer', { size: 13 })}Loading…</p>`)
    + (w.abroad ? abroadHtml(w.abroad, m.gid) : '');
}

/** hereOf(local, state) -> { here: { sid, name, row }, cheap, dear } for the state the page was opened at (one of yours), else {}. */
export function hereOf(local, state) {
  const row = state ? local.find((x) => x.sid === state) : null;
  if (!row) return {};
  const priced = local.filter((x) => ok(x.price)).sort((a, b) => a.price - b.price);
  return { here: { sid: row.sid, name: row.name, row }, cheap: priced[0] ?? null, dear: priced[priced.length - 1] ?? null };
}

/** goodModel(store, tables, me, gid, state?) -> everything the page draws that comes from the snapshot (pure). */
export function goodModel(store, tables, me, gid, state = null) {
  const ids = store.static?.ids ?? {}, cap = capitalOf(store, me), capId = ids.states?.[cap], nid = ids.nations?.[me];
  const row = goodMarketRow(store, tables, me, gid);
  const local = localRows(store, tables, me, gid);
  const uses = usesRows(store, tables, me, gid);
  const mk = uses.filter((u) => u.role === 'output' && !u.locked).sort((a, b) => b.sites - a.sites)[0];
  // host: the state can hold the maker at all (deposit, land or climate: core/map/land.js LIMIT); only those get a build button
  const need = mk ? needOf(tables, mk.building) : null;
  for (const x of local) x.host = !!mk && (!need || need.has(tables?.states?.rows?.find((r) => r.id === x.sid)));
  let tariff = null;
  if (row && !row.service) { const tm = tariffModel(store, tables, me), tr = tm?.goods.find((x) => x.gid === gid); if (tr) tariff = { m: tm, row: tr }; }
  return { gid, name: goodName(tables, gid), row, share: worldShare(store, me, gid), cap, capId, capName: stateName(tables, capId), stateIds: ids.states ?? [], tables, nid,
    nationName: tables?.nations?.rows?.find((n) => n.id === nid)?.name ?? 'Your', ownIds: ownStates(store, me).map((s) => ids.states?.[s]),
    local, uses, makers: typeRows(store, tables, me, gid, 'output'), users: typeRows(store, tables, me, gid, 'input'), methods: methodRows(store, tables, me, gid),
    needs: needsOf(tables, gid), duty: row?.service ? null : dutyOf(store, me, gid), tariff, world: worldOrders(store, gid),
    facts: row && !row.service ? goodFacts(store, tables, me, gid) : null,
    buildType: mk ? { type: mk.building, name: mk.buildingName } : null, ...hereOf(local, state) };
}

export function goodHtml(m, ui = UI, d = {}) {
  if (!m.row) return `<section class="gd kr"><p class="gd-dim">${icon('info', { size: 13 })}This good is not in the market yet.</p></section>`;
  const tab = ui.tab === 'uses' ? 'apps' : ui.tab;
  const body = tab === 'local' ? localHtml(m) : tab === 'apps' ? appsHtml(m) : tab === 'world' ? worldHtml(m, d.world) : mineHtml(m, d);
  return `<section class="gd gx kr" data-screen="good">${headerHtml(m)}${tabsHtml(tab, m.nationName)}<div class="gd-body">${body}</div></section>`;
}

export const GOOD_CSS = KIT_CSS + GX_CSS + `
.gd { display: grid; gap: 6px; container-type: inline-size; font-size: 13px; }
.gd-head { position: relative; display: flex; gap: 10px; align-items: center; justify-content: center; padding: 3px 36px; border-radius: 4px; text-align: center;
  background: linear-gradient(180deg, #3f5f7f, #24384c); border: 2px solid #b39a5c; box-shadow: inset 0 0 0 1px #000, 0 2px 6px #000a; }
.gd-id { display: grid; justify-items: center; gap: 2px; min-width: 0; max-width: 100%; } .gd-id h2 { margin: 0; font: 700 19px var(--title); font-variant: small-caps; letter-spacing: .05em; color: #f4ecd6; text-shadow: 0 2px 3px #000; }
.gd-sub { display: flex; align-items: center; justify-content: center; gap: 5px; max-width: 100%; min-width: 0; white-space: nowrap; font-size: 13px; line-height: 1.35; color: #e7dcc0; } .gd-sub .gx-go { flex: none; } .gd-sub b { min-width: 0; white-space: normal; overflow-wrap: anywhere; color: var(--gold-hi); font-weight: 600; }   /* one line: a long market name ends in … and the arrow stays beside it */ .gd-at { color: var(--dim); font-size: 12px; }
.gd-star, .gd-plus { justify-content: center; }
.gd-star { position: absolute; right: 8px; top: 50%; transform: translateY(-50%); width: 30px; height: 30px; padding: 0; border-radius: 50%; font-size: 17px; color: var(--dim); }
.gd-star.on { color: var(--gold-hi); }
.gd-tabs { margin: 0; display: grid !important; grid-template-columns: repeat(4, 1fr); } .gd-tabs button { justify-content: center; font-size: 12.5px; line-height: 1.2; }
.gd-body { display: grid; gap: 8px; align-content: start; }
.gd-mt { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 10px; align-items: center; }
.gd-med { width: 72px; height: 72px; border-radius: 50%; display: grid; place-items: center; background: radial-gradient(circle at 50% 40%, #4a2f55, #1c1222 75%); border: 3px solid #5c4a24; box-shadow: 0 0 0 2px #000, 0 0 0 4px var(--gold-lo), 0 6px 14px #000c; }
.gd-mb { display: grid; gap: 6px; }
.gd-say { margin: 0; padding: 6px 8px; border-left: 3px solid var(--gold-lo); background: #ffffff0a; border-radius: 0 3px 3px 0; }
.gd-sec { display: grid; gap: 5px; } .gd-sec h3 { display: flex; gap: 6px; align-items: center; margin: 0; padding: 4px 6px; font: 700 14px var(--title); font-variant: small-caps; color: var(--gold-hi); background: linear-gradient(90deg, #4a3a18, #2a2310); border: 1px solid var(--gold-lo); border-radius: 3px; }
.gd-sec h3 small { margin-left: auto; font: 11px var(--serif); color: var(--dim); }
.gd-dim { margin: 0; color: var(--dim); font-size: 12.5px; }
.gd-acts { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; } .gd-acts button { display: inline-flex; gap: 4px; align-items: center; min-height: 26px; padding: 0 8px; font-size: 12.5px; }
.gd-sb { display: grid; grid-template-columns: 1fr 1fr; gap: 2px; }
.gd-col { background: #0000002a; min-width: 0; } .gd-col h4 { margin: 0; padding: 3px; text-align: center; font: 14px var(--serif); color: #c9bfa5; background: linear-gradient(180deg, #3d4e5a, #2f3c45); border-bottom: 2px solid #6f6038; }
.gd-ord { display: flex; justify-content: space-between; padding: 4px 8px; font-size: 14px; color: #e7a85b; border-bottom: 1px solid #ffffff14; } .gd-ord b { color: #f4ecd6; }
.gd-who { list-style: none; margin: 0; padding: 0; } .gd-who li { display: grid; grid-template-columns: 30px minmax(0, 1fr) auto auto; gap: 6px; align-items: center; padding: 2px 8px; border-bottom: 1px solid #ffffff10; }
.gd-who li > b { font-weight: 600; } .gd-who li.gd-sub { grid-template-columns: minmax(0, 1fr) auto; padding: 1px 8px 1px 44px; font-size: 0.88em; opacity: 0.8; border-bottom: 0; } .gd-who li.gd-sub > span { white-space: normal; overflow-wrap: anywhere; } .gd-who .lk { white-space: normal; overflow-wrap: anywhere; }
.gd-bt { width: 28px; height: 28px; display: grid; place-items: center; border-radius: 3px; background: #00000045; box-shadow: inset 0 0 0 1px #6f603866; }
.gd-plus { position: relative; width: 22px; height: 22px; padding: 0; border-radius: 50%; font-weight: 700; font-size: 14px; line-height: 1; }
.gd-plus sup { position: absolute; top: -9px; right: -12px; font-size: 11px; color: var(--pos); font-weight: 600; }
.gd-part li { display: grid !important; grid-template-columns: 70px 1fr auto 52px; gap: 6px; } .gd-part small { color: var(--dim); text-align: right; }
.gd-mp { text-align: center; font: 16px var(--serif); color: #e7a85b; display: flex; gap: 8px; justify-content: center; align-items: center; } .gd-mp b { color: #f4ecd6; }
/* Local Prices carries eight columns: the good panel is wider than the 440px side default, so the whole table fits without a scrollbar */
#panel[data-kind="side"][data-screen="good"] { width: 640px }
#app:has(#panel[data-kind="side"][data-screen="good"]:not([hidden])) #world .mp-bar, #app:has(#panel[data-kind="side"][data-screen="good"]:not([hidden])) #world .mp-sub { left: calc(var(--nav-w) + 640px + 12px); max-width: calc(var(--uiw) - var(--nav-w) - 640px - 500px) }
#app:has(#panel[data-kind="side"][data-screen="good"]:not([hidden])) #outliner { max-width: calc(var(--uiw) - var(--nav-w) - 640px - 40px) }
.gd-keys { text-align: center; color: var(--dim); font-size: 12px; }
.gd-tbl { overflow: auto; } table.gd-lt { width: 100%; border-spacing: 0 3px; font-size: 13px; }
table.gd-lt th { padding: 4px 5px; font: 600 12px var(--serif); color: #e7dcc0; text-align: left; white-space: nowrap; background: linear-gradient(180deg, #3d4e5a, #2f3c45); cursor: pointer; }
table.gd-lt th.n, table.gd-lt td.n { text-align: right; } table.gd-lt td { padding: 3px 5px; height: 34px; background: linear-gradient(180deg, #3a4954, #2c363e); font-variant-numeric: tabular-nums; }
table.gd-lt td:first-child { background: linear-gradient(180deg, #3e5e8a, #2a4466); } .gd-sn { font-weight: 500; color: #e7e2d4; }
table.gd-lt tr.gd-lrow { cursor: pointer; } table.gd-lt tr.gd-lrow:hover td { filter: brightness(1.15); }
table.gd-lt tr.gd-here td { box-shadow: inset 0 2px 0 var(--gold), inset 0 -2px 0 var(--gold); }
.gd-lp { display: inline-grid; grid-template-columns: minmax(40px, auto) minmax(34px, auto); gap: 0 6px; justify-items: end; align-items: center; } .gd-lp small.up { color: var(--neg); } .gd-lp small.dn { color: var(--pos); }
.gd-pb { grid-column: 1 / -1; width: 100%; height: 5px; background: #00000080; border-radius: 3px; overflow: hidden; } .gd-pb i { display: block; height: 100%; } .gd-pb i.up { background: #e79a4b; } .gd-pb i.dn { background: #5fb0d8; }
.gd-tr { white-space: nowrap; font-variant-numeric: tabular-nums; }
/* Centre the composite columns. Levels: built, queued (+N), build button in fixed
   columns so every row's figures line up under the header */
table.gd-lt :is(th, td):nth-child(n+6) { text-align: center; }
.gd-lv { display: inline-grid; grid-template-columns: 2.2em 2.6em 22px; gap: 4px; align-items: center; justify-items: end; vertical-align: middle; }
.gd-lv small { justify-self: start; font-size: inherit; color: var(--pos); font-weight: 600; } .gd-lv .gd-plus { width: 22px; height: 22px; font-size: 14px; }
.gd-band { margin: 2px 0; padding: 4px; text-align: center; font: 17px var(--serif); color: #c9bfa5; background: linear-gradient(180deg, #3d4e5a, #2f3c45); border-bottom: 2px solid #6f6038; }
.gd-sub2 { padding: 3px 6px; color: var(--dim); font-size: 13px; border-top: 1px solid #ffffff14; }
.gd-pm { list-style: none; margin: 0; padding: 0; display: grid; gap: 3px; }
.gd-pm li { display: grid; grid-template-columns: 26px auto minmax(0, 1fr) auto; gap: 6px; align-items: center; padding: 4px 8px; border-radius: 3px; background: linear-gradient(180deg, #3a4954, #2c363e); }
.gd-pm li > b { color: #f4ecd6; } .gd-pm li > small { color: var(--dim); font-size: 11.5px; } .gd-pm li.lk-off { opacity: .6; }
.gd-pm li:not(:has(b)) { grid-template-columns: 26px minmax(0, 1fr) auto; } .gd-lock { grid-column: 1 / -1; display: inline-flex; gap: 3px; align-items: center; font-size: 11.5px; }
.gd-here-sec { padding: 6px; border: 1px solid var(--gold-lo); border-radius: 4px; background: #ffffff06; } .gd-here-row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; } .gd-here-row .pc { font-size: 15px; }
.gd-ends li { gap: 6px; } .gd-ends li span { color: var(--dim); flex: 1; } .gd-ends small { color: var(--dim); } .gd-ends em { font-style: normal; min-width: 48px; text-align: right; }
.gd-li { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; } .gd-li li { display: flex; justify-content: space-between; gap: 6px; padding: 3px 6px; background: var(--row, #2a343b); border-radius: 3px; } .gd-two { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.gd .gx-tiles .gx-tile { cursor: pointer; }
`;

function injectCss() {
  if (typeof document === 'undefined' || document.getElementById('css-good')) return;
  const st = document.createElement('style'); st.id = 'css-good'; st.textContent = GOOD_CSS; document.head.append(st);
}

/** createGoodPane() -> { mount(el, ctx), update(snap, ctx), unmount(), setGood(gid) }; one instance per mounted pane. */
export function createGoodPane() {
  let el = null, ctx = null, gid = null, at = null, data = null, busy = null, unVp = null;

  async function fetchData(force = false) {
    if (!el || !gid) return;
    const store = ctx.store, wk = store.week ?? 0;
    if (!force && data?.gid === gid && wk === data.week) return;
    if (!force && data?.gid === gid && wk > data.week && wk - data.historyWeek < 4) {
      const request = busy = {}, ord = await ctx.detail('orders', null, { good: gid }).catch(() => null);
      if (busy !== request) return;
      data = { ...data, week: wk, ord: ord?.week != null ? ord : null };
      busy = null; draw(); return;
    }
    const t = busy = {}, g = gid;
    const ids = store.static?.ids ?? {}, gi = ids.goods?.indexOf(g) ?? -1, nG = ids.goods?.length ?? 0, cap = capitalOf(store, ctx.me);
    const safe = (p) => p.catch(() => null);
    const [sp, ov, abroad, hh, ord] = await Promise.all([
      gi < 0 ? null : safe(ctx.detail('series', null, { field: 'price', indices: [cap * nG + gi], weeks: 52 })),
      safe(ctx.detail('overlay', 'prices', { good: g, ref: 'median' })),
      safe(ctx.detail('overseasPrices', null, { good: g })),
      safe(ctx.detail('hhbuy', null, { good: g })),
      safe(ctx.detail('orders', null, { good: g })),
    ]);
    if (busy !== t || g !== gid) return;
    data = { gid: g, week: wk, historyWeek: wk, series: sp ? { fromWeek: sp.fromWeek, price: sp.values?.[0] ?? [] } : null,
      hh: hh?.rows ? hh : null, ord: ord?.week != null ? ord : null, world: { ov, abroad: Array.isArray(abroad) ? abroad : null } };
    busy = null; draw();
  }

  function draw() {
    if (!el || !ctx.store.snap || !gid) return;
    const top = el.scrollTop;
    const m = goodModel(ctx.store, ctx.tables, ctx.me, gid, at);
    m.pinned = priceWatches().some((w) => w.good === gid);
    el.innerHTML = goodHtml(m, UI, data?.gid === gid ? data : {});
    el.scrollTop = top;
  }

  const click = (e) => {
    if (e.target.closest('[data-watch],[data-unwatch]')) { setTimeout(draw, 0); return; }   // watch.js stores the pin; redraw the star
    const t = e.target.closest('[data-gtab]');
    if (t) { UI.tab = t.dataset.gtab; draw(); return; }
    const lv = e.target.closest('[data-lvl]');
    if (lv) { if (!lv.disabled && lv.getAttribute('aria-pressed') !== 'true') levelFlow(ctx, { good: lv.dataset.good, dir: lv.dataset.dir, level: Number(lv.dataset.lvl) }); return; }
    const a = e.target.closest('[data-act]');
    if (a) { goodCardAction(ctx, a.dataset.act, { gid: a.dataset.gid, capId: a.dataset.cap }); return; }
    const row = e.target.closest('tr.gd-lrow');   // click anywhere on a state row: find the state on the map
    if (row && !e.target.closest('a, button, [data-explain]')) ctx.bus?.emit('select', { type: 'state', id: row.dataset.key });
  };

  // Right-click: a building link opens that building type; anywhere else, the buildings that make the good (the Buildings panel at
  // that type), or Construction for it when you have none yet (it names the technology a locked one waits on).
  const menu = (e) => {
    if (!gid) return;
    e.preventDefault();
    const lk = e.target.closest('[data-open="building"][data-args]');
    if (lk) { ctx.open('building', JSON.parse(lk.dataset.args)); return; }
    const t = makerType(ctx.store, ctx.tables, ctx.me, gid);
    if (t) ctx.open(t.sites > 0 ? 'building' : 'planner', { type: t.type });   // none yet: Construction, which names a missing tech
  };

  return {
    mount(target, context) {
      el = target; ctx = context; injectCss(); vpCss('vp-css'); data = null; busy = null;
      gid = ctx.args?.good ?? null; at = ctx.args?.state ?? null;
      el.addEventListener('click', click); el.addEventListener('contextmenu', menu);
      unVp = vpBind(el, VP, draw);
      if (ctx.store.snap) { draw(); fetchData(true); }
    },
    setGood(g) { if (g === gid) return; gid = g; at = null; data = null; draw(); fetchData(true); },
    update(snap, context) {
      if (!el) return; ctx = { ...ctx, ...context };
      if (context?.args?.good && context.args.good !== gid) { gid = context.args.good; data = null; }
      if (context?.args) at = context.args.state ?? null;
      draw(); fetchData(false);
    },
    unmount() {
      if (!el) return;
      el.removeEventListener('click', click); el.removeEventListener('contextmenu', menu); unVp?.(); el.innerHTML = ''; el = null; busy = null; data = null;
    },
    captureVisit() { return { tab: UI.tab }; },
    restoreVisit(v) { if (v?.tab) UI.tab = v.tab === 'uses' ? 'apps' : v.tab; },
  };
}

// the 'good' screen (ui/screens.js): a side panel, one instance
const page = createGoodPane();
export const id = 'good';
export const mount = (el, ctx) => page.mount(el, ctx);
export const update = (snap, ctx) => page.update(snap, ctx);
export const unmount = () => page.unmount();
export const captureVisit = () => page.captureVisit();
export const restoreVisit = (v) => page.restoreVisit(v);
