// Explain entries: prices and markets (P9 s.5.2 rows price, sprice, ration, glut). Read-only.

import { line, info, ledger, idx } from './lines.js';
import { listServices } from '../../core/state.js';
import { fxRate, FX_FEE } from '../../core/trade/tariffs.js';
import { TRADE, nationOfEnd, isRegionEnd, regionOf } from '../../core/trade/traders.js';
import { bidPrice } from '../../core/trade/overseas.js';

const ECON_RULE = ['Traditional order: the crown first, then the Gentry, then the rest', 'Market: highest bidders first',
  'Mixed: staples to households first, then highest bidders', 'Planned: the plan order'];

/** endName(sim, x) -> state or overseas region id of a route end. */
export function endName(sim, x) {
  const t = sim.tables;
  return isRegionEnd(x) ? (t.overseas_regions?.rows?.[regionOf(x)]?.id ?? `region ${regionOf(x)}`) : t.states.rows[x].id;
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
    line('source', `Source price in ${endName(sim, r.src)} × exchange`, 'coin', r.srcPrice * fx,
      isRegionEnd(r.src) ? {} : { link: `price:${endName(sim, r.src)}:${goodId}` }),
    line('freight', 'Freight', 'wagon', r.freightUnit ?? 0, { link: `route:${r.key}`, modes: r.modes ? Array.from(r.modes) : [] }),
  ];
  if (srcN !== dstN) parts.push(line('fx_fee', 'Exchange fee', 'coin', (r.border ?? 0) * FX_FEE));
  if (srcN !== dstN) parts.push(line('tariff', 'Tariff', 'tax', (r.tariff ?? 0) * (r.border ?? 0),
    { link: `tariff:${sim.tables.nations.rows[dstN].id}:${goodId}` }));
  if (r.subsidy) parts.push(line('subsidy', 'Export subsidy', 'coin', -r.subsidy * r.srcPrice * fx));
  parts.push(line('margin', "Traders' margin", 'trade', TRADE.MIN_MARGIN * r.srcPrice * fx));
  return parts;
}

function priceEntry(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables;
  const s = idx(t, 'states', args[0]), g = idx(t, 'goods', args[1]);
  const i = s * w.dims.nGoods + g, price = w.markets.price[i];
  const sId = t.states.rows[s].id, gId = t.goods.rows[g].id;
  const base = { id, title: `${t.goods.rows[g].name ?? gId} in ${t.states.rows[s].name ?? sId}`, icon: `g-${gId}`, unit: 'money',
    value: price, sum: true, spark: { field: 'price', axis: 'C', index: i },
    bandBar: { lo: 0.75 * (t.goods.rows[g].basePrice ?? 1), hi: 1.3 * (t.goods.rows[g].basePrice ?? 1), at: price } };
  const into = liveRoute(w, g, (r) => r.dst === s);
  if (into) {
    const lines = ledger(price, importParts(sim, into, s),
      { key: 'above_landed', label: 'Above landed cost', labelNeg: 'Below landed cost', icon: 'scales' });
    return { ...base, form: 'importing', route: into.key, lines, links: [lines[0].link, `route:${into.key}`, lines.find((l) => l.key === 'tariff')?.link] };
  }
  const out = liveRoute(w, g, (r) => r.src === s);
  if (out) {
    const srcN = w.states.nation[s], dstN = nationOfEnd(w, out.dst);
    const back = fxRate(w, dstN, srcN);
    const dstP = isRegionEnd(out.dst) ? bidPrice(w, regionOf(out.dst), g) : w.markets.price[out.dst * w.dims.nGoods + g];
    const parts = [
      line('buyer', `Buyer's price in ${endName(sim, out.dst)} ÷ exchange`, 'coin', dstP * back,
        isRegionEnd(out.dst) ? {} : { link: `price:${endName(sim, out.dst)}:${gId}` }),
      line('freight', 'Freight', 'wagon', -(out.freightUnit ?? 0) * back, { link: `route:${out.key}` }),
    ];
    if (srcN !== dstN) parts.push(line('tariff', 'Tariff', 'tax', -(out.tariff ?? 0) * (out.border ?? 0) * back));
    parts.push(line('margin', "Traders' margin", 'trade', -TRADE.MIN_MARGIN * out.srcPrice));
    const lines = ledger(price, parts, { key: 'gap', label: 'Gap', icon: 'scales' });
    return { ...base, form: 'exporting', route: out.key, lines, links: [lines[0].link, `route:${out.key}`] };
  }
  if (w.week === 0) {   // before the first week: the start price is the whole ledger (no last week, no orders, no route costs yet)
    return { ...base, form: 'start', lines: [line('start', 'Start price', 'coin', price)],
      hint: 'No week has run yet. Trade routes are priced in the first week; then this ledger shows their lines.', links: [] };
  }
  const lines = ledger(price, [line('last', 'Last week', 'coin', w.markets.lastPrice[i])],
    { key: 'change', label: 'Change this week ▲', labelNeg: 'Change this week ▼', icon: 'trend' });
  lines.push(info('buy', 'Wanted (buy orders)', 'demand', w.markets.demand[i], { unit: 'qty' }), info('sell', 'Offered (sell orders)', 'supply', w.markets.supply[i], { unit: 'qty' }));
  return { ...base, form: 'local', hint: 'Made and used here: no freight.', lines, extraInfo: 2,
    links: [w.markets.band[i] > 0 ? `ration:${sId}:${gId}` : null] };
}

