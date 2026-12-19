// Who placed the orders in your market (Good page "Sold by" / "Bought by"; design ai-and-ui.md: every number adds up).
// The worker passes ordersTally(...).observe to runWeek; clearing calls observe.book after each good's book is recorded
// (core/market/clearing.js clearGood). Read-only: it copies quantities out of the book, it changes nothing.
// The 'orders' detail reads the tally of the last week: every buy order and every sell order (the seller's normal weekly
// output, as markets.sellOrd) of the player's states, one row per placer, so the rows add up to the column totals.

import { HOLDER } from '../core/money.js';

/** ordersTally(getMe) -> { observe: { book }, last() }: per good index g, this week's orders in the nation getMe()'s states. */
export function ordersTally(getMe) {
  let week = null, by = new Map();
  const book = (ctx, b) => {
    if (b.isService) return;
    const w = ctx.world, s = b.state, g = b.item;
    if (w.states.nation[s] !== getMe()) return;
    if (w.week !== week) { week = w.week; by = new Map(); }
    let e = by.get(g);
    if (!e) by.set(g, e = { buy: new Map(), sell: new Map() });
    const nP = ctx.tables.professions?.rows?.length || 1;
    const put = (m, k, q) => { if (q > 0) m.set(k, (m.get(k) ?? 0) + q); };
    for (let i = 0; i < b.nBuy; i++) {
      const t = b.bType[i], id = b.bId[i], q = b.bQty[i];
      if (t === HOLDER.HOUSEHOLDS) put(e.buy, `pop|${id % nP}`, q);
      else if (t === HOLDER.BUILDING) put(e.buy, `building|${w.buildings[id]?.type}`, q);
      else if (t === HOLDER.SITE) put(e.buy, `site|${w.sites?.[id]?.type}`, q);
      else if (t === HOLDER.TREASURY) put(e.buy, 'store|', q);
      else if (t === HOLDER.TRADER) put(e.buy, `route|${b.bTag[i]}`, q);
      else put(e.buy, `holder|${t}`, q);
    }
    for (let j = 0; j < b.nSell; j++) {
      const t = b.sType[j], id = b.sId[j];
      const q = b.sO[j] >= 0 ? b.sO[j] : b.sF[j] >= 0 ? b.sF[j] : b.sQty[j] / (b.cover || 1);   // as clearUniform's normalTotal
      if (t === HOLDER.BUILDING) put(e.sell, `building|${w.buildings[id]?.type}`, q);
      else if (t === HOLDER.TRADER) put(e.sell, `import|${s}|${id}`, q);
      else put(e.sell, `holder|${t}`, q);
    }
  };
  return { observe: { book }, last: () => (week == null ? null : { week, by }) };
}

/**
 * ordersRows(world, tables, tally, g, me) -> { week, buyTotal, sellTotal, buy: row[], sell: row[] } | { week: null }.
 * Rows, largest first, each with its amount: { kind: 'building', type } | { kind: 'store' } | { kind: 'other', holder } and four groups
 * with their parts, largest first: 'pops' (parts { prof }), 'sites' (parts { type }: the building each site builds), 'exports' (parts
 * { state|region, nation, own }: summed per destination) and 'imports' (parts likewise: an import shelf split over the routes landing it by
 * their flow; state null when no route lands it now).
 */
export function ordersRows(world, tables, tally, g, me) {
  const L = tally?.last?.();
  const e = L?.by.get(g);
  if (!L) return { week: null, buy: [], sell: [], buyTotal: 0, sellTotal: 0 };
  const routes = world.trade?.routes ?? [], S = tables.states.rows, N = tables.nations.rows, R = tables.overseas_regions?.rows ?? [];
  const P = tables.professions?.rows ?? [];
  const place = (x) => (x >= 0 ? { state: S[x]?.id ?? String(x), nation: N[world.states.nation[x]]?.id ?? null, own: world.states.nation[x] === me }
    : { region: R[-1 - x]?.id ?? String(-1 - x), nation: null, own: false });
  const buy = [], sell = [], ex = new Map(), im = new Map(), pops = new Map(), sites = new Map();
  const into = (m, key, base, q) => { const r = m.get(key) ?? { ...base, amount: 0 }; r.amount += q; m.set(key, r); };
  for (const [k, q] of e?.buy ?? []) {
    const [kind, a] = k.split('|');
    if (kind === 'pop') into(pops, a, { prof: P[+a]?.id ?? a }, q);
    else if (kind === 'site') into(sites, a, { type: a }, q);
    else if (kind === 'route') { const d = routes[+a]?.dst; into(ex, String(d), d == null ? { state: null } : place(d), q); }
    else if (kind === 'store') buy.push({ kind: 'store', amount: q });
    else if (kind === 'holder') buy.push({ kind: 'other', holder: +a, amount: q });
    else buy.push({ kind, type: a, amount: q });
  }
  for (const [k, q] of e?.sell ?? []) {
    const [kind, a, b] = k.split('|');
    if (kind !== 'import') { sell.push(kind === 'holder' ? { kind: 'other', holder: +a, amount: q } : { kind, type: a, amount: q }); continue; }
    const s = +a, n = +b, land = routes.filter((r) => r.dst === s && r.good === g && r.nation === n && r.flow > 0);
    const f = land.reduce((t, r) => t + r.flow, 0);
    if (!(f > 0)) { into(im, 'none', { state: null }, q); continue; }
    for (const r of land) into(im, String(r.src), place(r.src), q * r.flow / f);
  }
  const by = (x, y) => y.amount - x.amount, sum = (l) => l.reduce((t, r) => t + r.amount, 0);
  const group = (list, kind, m) => { if (m.size) { const parts = [...m.values()].sort(by); list.push({ kind, amount: sum(parts), parts }); } };
  group(buy, 'pops', pops); group(buy, 'sites', sites); group(buy, 'exports', ex); group(sell, 'imports', im);
  buy.sort(by); sell.sort(by);
  return { week: L.week, buyTotal: sum(buy), sellTotal: sum(sell), buy, sell };
}
