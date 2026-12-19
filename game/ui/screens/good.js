// Good page (UI rework step 7, docs/ledger/UI-REWORK.md s.7; pictures: reference/ui/mockups/market-goods.png, good-local-prices.png).
// A side panel for one good (screen 'good': 440 px, the map in price mode with £ and % labels), or the left pane beside the Market table
// (market.js mounts a second instance). Tabs by scope: My market, Local prices, Uses, World.
//   My market: price chip at the capital, balance bar, sell / buy / stocks / exports, the plain sentence, 52-week history (price; supply and
//     demand), Producers and Users as the shared building rows with Build, taxes and tariffs.
//   Local prices: one row per state of yours; sortable; click a row to find the state on the map.
//   Uses: the methods that make or use it, locked ones greyed with their technology.   World: continent median, spread, abroad.
// Pure parts (Node-testable): goodHtml(model, ui) and the tab functions; the data come from gmodel.js and the worker's detail replies.

import { esc } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { ok, num, pct, money, DASH, ARROW } from '../kit/fmt.js';
import { priceChip, priceText } from '../kit/pricechip.js';
import { balanceBar } from '../kit/bar.js';
import { buildingRow, bindBuildRows } from '../kit/buildrow.js';
import { histChart, bindHistCharts, seriesOf } from '../kit/histchart.js';
import { table } from '../kit/table.js';
import { directArgs } from '../kit/directbuild.js';
import { goodName, priceId, stateName, KIT_CSS } from '../kit/pricetip.js';
import { goodCardAction, topStates, abroadHtml } from './goodcard.js';
import { worldShare, goodSentence, goodMarketRow, localRows, producerSites, usesRows, sumSeries, makerType } from './gmodel.js';
import { ownStates, capitalOf } from './market.js';
import { coverChip, stockSplit } from '../kit/cover.js';

export const GOOD_TABS = Object.freeze([['mine', 'My market', 'market'], ['local', 'Local prices', 'state'], ['uses', 'Uses', 'gear-run'], ['world', 'World', 'scales']]);
export const UI = { tab: 'mine' };

const tile = (cls, big, small, tip, at = '') => `<div class="st ${cls}" title="${esc(tip)}"${at}><b>${big}</b><span>${small}</span></div>`;
const args = (a) => esc(JSON.stringify(a));

/** headerHtml(m) -> portrait, name, category chip, rank line, and the price chip with its base line. */
export function headerHtml(m) {
  const r = m.row, sh = m.share;
  const rank = ok(sh?.rank) && ok(sh?.share) ? `<span class="gd-rank" title="Your rank among the nations by output of ${esc(m.name)}, and your share of the world's output">${icon('trend', { size: 13 })}#${num(sh.rank)} · ${esc(pct(sh.share))} of world output</span>` : '';
  const h = m.here?.row, atHere = h && ok(h.price);   // opened from a building: its state's price, so the page matches the number clicked
  const chip = atHere ? priceChip(h.price, r?.base, { good: m.gid, name: m.name, explain: h.explain, open: false })
    : r ? priceChip(r.price, r.base, { good: m.gid, name: m.name, explain: m.capId ? priceId(m.capId, m.gid) : null, open: false }) : '';
  return `<header class="gd-head" title="Right-click anywhere on this page: the buildings that make ${esc(m.name)}"><span class="gd-art">${icon(`g-${m.gid}`, { size: 64, label: m.name })}</span>`
    + `<div class="gd-id"><h2>${esc(m.name)}</h2><div class="gd-chips"><span class="gd-cat" style="--gc:var(--gc-${esc(r?.cat ?? 'goods')})">${icon('market', { size: 12 })}${esc(r?.cat ?? 'good')}</span>${rank}</div></div>`
    + `<div class="gd-price">${chip}<small>price ${atHere ? 'in' : 'at'} ${esc(atHere ? m.here.name : m.capName)} · base ${ok(r?.base) ? esc(priceText(r.base)) : DASH}</small></div></header>`;
}

