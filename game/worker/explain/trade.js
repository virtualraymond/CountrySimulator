// Explain entries: tariffs and exchange (P9 s.5.2 rows tariff, fx) and the tariff-exception preview (s.5.3). Read-only.

import { line, info, ledger, idx } from './lines.js';
import { liveRoute, endName, endLabel } from './prices.js';
import { fxRate, FX_FEE, TARIFF_LEVELS, PROTECT_POINTS, exceptionKind, landedCost, EXPORT_SUBSIDY } from '../../core/trade/tariffs.js';
import { nationOfEnd, isRegionEnd, TRADE } from '../../core/trade/traders.js';
import { DIPLO } from '../../core/politics/consts.js';
import { CEILING } from '../../core/market/shortage.js';

function tariffEntry(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables;
  const n = idx(t, 'nations', args[0]), g = idx(t, 'goods', args[1]);
  const r = liveRoute(w, g, (x) => x.dst >= 0 && w.states.nation[x.dst] === n && nationOfEnd(w, x.src) !== n);
  const level = TARIFF_LEVELS[w.nations.tariffLevel?.[n] ?? 0] ?? 0;
  const exc = exceptionKind(w, t, n, g);
  const lines = [info('level', 'National tariff law', 'tax', level, { unit: 'pct' })];
  if (exc) lines.push(info('exception', `Exception: ${exc}`, exc === 'protect' ? 'shield' : exc === 'embargo' ? 'barred-gate' : 'push-arrow', exc === 'protect' ? PROTECT_POINTS : null, { unit: 'pct' }));
  if (r) {
    lines.push(info('rate', 'Rate on this route (agreements, tariff wars included)', 'tax', r.tariff ?? 0, { unit: 'pct' }));
    lines.push(info('border', 'Border value (source + freight before the border)', 'coin', r.border ?? 0, { unit: 'money' }));
  }
  return { id, title: `Tariff on ${t.goods.rows[g].name ?? t.goods.rows[g].id}`, icon: 'tax', unit: 'money',
    value: r ? (r.tariff ?? 0) * (r.border ?? 0) : null, sum: false, lines,
    hint: r ? `Largest route in: from ${endLabel(sim, r.src)}.` : 'No goods come in by a live route this week.',
    links: r ? [`route:${r.key}`] : [] };
}

function fxEntry(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables;
  const n = idx(t, 'nations', args[0]), m = idx(t, 'nations', args[1]);
  const par = w.nations.par;
  return { id, title: `Exchange ${t.nations.rows[n].name ?? t.nations.rows[n].id} → ${t.nations.rows[m].name ?? t.nations.rows[m].id}`, icon: 'coin', unit: 'ratio',
    value: fxRate(w, n, m), sum: false,
    lines: [info('par_n', `Par of ${t.nations.rows[n].id} (gold per unit)`, 'gold', par?.[n] ?? 1),
      info('par_m', `Par of ${t.nations.rows[m].id} (gold per unit)`, 'gold', par?.[m] ?? 1),
      info('fee', 'Exchange fee on each conversion', 'coin', FX_FEE, { unit: 'pct' })], links: [] };
}

/** Preview: tariff exception (s.5.3): landed cost now vs with the new rate on the largest route into the nation. */
/**
 * warRisk(w, n, g) -> partners that sell more than WAR_SHARE (10%) of all their exports to n in good g and are not at war
 * with n yet: protecting g starts a tariff war with each (core/politics/diplomacy.js detectWars, same test; bible s.7
 * "tariff-war risk").
 */
export function warRisk(w, n, g) {
  const nN = w.dims.nNations, nG = w.dims.nGoods, Y = w.trade?.book?.year;
  if (!Y) return [];
  const book = (imp, exp, k) => Y[(imp * nN + exp) * nG + k] ?? 0;
  const out = [];
  for (let b = 0; b < nN; b++) {
    if (b === n || (w.diplo?.wars ?? []).some((x) => (x.a === n && x.b === b) || (x.a === b && x.b === n))) continue;
    let all = 0;
    for (let k = 0; k < nG; k++) for (let m = 0; m < nN; m++) if (m !== b) all += book(m, b, k);
    const toMe = book(n, b, g);
    if (all > 0 && toMe > DIPLO.WAR_SHARE * all) out.push({ b, share: toMe / all });
  }
  return out.sort((x, y) => y.share - x.share);
}

