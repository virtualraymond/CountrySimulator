// Explain entries: prices and markets (P9 s.5.2 rows price, sprice, ration, glut). Read-only.

import { line, info, ledger, idx } from './lines.js';
import { ordersRows } from '../orders.js';
import { recipeOf } from '../../core/production.js';
import { listServices } from '../../core/state.js';
import { fxRate, FX_FEE } from '../../core/trade/tariffs.js';
import { TRADE, nationOfEnd, isRegionEnd, regionOf } from '../../core/trade/traders.js';
import { bidPrice, OVERSEAS, depthFactor, askFactor, purseFactor, yardstick } from '../../core/trade/overseas.js';
import * as CLEAR from '../../core/market/clearing.js';   // the normal cover per good (stock-based price rule, 18 Dec 2026), read defensively

const ECON_RULE = ['Traditionalism: the crown first, then the Aristocrats, then the rest', 'Laissez-Faire: highest bidders first',
  'Interventionism: staples to pops first, then highest bidders', 'Command Economy: the plan order'];

/** endName(sim, x) -> state or overseas region id of a route end. */
export function endName(sim, x) {
  const t = sim.tables;
  return isRegionEnd(x) ? (t.overseas_regions?.rows?.[regionOf(x)]?.id ?? `region ${regionOf(x)}`) : t.states.rows[x].id;
}

/** endLabel(sim, x) -> display name of a route end (state or overseas region). */
export function endLabel(sim, x) {
  const t = sim.tables;
  return isRegionEnd(x) ? (t.overseas_regions?.rows?.[regionOf(x)]?.name ?? endName(sim, x)) : (t.states.rows[x].name ?? t.states.rows[x].id);
}

/** moverLines(sim, g, s) -> info lines for the top 2 sources and top 2 buyers of good g at state s (bible s.6.3 movers). */
export function moverLines(sim, g, s) {
  const w = sim.world, gId = sim.tables.goods.rows[g].id, out = [];
  const live = (w.trade?.routes ?? []).filter((r) => r.good === g && r.flow > 0 && !r.blocked);
  const top = (test) => live.filter(test).sort((a, b) => b.flow - a.flow || String(a.key).localeCompare(String(b.key))).slice(0, 2);
  const lnk = (x) => (isRegionEnd(x) ? {} : { link: `price:${endName(sim, x)}:${gId}` });
  top((r) => r.dst === s).forEach((r, k) => out.push(info(`from${k}`, `Comes from ${endLabel(sim, r.src)} (a week)`, 'crate', r.flow, { unit: 'qty', ...lnk(r.src) })));
  top((r) => r.src === s).forEach((r, k) => out.push(info(`to${k}`, `Goes to ${endLabel(sim, r.dst)} (a week)`, 'ship', r.flow, { unit: 'qty', ...lnk(r.dst) })));
  return out;
}

/**
 * liveRoute(world, g, test) -> the largest-flow route of good g passing test (not blocked, flow > 0, priced: its costs
 * were set by a week's planFlows, so srcPrice > 0; a route seeded at the start has none before the first week, and its
 * ledger would show freight and margin 0); ties: key order.
 */
export function liveRoute(world, g, test) {
  let best = null;
  for (const r of world.trade?.routes ?? []) {
    if (r.good !== g || !(r.flow > 0) || r.blocked || !(r.srcPrice > 0) || !test(r)) continue;
    if (!best || r.flow > best.flow || (r.flow === best.flow && String(r.key) < String(best.key))) best = r;
  }
  return best;
}