export function tabsHtml(tab) {
  return `<div class="bp-tabbar gd-tabs" role="tablist">${GOOD_TABS.map(([k, label, ic]) => `<button type="button" role="tab" aria-selected="${tab === k}" class="${tab === k ? 'on' : ''}" data-gtab="${k}">${icon(ic, { size: 14 })}${label}</button>`).join('')}</div>`;
}

const buildRowHtml = (s) => buildingRow(s).replace(/<\/div><\/div>$/, `<a class="lk br-go" role="link" tabindex="0" data-open="building" data-args="${args({ building: s.id })}">Open this building ↗</a></div></div>`);

/** sitesHtml(title, ic, sites, build) -> a Producers / Users section of shared building rows; build = { type } adds the Build button. */
export function sitesHtml(title, ic, sites, build = null, note = '') {
  const shown = sites.slice(0, 12), lv = sites.reduce((a, s) => a + (s.levels || 0), 0);
  return `<section class="gd-sec"><h3>${icon(ic, { size: 16 })}${esc(title)}<small>${num(sites.length)} site${sites.length === 1 ? '' : 's'} · ${num(lv)} levels</small>`
    + (build ? `<button type="button" class="gd-build" data-build-direct="${directArgs(build.type)}" title="Build one level of ${esc(build.name)} in the best state">${icon('crane', { size: 14 })}Build</button>` : '')
    + `</h3>${shown.length ? `<div class="kr gd-rows" role="table">${shown.map(buildRowHtml).join('')}</div>` : `<p class="gd-dim">${icon('info', { size: 13 })}${esc(note || 'None of your buildings.')}</p>`}`
    + `${sites.length > shown.length ? `<p class="gd-dim">+${num(sites.length - shown.length)} more: Building Registry lists them all.</p>` : ''}</section>`;
}

