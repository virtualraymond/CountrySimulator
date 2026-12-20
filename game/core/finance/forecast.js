// Forecast prices for new levels (Raymond, 18 Dec 2026; design/ownership-investment.md "Forecast").
// Victoria 3 shows a building's predicted productivity with the queued construction counted: with 17 levels queued the
// forecast of that state and of every other state of the market falls. Its price is base x (1 + PRICE_RANGE x t), t from the
// buy/sell ratio, maxed when buy = BUY_SELL_DIFF_AT_MAX_FACTOR x sell (common/defines/00_defines.txt:418-419: 0.75 and 2):
// for buy >= sell t = min(1, (buy/sell - 1) / (2 - 1)); for sell > buy t = -min(1, sell/buy - 1).
// Our real prices stay as they are (the shelf model, clamp [0.25, 1.75] in market/clearing.js); the forecast only scales
// today's expected price by V3price(buy', sell') / V3price(buy, sell), where buy' and sell' add the nation's queued and
// building levels (private sites, the state queue, sites under way) and the candidate level itself.
// Raymond, 19 Dec 2026: the buy side also counts the foreign need its routes reach (foreignNeed: orders left unfilled in
// the other nations' states it can ship to, as Victoria 3 counts world-market demand), and new home output replaces net
// imports before it adds to the supply (imports plan from the need left after own output, markets-trade.md).
import { baseOf, listServices } from '../state.js';
import { eosMult, eosMarginal } from '../scale.js';
import { plotGood } from '../households.js';
import { outPerUnit, recipeOfType, levelRecipe, recipeMemo, foreignNeed } from './investment.js';
import { RAIL_TYPE } from '../trade/rail.js';

export const PRICE_RANGE = 0.75, MAX_RATIO = 2;
const LO = 0.25, HI = 1.75;

/** v3Price(buy, sell) -> the price factor 1 + 0.75 x t of Victoria 3 (t in [-1, 1]). */
export function v3Price(buy, sell) {
  let t;
  if (buy >= sell) t = sell > 0 ? Math.min(1, (buy / sell - 1) / (MAX_RATIO - 1)) : (buy > 0 ? 1 : 0);
  else t = -(buy > 0 ? Math.min(1, sell / buy - 1) : 1);
  return 1 + PRICE_RANGE * t;
}

const keyOf = (item, nG) => (item.kind === 'good' ? item.idx : nG + item.idx);

/** levelFlows(world, tables, s, r, size) -> [[itemKey, bought, sold]...] weekly, a full run of `size` levels of recipe r in s. */
function levelFlows(world, tables, s, r, size) {
  const nG = world.dims.nGoods, out = [];
  for (const o of r.outputs) out.push([keyOf(o.item, nG), 0, outPerUnit(world, tables, s, r, o) * size]);
  for (const x of r.inputs) out.push([keyOf(x.item, nG), x.perCap * size, 0]);
  for (const x of r.runGoods) out.push([keyOf(x.item, nG), x.perCap * size, 0]);
  return out;
}

/** queuedOf(ctx, n) -> [{ state, type, size }] of the nation's levels not yet built: live private and state sites, the waiting state queue,
 *  and ctx.pending (orders given since the last week ran, not yet in the queue: as in Victoria 3 a queued level counts at once)
 *  (rail legs and method switches excluded). */
export function queuedOf(ctx, n, sites = ctx.world.sites ?? []) {
  const { world, tables } = ctx, nat = world.states.nation, out = [];
  const ok = (type) => { const row = tables.buildings?.rows?.[tables.buildings.index.get(type)]; return row && typeof row.output !== 'string' && type !== RAIL_TYPE; };
  for (const site of sites) {
    if (site.done || site.abandoned || site.retool || site.leg >= 0 || nat[site.state] !== n || !(site.size > 0) || !ok(site.type)) continue;
    out.push({ state: site.state, type: site.type, size: site.size });
  }
  for (const q of world.fiscal?.queue ?? []) {
    if (q.leg >= 0 || nat[q.state] !== n || !(q.size > 0) || !ok(q.type)) continue;
    out.push({ state: q.state, type: q.type, size: q.size });
  }
  for (const p of ctx.pending ?? []) if (nat[p.state] === n && p.size > 0 && ok(p.type)) out.push({ state: p.state, type: p.type, size: p.size });
  return out;
}