/** importParts(sim, r, s) -> the importing-form ledger parts of route r into state s (dst money). */
export function importParts(sim, r, s) {
  const w = sim.world, g = r.good;
  const srcN = nationOfEnd(w, r.src), dstN = w.states.nation[s];
  const fx = fxRate(w, srcN, dstN);
  const goodId = sim.tables.goods.rows[g].id;
  const parts = [
    line('source', `Source price in ${endLabel(sim, r.src)}${Math.abs(fx - 1) > 1e-9 ? ', in our money' : ''}`, 'coin', r.srcPrice * fx,
      isRegionEnd(r.src) ? {} : { link: `price:${endName(sim, r.src)}:${goodId}` }),
    line('freight', 'Freight', 'wagon', r.freightUnit ?? 0, { link: `route:${r.key}`, modes: r.modes ? Array.from(r.modes) : [] }),
  ];
  if (srcN !== dstN) parts.push(line('fx_fee', 'Exchange fee', 'coin', (r.border ?? 0) * FX_FEE));
  if (srcN !== dstN) parts.push(line('tariff', 'Tariff', 'tax', (r.tariff ?? 0) * (r.border ?? 0),
    { link: `tariff:${sim.tables.nations.rows[dstN].id}:${goodId}` }));
  if (r.subsidy) parts.push(line('subsidy', 'Export subvention', 'coin', -r.subsidy * r.srcPrice * fx));
  if (r.expTariff) parts.push(line('exp_tariff', 'Export tariff', 'tax', r.expTariff * r.srcPrice * fx));
  if (r.impSub) parts.push(line('imp_subsidy', 'Import subvention', 'coin', -r.impSub * (r.border ?? 0)));
  parts.push(line('margin', "Traders' margin", 'trade', TRADE.MIN_MARGIN * r.srcPrice * fx));
  return parts;
}

/**
 * changeHint(lines, price, base, band) -> bible s.6.3 "What would change it": one sentence from the ledger's own lines
 * (no new model): the biggest cost on an import (freight or tariff) and its share of the price, or, for a local price,
 * where it sits against normal. Amounts are per unit in the buyer's money. band > 0: every shelf was empty (shortage);
 * band < 0: shelves hold more than twice their normal cover (glut). No floor or ceiling (stock-based prices, 18 Dec 2026).
 */
export function changeHint(lines, price, base, band, form) {
  const v = (k) => lines.find((l) => l.key === k)?.value ?? 0;
  const p = (x) => `${Math.round((x / price) * 100)}%`;
  const m = (x) => `£${x >= 10 ? x.toFixed(1) : x.toFixed(2)}`;
  if (!(price > 0)) return undefined;
  if (form === 'importing') {
    const fr = v('freight'), tf = v('tariff');
    if (tf > fr && tf > 0.05 * price) return `Your tariff adds ${m(tf)} a unit (${p(tf)} of the price): a tariff exception on this good would take it off.`;
    if (fr > 0.1 * price) return `Freight is ${m(fr)} a unit (${p(fr)} of the price): a railway or a better road on this route would cut it.`;
    return 'Most of the price is the source price: cheaper makers at the source, or your own, would bring it down.';
  }
  if (form === 'exporting') {
    const fr = -v('freight');
    if (fr > 0.1 * price) return `Freight to the buyer takes ${m(fr)} a unit (${p(fr)} of the price here): better transport would raise what your makers get.`;
    return undefined;
  }
  if (band > 0) return 'Every shelf is empty: more makers here, or an import route, would bring it down.';
  if (band < 0) return 'The shelves are overfull: an export route or more local buyers would lift it.';
  if (base > 0 && price > 1.15 * base) return 'Dear against normal: more makers here, or an import route, would bring it down.';
  if (base > 0 && price < 0.9 * base) return 'Cheap against normal: an export route or more local buyers would lift it.';
  return undefined;
}