/** mineHtml(m, d) -> the My market tab. d = { series: { fromWeek, price, supply, demand, stock }, tariff, startYear }. */
export function mineHtml(m, d = {}) {
  const r = m.row;
  if (!r) return `<p class="gd-dim">${icon('info', { size: 13 })}Not in your market yet.</p>`;
  const bal = ok(r.supply) && ok(r.demand) ? r.supply - r.demand : null;
  const tiles = `<div class="bl-tiles gd-tiles">`
    + tile('', ok(r.supply) ? esc(num(r.supply)) : DASH, 'sell /wk', 'Offered for sale a week in your states')
    + tile('', ok(r.demand) ? esc(num(r.demand)) : DASH, 'buy /wk', 'Wanted a week in your states')
    + tile('', ok(r.stock) ? esc(num(r.stock)) : DASH, 'stocks', `All stocks in your states\n${stockSplit(r)}`)
    + tile('', coverChip(r.cover), 'weeks of cover', "Weeks all stocks last at this week's orders: under 3 is low, under 1 a shortage is near")
    + tile(ok(r.exports) && r.exports > 0 ? 'pos' : '', ok(r.exports) ? `${r.exports > 0 ? `${ARROW.up} ` : ''}${esc(num(r.exports))}` : DASH, 'exports /wk', 'Shipped out of your states a week')
    + tile(ok(r.imports) && r.imports > 0 ? 'gold' : '', ok(r.imports) ? `${r.imports > 0 ? `${ARROW.down} ` : ''}${esc(num(r.imports))}` : DASH, 'imports /wk', 'Shipped into your states a week') + `</div>`;
  const s = d.series, fw = s?.fromWeek ?? 0, sy = d.startYear ?? 1836;
  const charts = s ? histChart([{ label: 'price', values: s.price ?? [] }], { fromWeek: fw, startYear: sy, base: r.base, width: 400, height: 84, title: 'Price', fmt: priceText })
    + histChart([{ label: 'supply', values: s.supply ?? [], color: '#78b4e6' }, { label: 'demand', values: s.demand ?? [], color: '#d9725f' }], { fromWeek: fw, startYear: sy, width: 400, height: 84, title: 'Supply and demand', shared: true, fmt: num })
    + histChart([{ label: 'stocks', values: s.stock ?? [], color: '#c9a35a' }], { fromWeek: fw, startYear: sy, width: 400, height: 84, title: 'Stocks', fmt: num })
    : `<p class="gd-dim">${icon('timer', { size: 13 })}Loading the history…</p>`;
  const tax = d.tariff ? `Tariff ${esc(pct(d.tariff.rate))}` : 'No tariff';
  const buildable = m.buildType;
  return hereHtml(m) + `<div class="gd-bal">${icon('scales', { size: 15 })}<span>Balance</span>${balanceBar(r.supply, r.demand, { width: 150 })}${bal != null && bal > 0 && r.glut ? `<span class="gd-flag tn tn-pos">${icon('pallet', { size: 12 })}cheap</span>` : r.short ? `<span class="gd-flag tn tn-neg">${icon('basket', { size: 12 })}short</span>` : ''}</div>`
    + tiles + `<p class="gd-say">${esc(goodSentence(m.name, r))}</p><section class="gd-sec gd-charts">${charts}</section>`
    + sitesHtml('Producers', 'building', m.producers, buildable, `Nothing of yours makes ${m.name}.`)
    + sitesHtml('Users', 'gear-run', m.users, null, `Nothing of yours uses ${m.name}.`)
    + `<section class="gd-sec"><h3>${icon('flag', { size: 16 })}Taxes and tariffs</h3><div class="gd-acts"><span>${tax}</span>`
    + `<button type="button" data-act="trade" data-gid="${esc(m.gid)}" title="Tariff exception for ${esc(m.name)}: opens Trade">${icon('tax', { size: 14 })}Tariff exception</button>`
    + `<button type="button" data-act="ban" data-gid="${esc(m.gid)}" title="Ban exports for 26 weeks">${icon('shield', { size: 14 })}Ban exports</button>`
    + (m.capId ? `<button type="button" data-act="guarantee" data-gid="${esc(m.gid)}" data-cap="${esc(m.capId)}" title="Guarantee supply at the capital for 26 weeks">${icon('basket', { size: 14 })}Guarantee supply</button>` : '') + `</div></section>`;
}

/** hereHtml(m) -> "In <state>": the market the page was opened for (from a building's input or output row): its price and why,
 *  what is made and used there, where your states sell it cheapest and dearest, and the action that changes it: build a maker there. */
export function hereHtml(m) {
  const h = m.here; if (!h) return '';
  const x = h.row, r = m.row, n = (v) => (ok(v) ? num(v) : DASH);
  const vs = x && ok(x.price) && ok(r?.base) && r.base > 0 ? x.price / r.base - 1 : null;
  const pr = vs == null ? 'No price here yet.' : Math.abs(vs) < 0.005 ? 'The price is at its base.' : `The price is ${Math.round(Math.abs(vs) * 100)}% ${vs > 0 ? 'over' : 'under'} base.`;
  const say = `Buildings in ${h.name} make ${n(x?.made)} a week and use ${n(x?.used)}. ${pr}${x && ok(x.price) ? ' Hover the price for what sets it.' : ''}`;
  const chip = x && ok(x.price) ? priceChip(x.price, r?.base, { good: m.gid, name: m.name, explain: x.explain, open: false }) : DASH;
  const st = (y, what) => (y ? `<li><span>${what}</span><b>${esc(y.name)}</b>${y.sid === h.sid ? '<small>(here)</small>' : ''}<em>${esc(priceText(y.price))}</em></li>` : '');
  const b = m.buildType;
  const build = b ? `<button type="button" class="gd-build" data-build-direct="${directArgs(b.type, h.sid)}" title="Build one level of ${esc(b.name)} in ${esc(h.name)}: more ${esc(m.name)} made where it is bought">${icon('crane', { size: 14 })}Build ${esc(b.name)} in ${esc(h.name)}</button>` : '';
  return `<section class="gd-sec gd-here-sec"><h3>${icon('flag', { size: 16 })}In ${esc(h.name)}<small>${n(x?.levels)} maker levels here</small></h3>`
    + `<div class="gd-here-row">${chip}<span class="gd-dim">made ${n(x?.made)} · used ${n(x?.used)} a week</span></div>`
    + `<p class="gd-say">${esc(say)}</p>`
    + (m.cheap ? `<ul class="gd-li gd-ends">${st(m.cheap, 'Cheapest of your states')}${m.dear && m.dear.sid !== m.cheap.sid ? st(m.dear, 'Dearest of your states') : ''}</ul>` : '')
    + `<div class="gd-acts">${build}<button type="button" data-gtab="local">${icon('state', { size: 14 })}Compare your states</button></div></section>`;
}