function spriceEntry(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, svc = listServices(t), nK = svc.length;
  const s = idx(t, 'states', args[0]);
  const k = /^\d+$/.test(args[1]) ? Number(args[1]) : svc.findIndex((r) => r.id === args[1]);
  if (!(k >= 0)) throw new Error(`explain: unknown service "${args[1]}"`);
  const i = s * nK + k, sv = w.services;
  const lines = ledger(sv.price[i], [line('last', 'Last week', 'coin', sv.lastPrice[i])],
    { key: 'change', label: 'Change this week ▲', labelNeg: 'Change this week ▼', icon: 'trend' });
  const floor = sv.floor ? sv.floor[i] * sv.base[i] : null;
  if (floor != null) lines.push(info('floor', 'Floor (running cost)', 'pallet', floor));
  return { id, title: `${svc[k].name ?? svc[k].id} in ${t.states.rows[s].name ?? t.states.rows[s].id}`, icon: `s-${svc[k].id}`,
    unit: 'money', value: sv.price[i], sum: true, lines, extraInfo: floor != null ? 1 : 0, spark: { field: 'sPrice', axis: 'SV', index: i },
    hint: sv.band[i] < 0 ? 'Running below cost: the carriers sell at their floor.' : undefined, links: [] };
}

function rationEntry(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables;
  const s = idx(t, 'states', args[0]), g = idx(t, 'goods', args[1]);
  const i = s * w.dims.nGoods + g, n = w.states.nation[s];
  const d = w.markets.demand[i], fill = w.markets.fill[i];
  return { id, title: `Rationing: ${t.goods.rows[g].name ?? t.goods.rows[g].id}`, icon: 'warning', unit: 'pct', value: fill, sum: false,
    lines: [info('orders', 'Orders', 'demand', d, { unit: 'qty' }), info('filled', 'Filled', 'supply', fill * d, { unit: 'qty' }),
      info('rule', ECON_RULE[w.nations.econ[n]] ?? 'Rule', 'scales', null, { word: true })],
    links: [], open: { screen: 'laws', tab: 'economic_system' }, hint: 'At the price ceiling, goods are shared out by the economic system law.' };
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

export const EXPLAIN = { price: priceEntry, sprice: spriceEntry, ration: rationEntry, glut: glutEntry };