// The order ledger includes every request. Explain the unfilled portion at the
// settled price without calling rejected bids a physical shortage.
function priceEntry(env, args, id) {
  const entry = priceLedger(env, args, id);
  const { world: w, tables: t } = env.sim, m = w.markets;
  if (!m.localWait || !w.week) return entry;
  const s = idx(t, 'states', args[0]), g = idx(t, 'goods', args[1]), i = s * w.dims.nGoods + g;
  const gap = m.localWait[i] + m.expWait[i];
  const reasons = [];
  if (gap > 1e-9) reasons.push(info('rationedQty', 'Unfilled at this price', 'warning', gap,
    { unit: 'qty', link: 'ration:' + args.join(':') }));
  if (m.budgetGap[i] > 1e-9) reasons.push(info('budgetGap', 'Beyond household budgets', 'people', m.budgetGap[i], { unit: 'qty' }));
  if (m.bidGap[i] > 1e-9) reasons.push(info('bidGap', 'Bid below the price', 'coin', m.bidGap[i], { unit: 'qty' }));
  // These are observations, not extra orders. Cargo awaiting transport has
  // already been bought at its source, and idle machines are not inventory.
  let idle = 0, capped = 0, held = 0, route;
  for (const r of w.trade?.routes ?? []) {
    if (r.dst !== s || r.good !== g || !(r.freightWait > 0)) continue;
    held += r.freightWait;
    if (!route || r.freightWait > route.freightWait) route = r;
  }
  for (const bd of w.buildings) {
    if (bd.state !== s || bd.closed || bd.mothballed || !(bd.capacity > 0)) continue;
    if (bd.idleSales > 0 && recipeOf(t, bd).outputs.some(o => o.item.kind === 'good' && o.item.idx === g)) idle++;
    if (bd.runCap < 1 && recipeOf(t, bd).runGoods.some(o => o.item.kind === 'good' && o.item.idx === g)) capped++;
  }
  if (held > 1e-9) reasons.push(info('freightWait', 'Imports delayed by freight', 'wagon', held, { unit: 'qty', link: 'route:' + route.key }));
  if (capped) reasons.push(info('budgetCap', 'Users limited by the state budget', 'coin', capped, { unit: 'qty', link: 'balance:' + t.nations.rows[w.states.nation[s]].id }));
  if (idle) reasons.push(info('idleSales', 'Makers limited by sales', 'factory', idle, { unit: 'qty' }));
  if (!reasons.length) return entry;
  // Keep reasons visible ahead of secondary information in the eight-line hover.
  entry.lines.splice(entry.lines.length - (entry.extraInfo ?? 0), 0, ...reasons);
  entry.extraInfo = (entry.extraInfo ?? 0) + reasons.length;
  if (gap <= 1e-9 && (m.bidGap[i] > 1e-9 || m.budgetGap[i] > 1e-9)) entry.hint = 'All orders at this price were filled. Lower prices could bring more buyers within reach.';
  else if (gap > 1e-9 && held > 1e-9) entry.hint = 'Check freight on the delayed route before adding more production.';
  else if (idle && gap <= 1e-9) entry.hint = 'Existing producers have room for more buyers. Check export routes before expanding.';
  return entry;
}