/** localHtml(m) -> the Local prices tab: a sortable table, one row per state of yours. */
export function localHtml(m) {
  const rows = m.local, r = m.row;
  const head = `<p class="gd-note">Market price at ${esc(m.capName)} <b>${r ? esc(priceText(r.price)) : DASH}</b> · ${num(rows.length)} states${rows.length ? ` · spread ${esc(pct(Math.min(...rows.map((x) => x.off ?? 0))))} … ${esc(pct(Math.max(...rows.map((x) => x.off ?? 0))))}` : ''}</p>`;
  const cols = [{ key: 'state', label: 'State', sort: true }, { key: 'made', label: 'Made', num: true, sort: true, title: 'Made here a week' }, { key: 'used', label: 'Used', num: true, sort: true, title: 'Used here a week' },
    { key: 'bal', label: 'Balance', num: true, sort: true, title: 'Made minus used here' }, { key: 'price', label: 'Local £', num: true, sort: true }, { key: 'off', label: 'vs market', num: true, sort: true, title: 'Local price against the market price at the capital' },
    { key: 'lv', label: 'Makers', num: true, sort: true, title: 'Levels of buildings here that make it' }];
  const tr = rows.map((x) => ({
    key: x.sid, cls: x.sid === m.here?.sid ? 'gd-lrow gd-here' : 'gd-lrow', sv: { state: x.name.toLowerCase(), made: x.made ?? null, used: x.used ?? null, bal: x.balance ?? null, price: x.price ?? null, off: x.off ?? null, lv: x.levels },
    cells: {
      state: `<b>${esc(x.name)}</b>`, made: ok(x.made) && x.made > 0 ? esc(num(x.made)) : DASH, used: ok(x.used) && x.used > 0 ? esc(num(x.used)) : DASH,
      bal: ok(x.balance) ? `<span class="${x.balance > 0 ? 'rt-up' : x.balance < 0 ? 'rt-down' : ''}">${x.balance > 0 ? ARROW.up : x.balance < 0 ? ARROW.down : ARROW.flat} ${esc(num(Math.abs(x.balance)))}</span>` : DASH,
      price: ok(x.price) ? `<span data-explain="${esc(x.explain)}" tabindex="0">${esc(priceText(x.price))}</span>` : DASH,
      off: !ok(x.off) ? DASH : Math.abs(x.off) < 0.005 ? '· 0%' : `<span class="${x.off > 0 ? 'rt-down' : 'rt-up'}">${x.off > 0 ? ARROW.up : ARROW.down} ${esc(pct(Math.abs(x.off)))}</span>`,
      lv: x.levels > 0 ? `${icon('building', { size: 13 })}${esc(num(x.levels))}` : DASH,
    } }));
  return `${head}<div class="gd-tbl">${table({ cols, rows: tr, sortId: 'good-local', cls: 'gd-lt', empty: 'No states of yours.' })}</div><p class="gd-dim">${icon('map', { size: 13 })}The map shows the same: £ and % from the market price. Hover a state for the lines that make its price.</p>`;
}