/**
 * makeBook(ctx, n) -> the nation's weekly book per item (goods, then services): buy (orders of its own buyers, plus its net
 * exports: goods shipped out of its states beyond those shipped in) and sell (made, less what plot families eat off the plot,
 * plus net imports: a plot sells its grain on the market like any seller); qb / qs the queued levels' inputs and outputs.
 * book.add(state, type, size) counts one more level; book.priceFn(r, s, base, withOwn, extra, run) -> the price function of a candidate level
 * (extra: Map item key -> buy orders the level draws, as households' new orders for a good the nation does not make yet).
 */
export function makeBook(ctx, n, local = null) {
  const { world, tables } = ctx, { nStates: nS, nGoods: nG } = world.dims, nK = listServices(tables).length, nI = nG + nK;
  const buy = new Float64Array(nI), sell = new Float64Array(nI), qb = new Float64Array(nI), qs = new Float64Array(nI), imp = new Float64Array(nI);
  const m = world.markets, f = world.flows, sv = world.services;
  // Each national book only needs the states and goods touched by its
  // own queue. Markets and services still sum in dense state order.
  const use = new Float64Array(nG), industry = new Float64Array(nG), localQueue = new Map();
  const shipped = new Float64Array(nG);
  for (let s = 0; s < nS; s++) {
    if (world.states.nation[s] !== n) continue;
    for (let g = 0; g < nG; g++) {
      const i = s * nG + g;
      use[g] += m.recurring?.[i] ?? m.localWanted?.[i] ?? 0;
      industry[g] += m.buildingUse?.[i] ?? 0;
      buy[g] += m.localWanted?.[i] ?? m.buyLocal?.[i] ?? m.demand[i]; sell[g] += f.made[i];
      if (f.shippedOut) { buy[g] += f.shippedOut[i]; sell[g] += f.shippedIn[i]; shipped[g] += f.shippedOut[i]; imp[g] += f.shippedIn[i]; }   // shipments; within the nation they cancel below
    }
    for (let k = 0; k < nK; k++) { buy[nG + k] += sv?.demand?.[s * nK + k] ?? 0; sell[nG + k] += sv?.supply?.[s * nK + k] ?? 0; }
  }
  if (f.shippedOut) for (let g = 0; g < nG; g++) {   // keep only the net: exports count as orders, imports as supply
    const both = Math.min(shipped[g], imp[g]); buy[g] -= both; sell[g] -= both; imp[g] -= both;
  }
  const foreign = foreignNeed(world, tables, n);
  for (let g = 0; g < nG; g++) buy[g] += foreign[g];
  // Keep projected levels separate from live buildings. Only expansions in the same state share scale.
  const projected = [];
  const building = (state, type) => {
    const byType = projected[state] ??= new Map();
    if (!byType.has(type)) byType.set(type, { state, type, levels: 0 });
    return byType.get(type);
  };
  for (const bd of local?.buildings ?? world.buildings) {
    if (!bd.closed && bd.into == null && !bd.plot && world.states.nation[bd.state] === n)
      building(bd.state, bd.type).levels += bd.levels ?? bd.capacity ?? 0;
    if (!bd.plot || !(bd.acct?.eaten > 0) || world.states.nation[bd.state] !== n) continue;
    const g = plotGood(tables);
    if (g >= 0) sell[g] = Math.max(0, sell[g] - bd.acct.eaten);
  }
  // Current domestic use only. Imports can cover a shortage while domestic
  // production still falls short. Never reward exports or stock refills here.
  const book = { n, buy, sell, qb, qs, imp, queued: [], nG, use, industry, localQueue };
  book.levels = (state, type) => building(state, type).levels;
  book.marginal = (state, type) => eosMarginal(world, tables, building(state, type));
  let memo = local?.recipes ?? recipeMemo(world, tables);   // speed: for the queued levels below only (later adds read the world as it is then)
  book.add = (state, type, size) => {
    const r = memo ? memo.level(type, state) : levelRecipe(world, tables, type, state, local?.live?.(state, type));   // the method the queued levels will run
    if (!r || !(size > 0)) return;
    const bd = building(state, type), before = bd.levels * eosMult(world, tables, bd);
    bd.levels += size;
    const delta = bd.levels * eosMult(world, tables, bd) - before;
    for (const [k, b, sl] of levelFlows(world, tables, state, r, delta)) {
      qb[k] += b; qs[k] += sl;
      if (k < nG) {
        const i = state * nG + k;
        localQueue.set(i, (localQueue.get(i) ?? 0) + (sl - b));
      }
    }
    book.queued.push({ state, type, size });
  };
  for (const q of queuedOf(ctx, n, local?.sites)) book.add(q.state, q.type, q.size);
  memo = null;
  /** factor(k, ownBuy, ownSell) -> V3price(book + queued + own) / V3price(book): the forecast scale of item k; new home output
   *  first replaces the net imports (imp), only the rest adds to the supply. */
  book.factor = (k, ob = 0, os = 0) => v3Price(buy[k] + qb[k] + ob, sell[k] + Math.max(0, qs[k] + os - imp[k])) / v3Price(buy[k], sell[k]);
  // withOwn false: the queued levels alone (V3's expansion impact compares both); run: effective throughput the level
  // adds, including the caller's scale bonus and the share it can sell.
  // An output quote can substitute its delivered price while keeping the same own orders.
  book.priceFn = (r, s, base, withOwn = true, extra = null, run = 1) => {
    const own = withOwn ? new Map() : null;
    if (own) {
      const flow = k => {
        let entry = own.get(k);
        if (!entry) own.set(k, entry = [0, 0]);
        return entry;
      };
      for (const x of r.outputs) flow(keyOf(x.item, nG))[1] += outPerUnit(world, tables, s, r, x) * run;
      for (const x of r.inputs) flow(keyOf(x.item, nG))[0] += x.perCap * run;
      for (const x of r.runGoods) flow(keyOf(x.item, nG))[0] += x.perCap * run;
      if (extra) for (const [k, u] of extra) flow(k)[0] += u;
    }
    return (w, t, s2, item, price = base) => {
      const k = keyOf(item, nG), o = own?.get(k);
      const p = price(w, t, s2, item) * book.factor(k, o?.[0], o?.[1]);
      if (item.kind !== 'good') return p;
      const b0 = baseOf(w, t, s2, item.idx);
      return Math.min(HI * b0, Math.max(LO * b0, p));
    };
  };
  // During the household price search only this good's flows affect its
  // price. Keep each matching line separate to retain the exact sum order.
  book.goodQuote = (r, s, g, withOwn, scale) => {
    const output = [], input = [];
    if (withOwn) {
      for (const x of r.outputs) if (keyOf(x.item, nG) === g) output.push(outPerUnit(world, tables, s, r, x));
      for (const x of r.inputs) if (keyOf(x.item, nG) === g) input.push(x.perCap);
      for (const x of r.runGoods) if (keyOf(x.item, nG) === g) input.push(x.perCap);
    }
    const pe = world.markets.pe[s * nG + g], base = baseOf(world, tables, s, g);
    return (extra, share = 1) => {
      const run = share * scale;
      let ob = 0, os = 0;
      for (const q of output) os += q * run;
      for (const q of input) ob += q * run;
      if (withOwn) ob += extra;
      const price = pe * book.factor(g, ob, os);
      return Math.min(HI * base, Math.max(LO * base, price));
    };
  };
  book.keysOf = r => [...r.outputs, ...r.inputs, ...r.runGoods].map(x => keyOf(x.item, nG));
  return book;
}

/** queuedNote(ctx, n, type, s) -> [{ type, levels }] the queued or building levels that share a good with the recipe a level of `type` in
 * state s would run (the type's first method without s): what its forecast counts, most levels first. */
export function queuedNote(ctx, n, type, s = null) {
  const { world, tables } = ctx, r = s != null ? levelRecipe(world, tables, type, s) : recipeOfType(tables, type);
  if (!r) return [];
  const mine = new Set(); const nG = world.dims.nGoods;
  for (const o of r.outputs) mine.add(keyOf(o.item, nG));
  for (const x of [...r.inputs, ...r.runGoods]) mine.add(keyOf(x.item, nG));
  const by = new Map();
  for (const q of queuedOf(ctx, n)) {
    const rq = levelRecipe(world, tables, q.type, q.state);
    if (!rq) continue;
    const ks = [...rq.outputs.map((o) => keyOf(o.item, nG)), ...[...rq.inputs, ...rq.runGoods].map((x) => keyOf(x.item, nG))];
    if (ks.some((k) => mine.has(k))) by.set(q.type, (by.get(q.type) ?? 0) + q.size);
  }
  return [...by].map(([t, levels]) => ({ type: t, levels })).sort((a, b) => b.levels - a.levels);
}