function priceLedger(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables;
  const s = idx(t, 'states', args[0]), g = idx(t, 'goods', args[1]);
  const i = s * w.dims.nGoods + g, price = w.markets.price[i];
  const sId = t.states.rows[s].id, gId = t.goods.rows[g].id;
  const base = { id, title: `${t.goods.rows[g].name ?? gId} in ${t.states.rows[s].name ?? sId}`, icon: `g-${gId}`, unit: 'money',
    value: price, sum: true, spark: { field: 'price', axis: 'C', index: i },
    bandBar: (() => { const lb = w.markets.base?.[i] ?? t.goods.rows[g].basePrice ?? 1;   // the state's local base (par), not the table's gold base
      return { lo: CLEAR.PRICE.FLOOR * lb, hi: CLEAR.PRICE.CEIL * lb, at: price, base: lb }; })() };
  const movers = moverLines(sim, g, s);
  // the ledger follows the larger flow: a state that re-exports most of a small import is explained as an exporter
  const into0 = liveRoute(w, g, (r) => r.dst === s), out0 = liveRoute(w, g, (r) => r.src === s);
  const into = into0 && (!out0 || into0.flow >= out0.flow) ? into0 : null;
  if (into) {
    const lines = ledger(price, importParts(sim, into, s),
      { key: 'above_landed', label: 'Above landed cost', labelNeg: 'Below landed cost', icon: 'scales' });
    lines.push(...movers);
    // bible s.6.3 "Only 70% of orders filled. Rationing: …": an importing state whose shelves are empty
    // (Kelquinsund grain, 16% fed) showed only its freight; the local form had this link, the import form did not
    const atCeil = w.markets.band[i] > 0;
    if (atCeil) lines.push(info('filled', 'Orders filled (rationing in effect)', 'warning', w.markets.fill[i], { unit: 'pct', link: `ration:${sId}:${gId}` }));
    return { ...base, form: 'importing', route: into.key, lines, extraInfo: movers.length + (atCeil ? 1 : 0), hint: changeHint(lines, price, t.goods.rows[g].basePrice ?? 1, w.markets.band[i], 'importing'), links: [lines[0].link, `route:${into.key}`, lines.find((l) => l.key === 'tariff')?.link, atCeil ? `ration:${sId}:${gId}` : null] };
  }
  const out = out0;
  if (out) {
    const srcN = w.states.nation[s], dstN = nationOfEnd(w, out.dst);
    const back = fxRate(w, dstN, srcN);
    const dstP = isRegionEnd(out.dst) ? bidPrice(w, regionOf(out.dst), g) : w.markets.price[out.dst * w.dims.nGoods + g];
    const parts = [
      line('buyer', `Buyer's price in ${endLabel(sim, out.dst)}${Math.abs(back - 1) > 1e-9 ? ', in our money' : ''}`, 'coin', dstP * back,
        isRegionEnd(out.dst) ? {} : { link: `price:${endName(sim, out.dst)}:${gId}` }),
      line('freight', 'Freight', 'wagon', -(out.freightUnit ?? 0) * back, { link: `route:${out.key}` }),
    ];
    if (srcN !== dstN) parts.push(line('tariff', 'Tariff', 'tax', -(out.tariff ?? 0) * (out.border ?? 0) * back));
    parts.push(line('margin', "Traders' margin", 'trade', -TRADE.MIN_MARGIN * out.srcPrice));
    // night 3: "Gap" said nothing; it is how far the price here sits above (or below) what exporting would fetch
    const lines = ledger(price, parts, { key: 'gap', label: 'Above export value', labelNeg: 'Below export value', icon: 'scales' });
    lines.push(...movers);
    return { ...base, form: 'exporting', route: out.key, lines, extraInfo: movers.length, hint: changeHint(lines, price, t.goods.rows[g].basePrice ?? 1, w.markets.band[i], 'exporting'), links: [lines[0].link, `route:${out.key}`, w.markets.band[i] < 0 ? `glut:${sId}:${gId}` : null] };
  }
  if (w.week === 0) {   // before the first week: the start price is the whole ledger (no last week, no orders, no route costs yet)
    return { ...base, form: 'start', lines: [line('start', 'Start price', 'coin', price)],
      hint: 'No week has run yet. Trade routes are priced in the first week; then this ledger shows their lines.', links: [] };
  }
  const lines = ledger(price, [line('last', 'Last week', 'coin', w.markets.lastPrice[i])],
    { key: 'change', label: 'Change this week ▲', labelNeg: 'Change this week ▼', icon: 'trend' });
  // the stock-based price (18 Dec 2026): the shelves in weeks of normal sales against the normal cover, then the clearing price
  // (the one price this week's trades went at) and the expected price (what every decision reads: moves half way to it each week)
  const shelf = w.stocks?.qty?.[i] ?? 0, flow = w.markets.flowAvg?.[i] ?? 0, pe = w.markets.pe?.[i] ?? price;
  const cover = CLEAR.coverOf?.(t, g) ?? CLEAR.COVER?.[gId] ?? t.goods.rows[g].cover ?? 6;
  const weeks = flow > 1e-9 ? shelf / flow : null;
  if (weeks != null) lines.push(info('shelf', `On the shelves: ${weeks.toFixed(1)} weeks of normal sales (normal cover ${cover})`, 'pallet', weeks, { unit: 'ratio' }));
  lines.push(info('clearing', 'Clearing price this week (one price for every sale)', 'coin', price, { unit: 'money' }),
    info('expected', 'Expected price (decisions read it; moves half way to the clearing price each week)', 'trend', pe, { unit: 'money' }),
    info('buy', 'Wanted (buy orders)', 'demand', w.markets.demand[i], { unit: 'qty' }), info('sell', 'On the shelves for sale', 'supply', w.markets.supply[i], { unit: 'qty' }));
  const ch = changeHint(lines, price, w.markets.base?.[i] ?? t.goods.rows[g].basePrice ?? 1, w.markets.band[i], 'local');
  const why = weeks == null ? '' : weeks < cover ? ' The shelves are thinner than normal, so sellers ask more.' : weeks > cover ? ' The shelves are fuller than normal, so sellers ask less.' : '';
  return { ...base, form: 'local', hint: `Made and used here: no freight.${why}${ch ? ` ${ch}` : ''}`, lines, extraInfo: weeks != null ? 5 : 4,
    // bible s.6.3 "Glut: 18 units a week into stores": the glut ledger was reachable from nowhere
    links: [w.markets.band[i] > 0 ? `ration:${sId}:${gId}` : w.markets.band[i] < 0 ? `glut:${sId}:${gId}` : null] };
}