/** usesHtml(m) -> the Uses tab: methods that make it and methods that use it, locked ones greyed with their technology. */
export function usesHtml(m) {
  const sec = (role, title, ic) => {
    const list = m.uses.filter((u) => u.role === role);
    return `<section class="gd-sec"><h3>${icon(ic, { size: 16 })}${title}<small>${num(list.length)} method${list.length === 1 ? '' : 's'}</small></h3>`
      + (list.length ? `<ul class="gd-uses">${list.map((u) => `<li class="${u.locked ? 'lk-off' : ''}" ${u.locked ? `title="needs ${esc(u.needs.join(', '))}"` : ''}>${icon(`b-${u.building}`, { size: 24, label: u.buildingName })}`
        + `<a class="lk" role="link" tabindex="0" data-open="building" data-args="${args({ type: u.building })}">${esc(u.buildingName)}</a><span class="gd-m">${esc(u.methodName)}</span><b>${esc(num(u.qty))}<small>/lvl</small></b>`
        + (u.locked ? `<span class="gd-lock">${icon('lock', { size: 12 })}${u.needs.map((t) => `<a class="lk" role="link" tabindex="0" data-open="techtree" data-args="${args({ tech: t })}">${esc(t)}</a>`).join(', ')}</span>` : `<span class="gd-n">${num(u.sites)} site${u.sites === 1 ? '' : 's'}</span>`) + `</li>`).join('')}</ul>` : `<p class="gd-dim">${icon('info', { size: 13 })}No building ${role === 'output' ? 'makes' : 'uses'} it.</p>`) + `</section>`;
  };
  return sec('output', 'Made by', 'building') + sec('input', 'Used by', 'gear-run') + `<p class="gd-dim">${icon('info', { size: 13 })}Peasants and pops use some goods too; they are not listed here.</p>`;
}

