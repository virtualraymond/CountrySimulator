// Explain entries: tariffs and exchange (P9 s.5.2 rows tariff, fx) and the tariff-exception preview (s.5.3). Read-only.

import { line, info, ledger, idx } from './lines.js';
import { liveRoute, endName } from './prices.js';
import { fxRate, FX_FEE, TARIFF_LEVELS, PROTECT_POINTS, exceptionKind, landedCost } from '../../core/trade/tariffs.js';
import { nationOfEnd, isRegionEnd, TRADE } from '../../core/trade/traders.js';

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
    hint: r ? `Largest route in: from ${endName(sim, r.src)}.` : 'No goods come in by a live route this week.',
    links: r ? [`route:${r.key}`] : [] };
}

function fxEntry(env, args, id) {
  const { sim } = env, w = sim.world, t = sim.tables;
  const n = idx(t, 'nations', args[0]), m = idx(t, 'nations', args[1]);
  const par = w.nations.par;
  return { id, title: `Exchange ${t.nations.rows[n].id} → ${t.nations.rows[m].id}`, icon: 'coin', unit: 'ratio',
    value: fxRate(w, n, m), sum: false,
    lines: [info('par_n', `Par of ${t.nations.rows[n].id} (gold per unit)`, 'gold', par?.[n] ?? 1),
      info('par_m', `Par of ${t.nations.rows[m].id} (gold per unit)`, 'gold', par?.[m] ?? 1),
      info('fee', 'Exchange fee on each conversion', 'coin', FX_FEE, { unit: 'pct' })], links: [] };
}

/** Preview: tariff exception (s.5.3): landed cost now vs with the new rate on the largest route into the nation. */
function previewException(env, { nation, good, kind }) {
  const { sim } = env, w = sim.world, t = sim.tables;
  const n = idx(t, 'nations', nation), g = idx(t, 'goods', good);
  const r = liveRoute(w, g, (x) => x.dst >= 0 && w.states.nation[x.dst] === n && nationOfEnd(w, x.src) !== n);
  if (!r) return { title: 'Tariff exception', icon: 'shield', lines: [], hint: 'No goods come in by a live route: no first-order change.' };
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
    info('home', 'Home price ▲ up to', 'coin', Math.max(0, then.landed - price)),
  ], hint: kind === 'embargo' ? 'Embargo: the route stops.' : undefined };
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
  const lines = [
    info('flow', 'Flow a week', 'trade', r.flow ?? 0, { unit: 'qty' }),
    info('target', 'Flow the traders aim for', 'trade', r.target ?? 0, { unit: 'qty' }),
    info('source', `Source price in ${src}`, 'coin', r.srcPrice ?? 0, { unit: 'money' }),
    info('freight', 'Freight a unit', 'wagon', r.freightUnit ?? 0, { unit: 'money', modes: r.modes ? Array.from(r.modes) : [] }),
    info('tariff', 'Tariff rate', 'tax', r.tariff ?? 0, { unit: 'pct' }),
    info('margin', "Buyer's price less landed cost, a unit", 'trade', r.margin ?? 0, { unit: 'money' }),
    info('landed', 'Landed cost a unit', 'coin', r.landed ?? 0, { unit: 'money' }),
  ];
  return { id, title: `${g.name ?? g.id}: ${src} → ${dst}`, icon: 'trade', unit: 'money', value: r.freightUnit ?? 0, sum: false, lines,
    hint: r.blocked ? 'Blocked this week.' : undefined,
    links: [isRegionEnd(r.src) ? null : `price:${src}:${g.id}`, isRegionEnd(r.dst) ? null : `price:${dst}:${g.id}`] };
}

export const EXPLAIN = { tariff: tariffEntry, fx: fxEntry, route: routeEntry };
export const PREVIEWS = { tariffException: previewException };
void ledger;
