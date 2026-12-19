// Overseas (P9 U6; specs/P9-screens.md s.8 T7): one card per overseas region (table order): what it buys and sells
// (static table labels), the live routes to and from it (snapshot trade section), and its market (price, normal,
// spending power, glut, demand) from `detail overseas` when the worker answers it; until then that block says "not yet"
// (R8). Demand (appetite) > 100% ⇒ --warn + "sagging". Emigration panel: detail 'emigration' (bible s.8.2), emigrationHtml. Buy-abroad actions: owed (none here).
//
// Pure parts (Node-testable): regionModel(store, tables), regionCardHtml(region, market), appetiteChip(x).

import { esc } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { value, notYet, chip, goodChip } from '../kit/chips.js';
import { pct, num, money } from '../kit/fmt.js';
import { table } from '../kit/table.js';
import { spark } from '../kit/spark.js';
import { vpState, vpTile, vpHead, vpTabs, vpSec, vpStrip, vpRow, vpSorted, vpBind, vpEmpty, vpCss } from '../kit/vpanel.js';
import { goodName, stateName, nationName } from '../kit/pricetip.js';

export const id = 'overseas';

/** appetiteChip(x) -> a chip: over 100% of normal trade is warn + "sagging" (T7), else the share; the "of normal" wording is in its hover. */
export function appetiteChip(x) {
  if (x === undefined) return notYet();
  if (x === null || !Number.isFinite(x)) return `<span class="num" title="it buys nothing from Aurelith yet">${icon('basket')}—</span>`;
  if (x > 1) return chip('warn', 'sagging', { icon: 'warning', title: `Demand: ${pct(x)} of normal trade, so its prices are sagging` });
  return `<span class="num" title="${esc(`Demand: ${pct(x)} of normal trade`)}">${icon('basket')}${esc(pct(x))}</span>`;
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

/**
 * regionMood(purse, normal) -> the bible s.8 "region boom or bust word" from its purse against normal:
 * boom at 1.5x or more, bust at half or less, else steady. null when the normal purse is unknown.
 */
export function regionMood(purse, normal) {
  if (!(normal > 0) || !Number.isFinite(purse)) return null;
  const r = purse / normal;
  return r >= 1.5 ? { word: 'boom', tone: 'pos', icon: 'up-arrow', r } : r <= 0.5 ? { word: 'bust', tone: 'neg', icon: 'cracked-coin', r } : { word: 'steady', tone: 'neutral', icon: 'scales', r };
}

/** purseChange(values) -> the purse's change over the series (last ÷ first − 1), or null with under 2 known weeks. Pure. */
export function purseChange(values) {
  const v = (values ?? []).filter((x) => Number.isFinite(x));
  return v.length >= 2 && v[0] > 0 ? v[v.length - 1] / v[0] - 1 : null;
}
const purseChgHtml = (c, wks = 13) => (c == null ? '' : ` <small class="tn ${c > 0.005 ? 'tn-pos' : c < -0.005 ? 'tn-neg' : ''}" title="change over the last ${wks} weeks">${c > 0.005 ? '▲' : c < -0.005 ? '▼' : '■'}${esc(Math.abs(c * 100).toFixed(Math.abs(c) < 0.1 ? 1 : 0))}% ${wks >= 13 ? 'a quarter' : `in ${wks} week${wks === 1 ? '' : 's'}`}</small>`);

/**
 * portsHtml(ports, tables) -> bible s.8.1 "sea time (sail weeks) and freight from each of your ports": one chip per own
 * port with a route there (nearest first): name, weeks, sail or steam, and the freight of one unit of Grain. Pure.
 */
export function portsHtml(ports, tables) {
  const one = (p) => `<span class="os-port chip tn tn-neutral" title="${esc(p.steam ? 'steam port' : 'sail port')}: freight for one unit of Grain">${icon('ship')}${esc(stateName(tables, p.state))} <b>${esc(num(p.sailWeeks, 0))} wk</b>${p.steam ? ' steam' : ''}${Number.isFinite(p.freight) ? ` · ${esc(money(p.freight))}` : ''}</span>`;
  return `<div class="os-kv">${icon('ship')}<span>From your ports</span><span class="os-ports">${ports.map(one).join(' ')}</span></div>`;
}

/** regionCardHtml(region, market, store, tables, sail) -> one foldable section per region. market = this region's part of `detail overseas` or null; sail = weeks from your nearest port (-1 none). */
export function regionCardHtml(reg, market, store, tables, sail = null) {
  const ids = store.static?.ids ?? {};
  const list = (gs, ic) => (gs.length ? gs.map((g) => goodChip(g, goodName(tables, g))).join(' ') : `<span>${icon(ic)}none</span>`);
  let head, goods = '';
  if (!market) {
    head = `<div class="os-kv">${icon('basket')}<span class="k">Buys</span><span>${list(reg.buys, 'basket')}</span></div><div class="os-kv">${icon('crate')}<span class="k">Sells</span><span>${list(reg.sells, 'crate')}</span></div><p>${notYet('overseas market')}</p>`;
  } else {
    const md = regionMood(market.purse, market.normalPurse);
    const normal = market.normalPurse > 0 ? `Its normal spending power is ${money(market.normalPurse)}; now ${pct(market.purse / market.normalPurse)} of that.` : '';
    head = `<div class="vp-chips os-line">`
      + `<span class="os-c" title="${esc(`Spending power: what the region can pay for goods. ${normal}`)}">${icon('coin')}${esc(money(market.purse))}${purseChgHtml(market.purseChg, market.purseWks)}</span>`
      + (md ? chip(md.tone, md.word, { icon: md.icon, title: `Trade there: its spending power against normal (${pct(md.r)})` }) : '')
      + appetiteChip(market.appetite)
      + (sail != null ? `<span class="os-c" title="${esc(sail >= 0 ? `${num(sail, 0)} weeks by sea from your nearest port` : 'no sea route from your ports')}">${icon('ship')}${sail >= 0 ? `${esc(num(sail, 0))} wk` : 'no route'}</span>` : '')
      + `</div>` + (market.ports?.length ? portsHtml(market.ports, tables) : '');
    goods = goodsHtml(reg, market.goods ?? [], tables);
  }
  const routes = routesHtml(reg, ids, tables);
  const meta = market ? `${icon('coin', { size: 12 })}${esc(money(market.purse))}` : '';
  return `<div class="os-card" data-region="${esc(reg.rid)}">` + vpSec(ST, `reg:${reg.rid}`, esc(reg.name), 'overseas', meta,
    `${head}${goods}${vpSec(ST, `routes:${reg.rid}`, 'Live routes', 'trade', esc(String(reg.routes.length)), routes)}`) + `</div>`;
}

const sideWord = (s) => (s === 'buys' ? 'buys from you' : 'sells to you');

function goodsHtml(reg, gl, tables) {
  if (!gl.length) return vpEmpty(`${icon('info')}It trades nothing with you.`);
  const rows = gl.map((g) => ({ g, d: g.normal > 0 ? g.price / g.normal - 1 : null }));
  const sorted = vpSorted(rows, `goods:${reg.rid}`, ST, { name: (x) => goodName(tables, x.g.good), side: (x) => x.g.side, price: (x) => x.g.price, normal: (x) => x.g.normal });
  const body = sorted.map(({ g, d }) => {
    const good = d != null && Math.abs(d) >= 0.01 ? ((d > 0) === (g.side === 'buys')) : null;
    const status = g.status === 'glut' ? chip('info', 'glut', { icon: 'pallet', title: 'more shipped to it than it normally buys' })
      : g.status === 'thin' ? chip('warn', 'short of gold', { icon: 'gold', title: 'its purse is under half of normal: it bids less' })
      : g.status === 'barter' ? chip('neg', 'barter', { icon: 'gold', title: 'its purse is nearly empty: it stops buying for gold' }) : '';
    const hist = (g.hist?.filter(Number.isFinite).length ?? 0) > 1 ? spark(g.hist, { width: 120, height: 20, label: `${goodName(tables, g.good)} price in ${reg.name}` }) : `<small class="tn tn-neutral">${icon('timer')}gathering</small>`;
    const more = `<div class="vp-kv"><span class="k">Price</span>${value(g.price, 'money', { icon: null, explain: `oprice:${reg.rid}:${g.good}` })}${d != null && Math.abs(d) >= 0.01
      ? `<small class="tn ${good ? 'tn-pos' : 'tn-neg'}" title="${esc(g.side === 'buys' ? 'what it pays against normal: higher is better for your exporters' : 'what it asks against normal: lower is better for your importers')}">${d > 0 ? '▲' : '▼'}${esc(pct(Math.abs(d)))} vs normal</small>` : ''} ${status}</div>`
      + `<div class="vp-kv"><span class="k">Over a year</span>${hist}</div>`
      + (g.share == null ? '' : `<div class="vp-kv" title="What you shipped to it (or bought from it) over the last 52 weeks against its normal yearly trade. Over 100%: its buying price sags."><span class="k">Trade vs normal</span>${value(g.share, 'pct', { icon: null })}</div>`);
    return vpRow(ST, { id: `g:${reg.rid}:${g.good}`, name: goodChip(g.good, goodName(tables, g.good)), tip: sideWord(g.side),
      cols: [g.side === 'buys' ? `<span title="it buys this from you">${icon('ship')}buys</span>` : `<span title="it sells this to you">${icon('crate')}sells</span>`,
        `${esc(money(g.price))}${d != null && Math.abs(d) >= 0.01 ? ` <b class="ar tn ${good ? 'tn-pos' : 'tn-neg'}" title="${esc(`${pct(Math.abs(d))} ${d > 0 ? 'above' : 'below'} normal`)}">${d > 0 ? '▲' : '▼'}</b>` : ''}`,
        esc(money(g.normal))], more });
  }).join('');
  return vpStrip(`goods:${reg.rid}`, [{ key: 'name', label: 'Good', num: false }, { key: 'side', label: 'Trade', tip: 'Does it buy this from you or sell it to you', num: false }, { key: 'price', label: 'Price' }, { key: 'normal', label: 'Normal', tip: 'Its normal price' }], ST) + body;
}

function routesHtml(reg, ids, tables) {
  // one line per good and direction (total a week, number of traders) unfolding to the traders
  const byGood = new Map();
  for (const x of reg.routes) { const k = `${x.good}:${x.out ? 'o' : 'i'}`; if (!byGood.has(k)) byGood.set(k, []); byGood.get(k).push(x); }
  if (!byGood.size) return vpEmpty('No live routes.');
  const rows = [...byGood.entries()].map(([k, l]) => ({ k, l, total: l.reduce((a, x) => a + (x.blocked ? 0 : (x.flow ?? 0)), 0), traders: new Set(l.map((x) => x.nation ?? x.key)).size }));
  const body = vpSorted(rows, `routes:${reg.rid}`, ST, { name: (r) => goodName(tables, r.l[0].good), flow: (r) => r.total, traders: (r) => r.traders })
    .sort((a, b) => (ST.sort[`routes:${reg.rid}`]?.key ? 0 : b.total - a.total)).map(({ k, l, total, traders }) => {
      const x0 = l[0];
      const one = (x) => `<div class="os-tr">${icon('flag')}${x.nation != null ? esc(nationName(tables, ids.nations?.[x.nation])) : 'trader'} · ${icon('state')}${esc(stateName(tables, ids.states?.[x.state]))} · `
        + `${x.blocked ? chip('neg', 'blocked', { icon: 'barred-gate' }) : value(x.flow, 'qty', { icon: 'crate', explain: x.key != null ? `route:${x.key}` : null })} a week</div>`;
      return vpRow(ST, { id: `r:${reg.rid}:${k}`, name: `${goodChip(x0.good, goodName(tables, x0.good))} <b class="ar" title="${x0.out ? 'sold there' : 'bought there'}">${x0.out ? '▶' : '◀'}</b>`,
        cols: [`${icon('crate', { size: 12 })}${esc(num(total, 0))}`, `${esc(num(traders, 0))}`], more: l.slice(0, 8).map(one).join('') });
    }).join('');
  return vpStrip(`routes:${reg.rid}`, [{ key: 'name', label: 'Good', num: false }, { key: 'flow', label: 'A week', tip: 'Goods a week on its live routes' }, { key: 'traders', label: 'Traders' }], ST) + body;
}

// ---------------------------------------------------------------- browser part

const CSS = `
.os-head h2 { margin: 0; font-size: 18px; display: flex; gap: 8px; align-items: center; }
.os-card { margin-bottom: 6px; } .os-card > .vp-sec > .vp-sh { background: var(--row); border: 1px solid #6f603866; }
.os-line { margin: 2px 4px 6px; } .os-c { display: inline-flex; gap: 4px; align-items: center; font-size: 12.5px; }
.os-kv { display: flex; gap: 6px; align-items: center; padding: 2px 4px; flex-wrap: wrap; } .os-kv > .k { min-width: 40px; color: var(--dim); }
.os-ports { display: flex; flex-wrap: wrap; gap: 4px; } .os-port { font-size: 11.5px; }
.os-tr { padding: 1px 0; font-size: 12.5px; } .os-reg { list-style: none; padding: 0; margin: 4px 0; } .os-lev { display: flex; flex-wrap: wrap; gap: 4px; margin: 8px 0; }
.os .vp-sec .vp-sec > .vp-sh { font-size: 12.5px; color: var(--dim); }
`;
function injectCss(key, css) {
  if (typeof document === 'undefined' || document.getElementById(key)) return;
  const st = document.createElement('style'); st.id = key; st.textContent = css; document.head.append(st);
}

const ppl = (x) => num(Math.round((x ?? 0) * 1000), 0);

/**
 * emigrationHtml(em, tables) -> the Emigration tab (pure): leavers ▼, arrivals ▲ and returns per state this year and last (people),
 * what a hand earns in each region against at home (local money a month), push and sail weeks; levers: the Movement and
 * Immigration laws, ports (planner). Population counts are thousands (×1000 shown as people).
 */
export function emigrationHtml(em, tables) {
  if (!em) return `<p>${notYet('emigration')}</p>`;
  if (!em.on) return vpEmpty(`${icon('info')}Nobody emigrates: the population model is off on this map.`);
  const tot = (k, f) => em.states.reduce((a, r) => a + (r[k]?.[f] ?? 0), 0);
  const hasLast = tot('last', 'out') + tot('last', 'in') + tot('last', 'back') > 0;   // nothing before the first January
  const home = em.homeMonth;
  const line = (k) => `<b class="tn tn-neg">▼ ${ppl(tot(k, 'out'))}</b> left · <b class="tn tn-pos">▲ ${ppl(tot(k, 'in'))}</b> arrived · ${ppl(tot(k, 'back'))} came back`;
  const head = `<div class="vp-chips os-line" title="${esc(`This year so far. ${hasLast ? `Last year: ${ppl(tot('last', 'out'))} left, ${ppl(tot('last', 'in'))} arrived, ${ppl(tot('last', 'back'))} came back.` : ''}`)}">${icon('calendar', { size: 14 })}${line('year')}</div>`;
  const rows = em.states.map((r) => ({ r, name: stateName(tables, r.state) }));
  const sRows = vpSorted(rows, 'emig', ST, { name: (x) => x.name, out: (x) => x.r.year.out, inn: (x) => x.r.year.in, back: (x) => x.r.year.back }).map(({ r, name }) => vpRow(ST, { id: `e:${r.state}`,
    name: `<button type="button" class="lnk" data-open="state" data-args='${esc(JSON.stringify({ state: r.state, tab: 'population' }))}'>${esc(name)}</button>`,
    cols: [`<span class="tn tn-neg">▼ ${ppl(r.year.out)}</span>`, `<span class="tn tn-pos">▲ ${ppl(r.year.in)}</span>`, ppl(r.year.back)],
    more: `<div class="vp-kv"><span class="k">Last year</span>▼ ${ppl(r.last.out)} left · ▲ ${ppl(r.last.in)} arrived · ${ppl(r.last.back)} came back</div>` })).join('');
  const states = rows.length ? vpStrip('emig', [{ key: 'name', label: 'State', num: false }, { key: 'out', label: 'Left' }, { key: 'inn', label: 'Arrived' }, { key: 'back', label: 'Back', tip: 'Came back' }], ST) + sRows : vpEmpty(`${icon('check')}Nobody has left or arrived yet.`);
  const regRows = vpSorted(em.regions.map((r) => ({ r, ratio: home > 0 && r.there > 0 ? r.there / home : null })), 'emigreg', ST,
    { name: (x) => x.r.name, there: (x) => (x.r.there > 0 ? x.r.there : null), ratio: (x) => x.ratio, sail: (x) => (x.r.sail >= 0 ? x.r.sail : null) }).map(({ r, ratio }) => {
    // the region wages rest on the continent's Hands wage, fixed at the first month end; before it they read £0.00 (0%)
    const known = r.there > 0, pull = ratio != null && ratio > 1.15;
    return vpRow(ST, { id: `er:${r.region ?? r.id ?? r.name}`, ic: 'overseas', name: esc(r.name),
      cols: [known ? esc(money(r.there)) : `<small title="wages there are known from the first month end">${icon('timer', { size: 12 })}soon</small>`,
        ratio != null ? `<span class="tn ${pull ? 'tn-warn' : 'tn-neutral'}" title="a hand's pay there against yours">${pull ? '▲' : '·'} ${num(ratio * 100, 0)}%</span>` : '<span class="na">—</span>',
        r.sail >= 0 ? `${icon('ship', { size: 12 })}${esc(num(r.sail, 0))} wk` : '<span class="na" title="no sea route from your ports">—</span>'],
      more: `<div class="vp-kv">${known ? `A hand earns about ${esc(money(r.there))} a month there` : 'Wages there are known from the first month end'}</div>`
        + (r.push > 1 ? `<div class="vp-kv tn tn-warn">${icon('warning', { size: 13 })}hard times push people out (×${num(r.push, 1)})</div>` : '') });
  }).join('');
  const regions = vpStrip('emigreg', [{ key: 'name', label: 'Region', num: false }, { key: 'there', label: 'Pay', tip: 'What a hand earns there a month' }, { key: 'ratio', label: 'vs yours', tip: 'Their pay against yours' }, { key: 'sail', label: 'Sail', tip: 'Weeks by sea from your nearest port' }], ST) + regRows;
  const levers = `<div class="os-lev"><button type="button" data-open="laws" data-args='{"group":"movement"}'>${icon('laws')}Movement law</button> <button type="button" data-open="laws" data-args='{"group":"immigration"}'>${icon('laws')}Migration law</button> <button type="button" data-open="planner" data-args='{"type":"port"}'>${icon('ship')}Build a port</button> <button type="button" data-open="workforce">${icon('worker')}See wages</button></div>`;
  return head + vpSec(ST, 'em:states', 'Your states', 'state', '', states) + vpSec(ST, 'em:regions', 'Pay abroad', 'overseas', '', regions) + levers;
}

let el = null, ctxR = null, market = null, marketWeek = -99, noDetail = false, busy = false, emig = null, emigWeek = -99, ST = vpState('regions'), unbind = null;
const TABS = [{ id: 'regions', label: 'Regions' }, { id: 'emigration', label: 'Emigration' }];

async function fetchMarket() {
  if (!el || busy || noDetail || ctxR.store.week - marketWeek < 4) return;
  busy = true;
  try { emig = await ctxR.detail('emigration'); emigWeek = ctxR.store.week; } catch { emig = null; }
  try { market = await ctxR.detail('overseas'); marketWeek = ctxR.store.week; }
  catch { noDetail = true; market = null; }   // the worker does not answer it yet: "not yet" (no retries)
  try {   // purse ▲▼: the region's purse over the last quarter (history field osPurse, one slot per region)
    const nR = market?.regions?.length ?? 0;
    if (nR) {
      const r = await ctxR.detail('series', null, { field: 'osPurse', indices: Array.from({ length: nR }, (_, k) => k), weeks: 13 });
      market.regions.forEach((x, k) => { x.purseChg = purseChange(r?.values?.[k]); x.purseWks = Math.max(1, (r?.values?.[k] ?? []).filter((v) => Number.isFinite(v)).length - 1); });   // "▲477% a quarter" at week 2
      // each traded good's price there over the year (history osPrice, region x good)
      const gIds = ctxR.store.static?.ids?.goods ?? [], nG = gIds.length, want = [];
      market.regions.forEach((x, k) => (x.goods ?? []).forEach((g) => { const gi = gIds.indexOf(g.good); if (gi >= 0) want.push([g, k * nG + gi]); }));
      if (want.length) { const h = await ctxR.detail('series', null, { field: 'osPrice', indices: want.map((x) => x[1]), weeks: 52 }); want.forEach(([g], j) => { g.hist = h?.values?.[j] ?? null; }); }
    }
  } catch { /* no history yet */ }
  busy = false;
  draw();
}

function plateHtml(regs, tables) {
  const all = regs.flatMap((r) => r.routes), live = all.filter((x) => !x.blocked), blocked = all.length - live.length;
  const flow = live.reduce((a, x) => a + (x.flow ?? 0), 0);
  const left = emig?.on ? (emig.states ?? []).reduce((a, r) => a + (r.year?.out ?? 0), 0) : null;
  const tiles = [
    vpTile('overseas', esc(num(regs.length, 0)), 'regions', 'Overseas regions you can trade with'),
    vpTile('trade', esc(num(live.length, 0)), 'live routes', 'Live trade routes to and from the overseas regions'),
    blocked ? vpTile('barred-gate', esc(num(blocked, 0)), 'blocked', 'Routes that are blocked this week', 'warn') : '',
    left == null ? '' : vpTile('migration', `▼ ${esc(ppl(left))}`, 'left this year', 'People who emigrated from your states so far this year'),
  ].filter(Boolean);
  return vpHead({ ic: 'overseas', big: `${esc(num(flow, 0))}`, label: 'goods a week overseas', tip: 'Goods a week on your live routes to and from the overseas regions' }, tiles);
}

function draw() {
  if (!el || !ctxR.store.snap) return;
  const { store, tables } = ctxR;
  const regs = regionModel(store, tables);
  const byRegion = (rid) => (Array.isArray(market?.regions) ? market.regions.find((x) => x.id === rid) ?? null : null);
  const body = ST.tab === 'emigration' ? `<div class="os-emig">${emigrationHtml(emig, tables)}</div>`
    : regs.length ? regs.map((r) => regionCardHtml(r, byRegion(r.rid), store, tables, emig?.regions?.find((x) => x.id === r.rid || x.region === r.rid)?.sail ?? null)).join('') : vpEmpty(`${icon('info')}This map has no overseas regions.`);
  el.querySelector('.os-view').innerHTML = `${plateHtml(regs, tables)}${vpTabs(TABS, ST.tab)}${body}`;
}

export function mount(target, ctx) {
  injectCss('css-overseas', CSS); vpCss('css-vp-overseas');
  el = target; ctxR = ctx; ST = vpState('regions');
  el.innerHTML = `<section class="os" data-screen="overseas"><div class="os-head"><h2>${icon('overseas', { size: 20 })}Overseas</h2></div><div class="os-view"></div></section>`;
  for (const r of ctx.store.static?.regions ?? []) ST.shut.add(`routes:${r}`);   // routes start folded
  unbind = vpBind(el, ST, draw);
  if (ctx.store.snap) { draw(); fetchMarket(); }
}

export function update(snap, ctx) {
  if (!el) return;
  ctxR = { ...ctxR, ...ctx };
  draw();
  fetchMarket();
}

export function unmount() { unbind?.(); unbind = null; el = null; }
