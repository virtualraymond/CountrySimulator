// Overseas (P9 U6; specs/P9-screens.md s.8 T7): one card per overseas region (table order): what it buys and sells
// (static table labels), the live routes to and from it (snapshot trade section), and its market (price, normal,
// purse, glut, appetite) from `detail overseas` when the worker answers it; until then that block says "not yet"
// (R8). Demand (appetite) > 100% ⇒ --warn + "sagging". Emigration panel: detail 'emigration' (bible s.8.2), emigrationHtml. Buy-abroad actions: owed (none here).
//
// Pure parts (Node-testable): regionModel(store, tables), regionCardHtml(region, market), appetiteChip(x).

import { esc } from '../kit/html.js';
import { icon } from '../kit/icons.js';
import { value, notYet, chip, goodChip } from '../kit/chips.js';
import { pct, num, money } from '../kit/fmt.js';
import { table } from '../kit/table.js';
import { spark } from '../kit/spark.js';
import { goodName, stateName, nationName } from '../kit/pricetip.js';

export const id = 'overseas';

/** appetiteChip(x) -> > 100% ⇒ warn + "sagging" (T7); else neutral with the share. */
export function appetiteChip(x) {
  if (x === undefined) return notYet();
  if (x === null || !Number.isFinite(x)) return `<span class="num" title="it buys nothing from Aurelith yet">${icon('basket')}—</span>`;
  if (x > 1) return chip('warn', `${pct(x)} of normal trade: price sagging`, { icon: 'warning' });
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

/** regionCardHtml(region, market, store, tables, sail) -> one card. market = this region's part of `detail overseas` or null; sail = weeks from your nearest port (-1 none). */
export function regionCardHtml(reg, market, store, tables, sail = null) {
  const ids = store.static?.ids ?? {};
  const list = (gs, ic) => (gs.length ? gs.map((g) => goodChip(g, goodName(tables, g))).join(' ') : `<span>${icon(ic)}none</span>`);
  let mk;
  if (!market) mk = `<p>${notYet('overseas market')}</p>`;
  else {
    mk = `<div class="os-kv">${icon('coin')}<span>Spending power</span>${value(market.purse, 'money', { icon: 'gold' })}${market.normalPurse > 0 ? ` <small>of normal ${esc(money(market.normalPurse))} (${esc(pct(market.purse / market.normalPurse))})</small>` : ''}${purseChgHtml(market.purseChg, market.purseWks)}</div>`
      + (() => { const md = regionMood(market.purse, market.normalPurse); return md ? `<div class="os-kv">${icon('trend')}<span>Trade there</span>${chip(md.tone, md.word, { icon: md.icon })}</div>` : ''; })()
      + (market.ports?.length ? portsHtml(market.ports, tables) : sail != null ? `<div class="os-kv">${icon('ship')}<span>Sea time</span>${sail >= 0 ? `${esc(num(sail, 0))} weeks from your nearest port` : 'no sea route from your ports'}</div>` : '')
      + `<div class="os-kv">${icon('basket')}<span>Demand</span>${appetiteChip(market.appetite)}</div>`
      + (() => { const gl = market.goods ?? [], noHist = gl.every((g) => (g.hist?.filter(Number.isFinite).length ?? 0) <= 1), allNormal = gl.every((g) => g.share == null || Math.abs(g.share - 1) < 0.005);
        const hide = new Set([...(noHist ? ['t'] : []), ...(allNormal ? ['v'] : [])]); return table({ sortId: 'os-goods', cols: [{ key: 'g', sort: true, label: 'Good', icon: 'market' }, { key: 's', sort: true, label: 'Buys / Sells', icon: 'trade' }, { key: 'p', sort: true, label: 'Price', icon: 'coin', num: true },
        { key: 'n', sort: true, label: 'Normal', icon: 'scales', num: true }, { key: 't', label: 'Price over a year', icon: 'trend', title: 'its price there, week by week' }, { key: 'v', sort: true, label: 'Trade vs normal', icon: 'crate', num: true, title: 'what Aurelith shipped to it (or bought from it) over the last 52 weeks ÷ its normal yearly trade. The window starts full at the normal pace in 1836, so in the first year this includes the weeks before the game began. Over 100%: its buying price sags' }
      ].filter((c) => !hide.has(c.key)),
      rows: gl.map((g) => {
        const d = g.normal > 0 ? g.price / g.normal - 1 : null;
        return { key: g.good, cells: { g: goodChip(g.good, goodName(tables, g.good)),
          s: g.side === 'buys' ? `${icon('ship')}buys` : `${icon('crate')}sells`,
          p: `${value(g.price, 'money', { icon: null, explain: `oprice:${reg.rid}:${g.good}` })}${d != null && Math.abs(d) >= 0.01 ? ` <small class="tn ${(d > 0) === (g.side === 'buys') ? 'tn-pos' : 'tn-neg'}" title="${esc(g.side === 'buys' ? 'what it pays for this good against normal: higher is better for your exporters' : 'what it asks for this good against normal: lower is better for your importers')}">${d > 0 ? '▲' : '▼'}${esc(pct(Math.abs(d)))}</small>` : ''}${g.status === 'glut' ? ` ${chip('info', 'glut', { icon: 'pallet', title: 'more shipped to it than it normally buys' })}` : g.status === 'thin' ? ` ${chip('warn', 'short of gold', { icon: 'gold', title: 'its purse is under half of normal: it bids less' })}` : g.status === 'barter' ? ` ${chip('neg', 'barter', { icon: 'gold', title: 'its purse is nearly empty: it stops buying for gold' })}` : ''}`,
          n: value(g.normal, 'money', { icon: null }),
          t: (g.hist?.filter(Number.isFinite).length ?? 0) > 1 ? spark(g.hist, { width: 90, height: 18, label: `${goodName(tables, g.good)} price in ${reg.name}` }) : `<small class="tn tn-neutral">${icon('timer')}gathering</small>`,
          v: g.share == null ? '' : value(g.share, 'pct', { icon: null }) } };
      }), empty: 'It trades nothing with Aurelith' }); })()
  }
  // one line per good (total a week, number of traders) unfolding to the traders
  const byGood = new Map();
  for (const x of reg.routes) { const k = `${x.good}:${x.out ? 'o' : 'i'}`; if (!byGood.has(k)) byGood.set(k, []); byGood.get(k).push(x); }
  const routeLine = (list) => {
    const x0 = list[0], total = list.reduce((a, x) => a + (x.blocked ? 0 : (x.flow ?? 0)), 0), traders = new Set(list.map((x) => x.nation ?? x.key)).size;
    const dir = x0.out ? `${icon('ship')}<b class="ar">▶</b> sold there` : `${icon('ship')}<b class="ar">◀</b> bought there`;
    const one = (x) => `<div class="os-tr">${icon('flag')}${x.nation != null ? esc(nationName(tables, ids.nations?.[x.nation])) : 'trader'} · ${icon('state')}${esc(stateName(tables, ids.states?.[x.state]))} · `
      + `${x.blocked ? chip('neg', 'blocked', { icon: 'barred-gate' }) : value(x.flow, 'qty', { icon: 'crate', explain: x.key != null ? `route:${x.key}` : null })} a week</div>`;
    return `<details class="os-rt"><summary>${goodChip(x0.good, goodName(tables, x0.good))} ${dir} · ${value(total, 'qty', { icon: 'crate' })} a week · <small>${num(traders, 0)} trader${traders === 1 ? '' : 's'}</small></summary>${list.slice(0, 8).map(one).join('')}</details>`;
  };
  const routes = byGood.size ? [...byGood.values()].sort((a, b) => b.reduce((s2, x) => s2 + (x.flow ?? 0), 0) - a.reduce((s2, x) => s2 + (x.flow ?? 0), 0)).map(routeLine).join('') : `<p><small>No live routes</small></p>`;
  return `<article class="os-card" data-region="${esc(reg.rid)}"><h3>${icon('overseas')}${esc(reg.name)}</h3>`
    + (market ? '' : `<div class="os-kv">${icon('basket')}<span>Buys</span><span>${list(reg.buys, 'basket')}</span></div>`
      + `<div class="os-kv">${icon('crate')}<span>Sells</span><span>${list(reg.sells, 'crate')}</span></div>`)
    + `<h4>${icon('scales')}Market there</h4>${mk}<h4>${icon('trade')}Live routes</h4>${routes}</article>`;
}

// ---------------------------------------------------------------- browser part

const CSS = `
.os-head h2 { margin: 0 0 10px; font-size: 18px; display: flex; gap: 8px; align-items: center; }
.os-grid { display: grid; grid-template-columns: 1fr; gap: 12px; align-items: start; }   /* each region card holds a ~700px goods table */
.os-card, .os-block { background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; overflow-x: auto; }
.os-card h3, .os-block h3 { margin: 0 0 6px; font-size: 15px; display: flex; gap: 6px; align-items: center; }
.os-card h4 { margin: 8px 0 3px; font-size: 12.5px; color: var(--dim); display: flex; gap: 4px; align-items: center; }
.os-kv { display: flex; gap: 6px; align-items: center; padding: 2px 0; flex-wrap: wrap; } .os-kv > span:first-of-type { min-width: 60px; color: var(--dim); }
.os-block { margin-top: 12px; }
.os-rt { padding: 2px 0; } .os-rt summary { cursor: pointer; } .os-tr { padding: 1px 0 1px 22px; font-size: 12.5px; }
.os-card table th, .os-card table td { padding-left: 4px; padding-right: 4px; }
`;
function injectCss(key, css) {
  if (typeof document === 'undefined' || document.getElementById(key)) return;
  const st = document.createElement('style'); st.id = key; st.textContent = css; document.head.append(st);
}

/**
 * emigrationHtml(em, tables) -> bible s.8.2 Emigration panel (pure): leavers ▼, arrivals ▲ and returns per state this
 * year and last (people), what a hand earns in each region against at home (local money a month), push and sail weeks;
 * levers: the Movement and Immigration laws, ports (planner). Population counts are thousands (×1000 shown as people).
 */
export function emigrationHtml(em, tables) {
  if (!em) return `<p>${notYet('emigration')}</p>`;
  if (!em.on) return `<p>${icon('info')}The population model is off on this map, so nobody emigrates.</p>`;
  const ppl = (x) => num(Math.round((x ?? 0) * 1000), 0);
  const tot = (k, f) => em.states.reduce((a, r) => a + (r[k]?.[f] ?? 0), 0);
  const line = (k) => `<b class="tn tn-neg">▼ ${ppl(tot(k, 'out'))}</b> people left · <b class="tn tn-pos">▲ ${ppl(tot(k, 'in'))}</b> arrived · ${ppl(tot(k, 'back'))} came back`;
  const hasLast = tot('last', 'out') + tot('last', 'in') + tot('last', 'back') > 0;   // nothing before the first January
  const head = `<p>${icon('calendar')}This year so far: ${line('year')}.${hasLast ? ` Last year: ${line('last')}.` : ''}</p>`;
  const rows = em.states.map((r) => ({ key: r.state, cells: {
    s: `<button type="button" class="lnk" data-open="state" data-args='${esc(JSON.stringify({ state: r.state, tab: 'people' }))}'>${esc(stateName(tables, r.state))}</button>`,
    out: `<span class="tn tn-neg">▼ ${ppl(r.year.out)}</span>`, inn: `<span class="tn tn-pos">▲ ${ppl(r.year.in)}</span>`, back: ppl(r.year.back),
    lout: ppl(r.last.out) } }));
  const st = rows.length ? table({ sortId: 'os-emig', cols: [{ key: 's', sort: true, label: 'State', icon: 'state' }, { key: 'out', sort: true, label: 'Left', num: true }, { key: 'inn', sort: true, label: 'Arrived', num: true },
    { key: 'back', sort: true, label: 'Came back', num: true }, ...(hasLast ? [{ key: 'lout', sort: true, label: 'Left last year', num: true }] : [])], rows, caption: 'Your states this year' }) : `<p>${icon('check')}Nobody has left or arrived yet.</p>`;
  const home = em.homeMonth;
  const reg = em.regions.map((r) => {
    // night 3: the region wages rest on the continent's Hands wage, fixed at the first month end; before it they read £0.00 (0%)
    if (!(r.there > 0)) return `<li>${icon('overseas', { size: 14 })}<b>${esc(r.name)}</b>: wages there are known from the first month end${r.sail >= 0 ? ` · ${esc(num(r.sail, 0))} weeks' sail from your nearest port` : ''}</li>`;
    const ratio = home > 0 ? r.there / home : null, pull = ratio != null && ratio > 1.15;
    return `<li>${icon('overseas', { size: 14 })}<b>${esc(r.name)}</b>: a hand earns about ${esc(money(r.there))} a month there${ratio != null ? ` (<span class="tn ${pull ? 'tn-warn' : 'tn-neutral'}">${num(ratio * 100, 0)}% of yours</span>)` : ''}`
      + `${r.sail >= 0 ? ` · ${num(r.sail, 0)} weeks' sail from your nearest port` : ' · no sea route from your ports'}${r.push > 1 ? ` · <span class="tn tn-warn">hard times push people out (×${num(r.push, 1)})</span>` : ''}</li>`;
  }).join('');
  const why = home > 0 ? `<p>${icon('worker')}Your laborers earn about <b>${esc(money(home))}</b> a month. People leave for regions that pay clearly more, if a port near them has berths; higher wages at home, or the Movement law, keep them.</p>` : '';
  const levers = `<p class="os-lev">${icon('laws')}<button type="button" data-open="laws" data-args='{"group":"movement"}'>Open Movement law</button> <button type="button" data-open="laws" data-args='{"group":"immigration"}'>Open Migration law</button> <button type="button" data-open="planner" data-args='{"type":"port"}'>${icon('ship')}Build a port</button> <button type="button" data-open="workforce">${icon('worker')}See wages</button></p>`;
  return head + st + why + `<ul class="os-reg">${reg}</ul>` + levers;
}

let el = null, ctxR = null, market = null, marketWeek = -99, noDetail = false, busy = false, emig = null, emigWeek = -99;

async function fetchMarket() {
  if (!el || busy || noDetail || ctxR.store.week - marketWeek < 4) return;
  busy = true;
  try { emig = await ctxR.detail('emigration'); emigWeek = ctxR.store.week; } catch { emig = null; }
  try { market = await ctxR.detail('overseas'); marketWeek = ctxR.store.week; }
  catch { noDetail = true; market = null; }   // the worker does not answer it yet: "not yet" (no retries)
  try {   // bible s.8.1 purse ▲▼: the region's purse over the last quarter (history field osPurse, one slot per region)
    const nR = market?.regions?.length ?? 0;
    if (nR) {
      const r = await ctxR.detail('series', null, { field: 'osPurse', indices: Array.from({ length: nR }, (_, k) => k), weeks: 13 });
      market.regions.forEach((x, k) => { x.purseChg = purseChange(r?.values?.[k]); x.purseWks = Math.max(1, (r?.values?.[k] ?? []).filter((v) => Number.isFinite(v)).length - 1); });   // night 3: "▲477% a quarter" at week 2
      // night 3: each traded good's price there over the year (history osPrice, region x good)
      const gIds = ctxR.store.static?.ids?.goods ?? [], nG = gIds.length, want = [];
      market.regions.forEach((x, k) => (x.goods ?? []).forEach((g) => { const gi = gIds.indexOf(g.good); if (gi >= 0) want.push([g, k * nG + gi]); }));
      if (want.length) { const h = await ctxR.detail('series', null, { field: 'osPrice', indices: want.map((x) => x[1]), weeks: 52 }); want.forEach(([g], j) => { g.hist = h?.values?.[j] ?? null; }); }
    }
  } catch { /* no history yet */ }
  busy = false;
  draw();
}

function draw() {
  if (!el || !ctxR.store.snap) return;
  const { store, tables } = ctxR;
  const regs = regionModel(store, tables);
  const byRegion = (rid) => (Array.isArray(market?.regions) ? market.regions.find((x) => x.id === rid) ?? null : null);
  const eb = el.querySelector('.os-emig'); if (eb) eb.innerHTML = emigrationHtml(emig, tables);
  el.querySelector('.os-grid').innerHTML = regs.length ? regs.map((r) => regionCardHtml(r, byRegion(r.rid), store, tables, emig?.regions?.find((x) => x.id === r.rid || x.region === r.rid)?.sail ?? null)).join('') : `<p>${icon('info')}This map has no overseas regions.</p>`;
}

export function mount(target, ctx) {
  injectCss('css-overseas', CSS);
  el = target; ctxR = ctx;
  el.innerHTML = `<section class="os" data-screen="overseas"><div class="os-head"><h2>${icon('overseas', { size: 20 })}Overseas</h2></div>
    <div class="os-grid"></div>
    <div class="os-block"><h3>${icon('migration')}Emigration</h3><div class="os-emig"><p>${notYet('emigration')}</p></div></div></section>`;
  if (ctx.store.snap) { draw(); fetchMarket(); }
}

export function update(snap, ctx) {
  if (!el) return;
  ctxR = { ...ctxR, ...ctx };
  draw();
  fetchMarket();
}

export function unmount() { el = null; }