function spriceEntry(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, svc = listServices(t), nK = svc.length;
  const s = idx(t, 'states', args[0]);
  const k = /^\d+$/.test(args[1]) ? Number(args[1]) : svc.findIndex((r) => r.id === args[1]);
  if (!(k >= 0)) throw new Error(`explain: unknown service "${args[1]}"`);
  const i = s * nK + k, sv = w.services;
  const lines = ledger(sv.price[i], [line('last', 'Last week', 'coin', sv.lastPrice[i])],
    { key: 'change', label: 'Change this week ▲', labelNeg: 'Change this week ▼', icon: 'trend' });
  const floor = sv.floor ? sv.floor[i] * sv.base[i] : null;   // a carrier's running cost: the lowest ask (the freight floor stays)
  lines.push(info('expected', 'Expected price (decisions read it)', 'trend', sv.pe?.[i] ?? sv.price[i], { unit: 'money' }));
  if (floor != null) lines.push(info('floor', 'Lowest ask (running cost)', 'pallet', floor));
  return { id, title: `${svc[k].name ?? svc[k].id} in ${t.states.rows[s].name ?? t.states.rows[s].id}`, icon: `s-${svc[k].id}`,
    unit: 'money', value: sv.price[i], sum: true, lines, extraInfo: floor != null ? 2 : 1, spark: { field: 'sPrice', axis: 'SV', index: i },
    hint: sv.band[i] < 0 ? 'Running below cost: the carriers sell at their running cost.' : 'Set here, not traded: carriers with spare capacity ask less, those running full ask more.', links: [] };
}

function rationEntry(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables;
  const s = idx(t, 'states', args[0]), g = idx(t, 'goods', args[1]);
  const i = s * w.dims.nGoods + g, n = w.states.nation[s];
  const d = w.markets.demand[i], fill = w.markets.fill[i];
  return { id, title: `Rationing: ${t.goods.rows[g].name ?? t.goods.rows[g].id}`, icon: 'warning', unit: 'pct', value: fill, sum: false,
    lines: [info('orders', 'Orders', 'demand', d, { unit: 'qty' }), info('filled', 'Filled', 'supply', fill * d, { unit: 'qty' }),
      info('rule', ECON_RULE[w.nations.econ[n]] ?? 'Rule', 'scales', null, { word: true })],
    links: [], open: { screen: 'laws', tab: 'economic_system' }, hint: 'When orders at this price exceed offers, the economic system law decides who gets the available goods.' };
}

function glutEntry(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables;
  const s = idx(t, 'states', args[0]), g = idx(t, 'goods', args[1]);
  const i = s * w.dims.nGoods + g;
  const sup = w.markets.supply[i], sold = Math.min(sup, w.markets.fill[i] * w.markets.demand[i]);
  const value = Math.max(0, sup - sold);
  const lines = ledger(value, [line('supply', 'Offered', 'supply', sup)], { key: 'sold', label: 'Sold', icon: 'demand' });
  return { id, title: `Unsold ${t.goods.rows[g].name ?? t.goods.rows[g].id}`, icon: 'pallet', unit: 'qty', value, sum: true, lines, links: [] };
}

/**
 * oprice:<region>:<good>  night 3, bible s.8.1 "overseas buying price ledger": the region's price for a good, in the
 * player's money (gold ÷ par). Buying side: reference × own cycle × depth (52 weeks shipped against normal, floor 0.4×)
 * × purse; selling side: reference × cycle × ask (52 weeks bought against normal, cap 1.75×). The price closes
 * STEP (1/13) of the gap to that target each week, so "now" lags the target.
 */