/** worldHtml(m, w) -> the World tab. w = { ov (overlay prices reply), abroad (overseas rows) }. */
export function worldHtml(m, w = {}) {
  const ov = w.ov, h = ov?.header ?? {};
  const top = ov ? topStates(ov, m.stateIds ?? []) : null;
  const li = (x) => `<li><span>${esc(stateName(m.tables, m.stateIds?.[x.s]) || m.stateIds?.[x.s])}</span><b>${esc(priceText(x.v))}</b></li>`;
  return `<div class="bl-tiles gd-tiles">${tile('', ok(h.median) ? esc(priceText(h.median)) : DASH, 'continent median', 'Median price among the states with a market for it')}`
    + tile('', ok(h.spread) ? `${esc(num(h.spread, 1))}×` : DASH, 'spread', 'Dearest state ÷ cheapest state')
    + tile('', ok(m.row?.price) && ok(h.median) && h.median > 0 ? `${m.row.price >= h.median ? ARROW.up : ARROW.down} ${esc(pct(Math.abs(m.row.price / h.median - 1)))}` : DASH, 'you vs median', 'Your capital against the continent median') + `</div>`
    + (top ? `<div class="gd-two"><section class="gd-sec"><h3>${icon('trend', { size: 16 })}Dearest states</h3><ul class="gd-li">${top.dear.map(li).join('') || `<li class="gd-dim">${DASH}</li>`}</ul></section>`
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
  const ids = store.static?.ids ?? {}, cap = capitalOf(store, me), capId = ids.states?.[cap];
  const row = goodMarketRow(store, tables, me, gid);
  const local = localRows(store, tables, me, gid);
  const uses = usesRows(store, tables, me, gid);
  const mk = uses.filter((u) => u.role === 'output' && !u.locked).sort((a, b) => b.sites - a.sites)[0];
  const typeOf = new Map(); for (const u of uses) typeOf.set(u.building, u.buildingName);
  return { gid, name: goodName(tables, gid), row, share: worldShare(store, me, gid), cap, capId, capName: stateName(tables, capId), stateIds: ids.states ?? [], tables,
    local, producers: producerSites(store, tables, me, gid, 'output'), users: producerSites(store, tables, me, gid, 'input'), uses,
    buildType: mk ? { type: mk.building, name: mk.buildingName } : null, ...hereOf(local, state) };
}

export function goodHtml(m, ui = UI, d = {}) {
  if (!m.row) return `<section class="gd kr"><p class="gd-dim">${icon('info', { size: 13 })}This good is not in the market yet.</p></section>`;
  const body = ui.tab === 'local' ? localHtml(m) : ui.tab === 'uses' ? usesHtml(m) : ui.tab === 'world' ? worldHtml(m, d.world) : mineHtml(m, d);
  return `<section class="gd kr" data-screen="good">${headerHtml(m)}${tabsHtml(ui.tab)}<div class="gd-body">${body}</div></section>`;
}

export const GOOD_CSS = KIT_CSS + `
.gd { display: grid; gap: 8px; container-type: inline-size; }
.gd-head { display: grid; grid-template-columns: 68px minmax(0, 1fr) auto; gap: 10px; align-items: center; padding: 6px 8px; border-radius: 4px; background: linear-gradient(180deg, #34424c, #232d34); border: 1px solid #6f603866; }
.gd-art .ic { filter: drop-shadow(0 2px 3px #000c); } .gd-id h2 { margin: 0; font: 700 20px var(--title); font-variant: small-caps; letter-spacing: .04em; color: var(--gold-hi); }
.gd-chips { display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: center; font-size: 12px; color: var(--dim); }
.gd-cat { display: inline-flex; gap: 4px; align-items: center; padding: 0 7px; border-radius: 9px; border: 1px solid var(--gc, #6f6038); color: #f1e6c8; text-transform: capitalize; }
.gd-rank { display: inline-flex; gap: 4px; align-items: center; }
.gd-price { display: grid; justify-items: end; gap: 2px; } .gd-price small { color: var(--dim); font-size: 11px; text-align: right; } .gd-price .pc { font-size: 15px; }
.gd-tabs { margin: 0; } .gd-tabs button { display: inline-flex; gap: 5px; align-items: center; }
.gd-body { display: grid; gap: 8px; align-content: start; }
.gd-bal { display: flex; gap: 8px; align-items: center; } .gd-bal > span:nth-child(2) { color: var(--dim); } .gd-flag { display: inline-flex; gap: 3px; align-items: center; padding: 0 7px; border-radius: 9px; border: 1px solid var(--tc, #888); color: var(--tc, #ddd); font-size: 12px; }
.gd-tiles { grid-template-columns: repeat(auto-fit, minmax(72px, 1fr)); margin: 0; }
.gd-say { margin: 0; padding: 6px 8px; border-left: 3px solid var(--gold-lo); background: #ffffff0a; border-radius: 0 3px 3px 0; }
.gd-sec { display: grid; gap: 5px; } .gd-sec h3 { display: flex; gap: 6px; align-items: center; margin: 0; padding: 4px 6px; font: 700 14px var(--title); font-variant: small-caps; color: var(--gold-hi); background: linear-gradient(90deg, #4a3a18, #2a2310); border: 1px solid var(--gold-lo); border-radius: 3px; }
.gd-sec h3 small { margin-left: auto; font: 11px var(--serif); color: var(--dim); } .gd-sec h3 .gd-build { margin-left: 8px; display: inline-flex; gap: 4px; align-items: center; min-height: 22px; padding: 0 8px; font-size: 12px; }
.gd-charts { gap: 8px; } .gd-dim, .gd-note { margin: 0; color: var(--dim); font-size: 12px; } .gd-note b { color: #f1e6c8; }
.gd-acts { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; } .gd-acts > span { color: var(--dim); } .gd-acts button { display: inline-flex; gap: 4px; align-items: center; min-height: 24px; padding: 0 8px; font-size: 12px; }
.gd-rows .br { cursor: pointer; } .br-go { display: inline-block; margin-top: 4px; font-size: 12px; }
.gd-tbl { overflow: auto; } table.gd-lt { width: 100%; border-spacing: 0 2px; font-size: 12.5px; } table.gd-lt th { padding: 3px 5px; font: 600 11px var(--serif); color: var(--dim); text-align: left; white-space: nowrap; border-bottom: 1px solid var(--gold-lo); cursor: pointer; }
table.gd-lt th.n, table.gd-lt td.n { text-align: right; } table.gd-lt td { padding: 3px 5px; height: 28px; background: var(--row, #2a343b); font-variant-numeric: tabular-nums; } table.gd-lt tr.gd-lrow { cursor: pointer; } table.gd-lt tr.gd-lrow:hover td { background: var(--row-hi, #35424b); }
table.gd-lt .rt-up { color: var(--pos); } table.gd-lt .rt-down { color: var(--neg); }
.gd-uses, .gd-li { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; } .gd-uses li { display: grid; grid-template-columns: 26px minmax(0, 1.3fr) minmax(0, 1fr) 56px auto; gap: 6px; align-items: center; padding: 3px 6px; background: var(--row, #2a343b); border-radius: 3px; }
.gd-uses li.lk-off { opacity: .5; filter: grayscale(.5); } .gd-uses .gd-m, .gd-uses small, .gd-n { color: var(--dim); font-size: 12px; } .gd-uses b { text-align: right; } .gd-lock { display: inline-flex; gap: 3px; align-items: center; font-size: 11.5px; }
.gd-here-sec { padding: 6px; border: 1px solid var(--gold-lo); border-radius: 4px; background: #ffffff06; } .gd-here-row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; } .gd-here-row .pc { font-size: 15px; }
.gd-ends li { gap: 6px; } .gd-ends li span { color: var(--dim); flex: 1; } .gd-ends small { color: var(--dim); } .gd-ends em { font-style: normal; min-width: 48px; text-align: right; }
table.gd-lt tr.gd-here td { background: #4a3a18; } table.gd-lt tr.gd-here td:first-child { box-shadow: inset 3px 0 var(--gold); }
.gd-li li { display: flex; justify-content: space-between; padding: 3px 6px; background: var(--row, #2a343b); border-radius: 3px; } .gd-two { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
`;

function injectCss() {
  if (typeof document === 'undefined' || document.getElementById('css-good')) return;
  const st = document.createElement('style'); st.id = 'css-good'; st.textContent = GOOD_CSS; document.head.append(st);
}

/** createGoodPane() -> { mount(el, ctx), update(snap, ctx), unmount(), setGood(gid) }; one instance per mounted pane. */
export function createGoodPane() {
  let el = null, ctx = null, gid = null, at = null, data = null, busy = null, unHc = null, unRows = null;

  async function fetchData(force = false) {
    if (!el || !gid) return;
    const store = ctx.store, wk = store.week ?? 0;
    if (!force && data?.gid === gid && wk - (data.week ?? -99) < 4) return;
    const t = busy = {}, g = gid;
    const ids = store.static?.ids ?? {}, gi = ids.goods?.indexOf(g) ?? -1, nG = ids.goods?.length ?? 0, cap = capitalOf(store, ctx.me);
    const own = ownStates(store, ctx.me).map((s) => s * nG + gi);
    const safe = (p) => p.catch(() => null);
    const [sp, ss, sd, ov, tar, abroad, sk] = await Promise.all([
      safe(seriesOf(ctx, 'price', cap * nG + gi)), safe(seriesOf(ctx, 'supply', own)), safe(seriesOf(ctx, 'demand', own)),
      safe(ctx.detail('overlay', 'prices', { good: g, ref: 'median' })),
      ctx.meId ? safe(ctx.detail('explain', `tariff:${ctx.meId}:${g}`)) : Promise.resolve(null),
      safe(ctx.detail('overseasPrices', null, { good: g })),
      safe(seriesOf(ctx, 'stockAll', own)),
    ]);
    if (busy !== t || g !== gid) return;
    const rate = tar?.lines?.find((l) => l.key === 'level')?.value;
    data = { gid: g, week: wk, startYear: store.static?.startYear ?? 1836,
      series: sp ? { fromWeek: sp.fromWeek, price: sp.values?.[0] ?? [], supply: sumSeries(ss?.values ?? []), demand: sumSeries(sd?.values ?? []), stock: sumSeries(sk?.values ?? []) } : null,
      tariff: ok(rate) ? { rate } : null, world: { ov, abroad: Array.isArray(abroad) ? abroad : null } };
    busy = null; draw();
  }

  function draw() {
    if (!el || !ctx.store.snap || !gid) return;
    const open = [...el.querySelectorAll('.br-open')].map((b) => b.dataset.bid);
    const top = el.scrollTop;
    const m = goodModel(ctx.store, ctx.tables, ctx.me, gid, at);
    el.innerHTML = goodHtml(m, UI, data?.gid === gid ? data : {});
    for (const b of el.querySelectorAll('.br')) if (open.includes(b.dataset.bid)) { b.classList.add('br-open'); b.setAttribute('aria-expanded', 'true'); }
    el.scrollTop = top;
  }

  const click = (e) => {
    const t = e.target.closest('[data-gtab]');
    if (t) { UI.tab = t.dataset.gtab; draw(); return; }
    const a = e.target.closest('[data-act]');
    if (a) { goodCardAction(ctx, a.dataset.act, { gid: a.dataset.gid, capId: a.dataset.cap }); return; }
    const row = e.target.closest('tr.gd-lrow');   // click anywhere on a state row: find the state on the map
    if (row && !e.target.closest('a, button, [data-explain]')) ctx.bus?.emit('select', { type: 'state', id: row.dataset.key });
  };

  // Right-click: a building row or link opens that building; anywhere else, the buildings that make the good (the Buildings panel at
  // that type), or Construction for it when you have none yet (it names the technology a locked one waits on).
  const menu = (e) => {
    if (!gid) return;
    e.preventDefault();
    const row = e.target.closest('.br[data-bid]'), lk = e.target.closest('[data-open="building"][data-args]');
    if (row) { ctx.open('building', { building: row.dataset.bid }); return; }
    if (lk) { ctx.open('building', JSON.parse(lk.dataset.args)); return; }
    const t = makerType(ctx.store, ctx.tables, ctx.me, gid);
    if (t) ctx.open(t.sites > 0 ? 'building' : 'planner', { type: t.type });   // none yet: Construction, which names a missing tech
  };

  return {
    mount(target, context) {
      el = target; ctx = context; injectCss(); data = null; busy = null;
      gid = ctx.args?.good ?? null; at = ctx.args?.state ?? null;
      el.addEventListener('click', click); el.addEventListener('contextmenu', menu);
      unHc = bindHistCharts(el); unRows = bindBuildRows(el, (id) => ctx.open('building', { building: id }));
      if (ctx.store.snap) { draw(); fetchData(true); }
    },
    setGood(g) { if (g === gid) return; gid = g; at = null; data = null; draw(); fetchData(true); },
    update(snap, context) { if (!el) return; ctx = { ...ctx, ...context }; if (context?.args?.good && context.args.good !== gid) { gid = context.args.good; data = null; } if (context?.args) at = context.args.state ?? null; draw(); fetchData(false); },
    unmount() {
      if (!el) return;
      el.removeEventListener('click', click); el.removeEventListener('contextmenu', menu); unHc?.(); unRows?.(); el.innerHTML = ''; el = null; busy = null; data = null;
    },
    captureVisit() { return { tab: UI.tab }; },
    restoreVisit(v) { if (v?.tab) UI.tab = v.tab; },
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