function previewException(env, { nation, good, kind }) {
  const { sim } = env, w = sim.world, t = sim.tables;
  const n = idx(t, 'nations', nation), g = idx(t, 'goods', good);
  const risk = kind === 'protect' && n >= 0 && g >= 0 ? warRisk(w, n, g) : [];
  const riskHint = risk.length ? ` Tariff war: ${risk.map((r) => `${t.nations.rows[r.b].name ?? t.nations.rows[r.b].id} sells ${Math.round(100 * r.share)}% of its exports to you in ${t.goods.rows[g].name ?? t.goods.rows[g].id}`).join('; ')}, so retaliation is certain.`
    : kind === 'protect' ? ' No partner sells over 10% of its exports to you in this good: no tariff war.' : '';
  // night 3: the preview was the protect sum for all three kinds ("Embargo: landed cost with the exception £3.31 = now;
  // Home price ▲ up to £0.00"). Subsidise looks at the largest route OUT (it pays 10% of export value); embargo at the
  // flow the route in carries; protect keeps the landed-cost sum, with the room left for the home price said in words.
  if (kind === 'subsidise') {
    const o = liveRoute(w, g, (x) => x.src >= 0 && w.states.nation[x.src] === n && nationOfEnd(w, x.dst) !== n);
    if (!o) return { title: 'Export subsidy', icon: 'push-arrow', lines: [], hint: 'Nothing goes out by a live route yet: the subsidy pays only on exports.' };
    const flow = o.flow ?? 0, val = flow * (o.srcPrice ?? 0);
    return { title: 'Export subsidy', icon: 'push-arrow', lines: [
      info('flow_out', 'Exports by the largest route out, a week', 'trade', flow, { unit: 'qty' }),
      info('src_price', 'Price at home', 'coin', o.srcPrice ?? 0, { unit: 'money' }),
      info('cost', `Treasury pays ${Math.round(100 * EXPORT_SUBSIDY)}% of that, a week (more as exports grow)`, 'treasury', EXPORT_SUBSIDY * val, { unit: 'money' }),
    ], hint: 'Paid from the treasury each week, outside the budget lines (Budget: "Also paid this week").' };
  }
  const r = liveRoute(w, g, (x) => x.dst >= 0 && w.states.nation[x.dst] === n && nationOfEnd(w, x.src) !== n);
  if (!r) return { title: 'Tariff exception', icon: 'shield', lines: [], hint: `No goods come in by a live route: no first-order change.${riskHint}` };
  if (kind === 'embargo') {
    const price = w.markets.price[r.dst * w.dims.nGoods + g];
    let inAll = 0, nIn = 0;   // every live route across the border into this nation stops, not only the largest
    for (const x of w.trade?.routes ?? []) if (x.good === g && x.flow > 0 && !x.blocked && x.dst >= 0 && w.states.nation[x.dst] === n && nationOfEnd(w, x.src) !== n) { inAll += x.flow; nIn++; }
    return { title: 'Embargo', icon: 'barred-gate', lines: [
      info('flow_in', `Imports across the border, a week (${nIn} route${nIn === 1 ? '' : 's'}: all stop)`, 'trade', inAll, { unit: 'qty' }),
      info('price_here', 'Price there today', 'coin', price, { unit: 'money' }),
    ], hint: `Embargo: every route of this good across your border stops. Less supply at home: the price rises until home makers or other goods fill the gap.${riskHint}` };
  }
  const srcN = nationOfEnd(w, r.src), fx = fxRate(w, srcN, n);
  const before = Math.max(0, (r.border ?? 0) * (1 - FX_FEE) / fx - r.srcPrice);   // freight before the border, source money
  const after = (r.freightUnit ?? 0) - before * fx;
  const add = kind === 'protect' ? PROTECT_POINTS : 0;
  const now = landedCost({ srcPrice: r.srcPrice, freight: { before, after }, rateSrcToDst: fx, tariff: r.tariff ?? 0, minMargin: TRADE.MIN_MARGIN });
  const then = landedCost({ srcPrice: r.srcPrice, freight: { before, after }, rateSrcToDst: fx, tariff: (r.tariff ?? 0) + add, minMargin: TRADE.MIN_MARGIN });
  const price = w.markets.price[r.dst * w.dims.nGoods + g];
  return { title: 'Tariff exception', icon: 'shield', lines: [
    line('landed_now', 'Landed cost now', 'coin', now.landed),
    line('landed_then', 'Landed cost with the exception', 'coin', then.landed),
    then.landed > price ? info('home', 'Room for the home price to rise', 'coin', then.landed - price)
      : info('home', "Landed cost stays below today's price: no rise from this route", 'coin', null, { word: true }),
  ], hint: ((kind === 'embargo' ? 'Embargo: the route stops.' : '') + riskHint).trim() || undefined };
}