function opriceEntry(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, o = w.continent?.overseas;
  if (!o) throw new Error('explain oprice: overseas trade is off in this game');
  const regions = t.overseas_regions?.rows ?? [];
  const r = regions.findIndex((x) => x.id === args[0]);
  const g = t.goods.index.get(args[1]) ?? -1;
  if (r < 0 || g < 0) throw new Error(`explain oprice: unknown region or good "${args[0]}:${args[1]}"`);
  const nG = w.dims.nGoods, i = r * nG + g, side = o.side[i];
  if (!side) throw new Error(`explain oprice: ${args[0]} does not trade ${args[1]}`);
  const par = env.me >= 0 ? (w.nations.par?.[env.me] || 1) : 1, m = (x) => x / par;
  const ring = (arr) => { let s = 0; for (let k = 0; k < OVERSEAS.RING; k++) s += arr[i * OVERSEAS.RING + k]; return s; };
  const ref = o.ref[i], cyc = o.cycle[i], normal = o.normal[i];
  const lines = [info('ref', 'Reference price', 'coin', m(ref), { unit: 'money' }),
    info('cycle', 'Its own trade cycle', 'gauge', cyc, { unit: 'ratio' })];
  let target, hint = 'Its price sits at its reference times its own cycle.';
  if (side > 0) {
    const shipped = ring(o.shipped), df = depthFactor(shipped, normal);
    const Y = yardstick(w, r), pf = purseFactor(o.purse[r], Y);
    lines.push(info('depth', `Depth: shipped ${Math.round(normal > 0 ? 100 * shipped / normal : 0)}% of normal in 52 weeks (−30% per 100% over, floor 0.4×)`, 'ship', df, { unit: 'ratio' }),
      info('purse', `Purse: ${Math.round(Y > 0 ? 100 * o.purse[r] / Y : 100)}% of normal (under 50% bids fall; under 20% it barters)`, 'gold', pf, { unit: 'ratio' }));
    target = ref * cyc * df * pf;
    if (pf < 1) hint = 'Its purse is short of gold: the price recovers as your imports from it refill the purse.';
    else if (df < 1) hint = 'Aurelith shipped more than it normally takes: ship less there for a year and the price recovers.';
  } else {
    const bought = ring(o.bought), af = askFactor(bought, normal);
    lines.push(info('ask', `Demand on it: bought ${Math.round(normal > 0 ? 100 * bought / normal : 0)}% of normal in 52 weeks (+30% per 100% over, cap 1.75×)`, 'crate', af, { unit: 'ratio' }));
    target = ref * cyc * af;
    if (af > 1) hint = 'Aurelith bought more than it normally sells: buy less there for a year and its asking price falls back.';
  }
  lines.push(info('target', 'Where the price is heading', 'up-arrow', m(target), { unit: 'money' }),
    info('now', 'Price now (closes 1/13 of the gap a week)', 'coin', m(o.price[i]), { unit: 'money' }));
  const name = regions[r].name ?? regions[r].id, gname = t.goods.rows[g].name ?? t.goods.rows[g].id;
  return { id, title: `${gname}: ${name} ${side > 0 ? 'buys' : 'sells'}`, icon: 'ship', unit: 'money', value: m(o.price[i]), sum: false, lines, links: [],
    hint };
}

/** plevel:<nation> -> the national price level (bible s.6.1 "Prices 147% of 1836"; worker/snapshot.js priceLevel's rule):
 *  capital price x national wanted over base x wanted, goods only. Ledger: 1.00 at 1836 prices plus each good's push,
 *  (price - base) x wanted / sum(base x wanted); the 8 largest pushes, the rest as one line. Night 3. */
function plevelEntry(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, M = w.markets, nG = w.dims.nGoods;
  const n = idx(t, 'nations', args[0]), cs = t.states.index?.get(t.nations.rows[n]?.capital);
  if (cs === undefined || !M.base) throw new Error('explain plevel: no capital market');
  const svcG = new Set(listServices(t).map((r) => r.good).filter((g) => g >= 0)), want = new Float64Array(nG);
  for (let s = 0; s < w.dims.nStates; s++) if (w.states.nation[s] === n) for (let g = 0; g < nG; g++) want[g] += M.demand[s * nG + g];
  let a = 0, b = 0; const rows = [];
  for (let g = 0; g < nG; g++) {
    if (svcG.has(g) || !(want[g] > 0)) continue;
    const i = cs * nG + g, base = M.base[i];
    if (!(base > 0) || !(M.price[i] > 0)) continue;
    a += M.price[i] * want[g]; b += base * want[g]; rows.push([g, (M.price[i] - base) * want[g], M.price[i] / base]);
  }
  if (!(b > 0)) throw new Error('explain plevel: nothing wanted');
  rows.sort((x, y) => Math.abs(y[1]) - Math.abs(x[1]));
  const cap = t.states.rows[cs].name ?? t.states.rows[cs].id;
  const parts = [line('base', 'At normal 1836 prices', 'calendar', 1)];
  for (const [g, d, r] of rows.slice(0, 8)) parts.push(line(`g_${t.goods.rows[g].id}`, `${t.goods.rows[g].name ?? t.goods.rows[g].id} (${Math.round(r * 100)}% of normal)`, `g-${t.goods.rows[g].id}`, d / b, { link: `price:${t.states.rows[cs].id}:${t.goods.rows[g].id}` }));
  if (rows.length > 8) parts.push(line('rest', `${rows.length - 8} other goods`, 'market', rows.slice(8).reduce((x, [, d]) => x + d, 0) / b));
  return { id, title: `Price level: ${t.nations.rows[n].name ?? t.nations.rows[n].id}`, icon: 'scales', unit: 'ratio', value: a / b, sum: true,
    lines: ledger(a / b, parts, { key: 'rounding', label: 'rounding', icon: 'info' }), links: [],
    hint: `Prices at ${cap} against normal 1836 prices, each good weighted by how much your people and buildings want of it. Services are not in it.` };
}

// Saves keep state totals even when the last week's individual orders aren't available.
function marketOrders(env, [side, gid], id) {
  const { world: w, tables: t } = env.sim, sell = side === 'sell', services = listServices(t);
  const k = services.findIndex(r => r.id === gid), service = k >= 0;
  const i = service ? k : idx(t, 'goods', gid), axis = service ? services : t.goods.rows;
  const name = (service ? t.services?.rows[k] ?? t.goods.rows[services[k].good] : axis[i]).name ?? gid;
  const market = service ? w.services : w.markets, values = sell ? market.supply : market.demand;
  const states = [];
  for (let s = 0; s < w.dims.nStates; s++) if (w.states.nation[s] === env.me) {
    const q = values[s * axis.length + i];
    if (q > 0) states.push(line('state' + s, t.states.rows[s].name ?? t.states.rows[s].id, 'state', q));
  }
  const value = states.reduce((a, r) => a + r.value, 0);
  const o = ordersRows(w, t, env.orders, service ? ~i : i, env.me);
  const labels = { pops: ['Pop Needs', 'people'], sites: ['Construction sites', 'crane'], store: ['State stores', 'basket'],
    imports: ['Trade routes in', 'ship'], exports: ['Trade routes out', 'ship'], freight: ['Trade routes', 'wagon'] };
  const detailed = o.week != null && Math.abs(o[side + 'Total'] - value) <= 1e-9 * Math.max(1, value);
  const parts = detailed ? o[side].map((r, j) => {
    const [label, icon] = labels[r.kind] ?? (r.kind === 'building'
      ? [r.type === 'plots' ? 'Subsistence Farming' : t.buildings.rows.find(b => b.id === r.type)?.name ?? r.type, 'factory']
      : [{ 3: 'Owners', 4: 'State stores', 6: 'Construction sites', 7: 'Overseas buyers' }[r.holder] ?? 'Other', 'crate']);
    return line(side + j, label, icon, r.amount);
  }) : states.sort((a, b) => b.value - a.value);
  const lines = ledger(value, parts, { key: 'rounding', label: 'Rounding', icon: 'info' });
  const compare = detailed && sell && !service && Math.abs(o.normalTotal - value) >= 0.5;
  if (compare) lines.push(info('normal', 'Normal output', 'factory', o.normalTotal));
  return { id, title: name + (sell ? ' · Sell orders /wk' : ' · Buy orders /wk'), icon: sell ? 'supply' : 'demand',
    unit: 'qty', value, sum: true, lines, extraInfo: compare ? 1 : 0,
    hint: !value ? 'No orders this week.' : !detailed ? 'Weekly orders by state.' : sell
      ? 'Units offered at this week’s price, including unsold offers.' : 'Units wanted, including unfilled orders.' };
}

export const EXPLAIN = { marketorders: marketOrders, plevel: plevelEntry, price: priceEntry, sprice: spriceEntry, ration: rationEntry, glut: glutEntry, oprice: opriceEntry };