/**
 * route:<key> (P10 final check: the price ledgers' freight line and the tariff entry link here; the drawer had no entry
 * for it, "unknown entry kind route"). Read-only facts of the route record (the 'route' detail has the whole record):
 * flow and its target, source price, freight per unit (with its modes), tariff, traders' margin, landed cost.
 */
function routeEntry(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables, key = args.join(':');
  const r = (w.trade?.routes ?? []).find((x) => String(x.key) === key);
  if (!r) return { id, title: 'Trade route', icon: 'trade', unit: 'money', value: null, sum: false, lines: [],
    hint: 'This route is no longer traded.', links: [] };
  const g = t.goods.rows[r.good], src = endName(sim, r.src), dst = endName(sim, r.dst);
  const srcL = endLabel(sim, r.src), dstL = endLabel(sim, r.dst);   // night 3: names for the reader, ids for the links
  const lines = [
    info('flow', 'Flow a week', 'trade', r.flow ?? 0, { unit: 'qty' }),
    info('target', 'Flow the traders aim for', 'trade', r.target ?? 0, { unit: 'qty' }),
    info('source', `Source price in ${srcL}`, 'coin', r.srcPrice ?? 0, { unit: 'money' }),
    info('freight', 'Freight a unit', 'wagon', r.freightUnit ?? 0, { unit: 'money', modes: r.modes ? Array.from(r.modes) : [] }),
    info('tariff', 'Tariff rate', 'tax', r.tariff ?? 0, { unit: 'pct' }),
    info('margin', "Buyer's price less landed cost, a unit", 'trade', r.margin ?? 0, { unit: 'money' }),
    info('landed', 'Landed cost a unit', 'coin', r.landed ?? 0, { unit: 'money' }),
  ];
  return { id, title: `${g.name ?? g.id}: ${srcL} → ${dstL}`, icon: 'trade', unit: 'qty', value: r.flow ?? 0, sum: false, lines,   // night 3: the headline is the flow a week (it was freight a unit, which is a line below)
    // night 3: Dorgaror → Kelquinsund grain sat at 5 a week while Kelquinsund starved: the buyer's price is capped at
    // 1.75× base, under the landed cost, so each unit loses money and the traders keep the floor flow only
    hint: r.blocked ? 'Blocked this week.' : (r.margin ?? 0) < 0 ? (() => {
      const buyer = (r.landed ?? 0) + r.margin, nn = typeof r.nation === 'number' ? r.nation : t.nations.rows.findIndex((x) => x.id === r.nation);
      const cap = CEILING * (g.basePrice ?? 0) / ((nn >= 0 ? w.nations.par?.[nn] : 0) || 1);
      return `The buyer pays ${buyer.toFixed(2)}, ${Math.abs(r.margin).toFixed(2)} less than the landed cost, so the traders keep only the smallest flow (${TRADE.NEW_FLOW} a week).`
        + (cap > 0 && buyer >= cap * 0.99 ? ` That price is the ceiling (${CEILING}× base) and cannot rise further: only cheaper freight (better roads, a railway) lets this route grow.` : ' Cheaper freight (better roads, a railway) would let it grow.');
    })() : (() => {   // night 3: Elelard → Kelquinsund grain earned +0.04 a unit and still sat at 5: freight fill 69%, capped at the carry
      const fills = Array.from(r.fill ?? []).filter(Number.isFinite), lo = fills.length ? Math.min(...fills) : 1;
      return r.carry != null && (r.target ?? 0) <= r.carry * (1 + 1e-9) && lo < 0.99
        ? `Freight is short: the haulage asked for was only ${Math.round(lo * 100)}% filled, so the traders cap this route at what freight carried (${(+r.carry).toFixed(r.carry < 10 ? 2 : 0)} a week). More wagon yards or ports, or a railway, lift it.`
        : undefined; })(),
    links: [isRegionEnd(r.src) ? null : `price:${src}:${g.id}`, isRegionEnd(r.dst) ? null : `price:${dst}:${g.id}`] };
}

export const EXPLAIN = { tariff: tariffEntry, fx: fxEntry, route: routeEntry };
export const PREVIEWS = { tariffException: previewException };
void ledger;
