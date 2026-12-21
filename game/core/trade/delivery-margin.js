import { GOLD, fxRate } from './tariffs.js';
import { taperOf } from '../market/curve.js';
import { shelfPrice, coverOf, etaOf } from '../market/clearing.js';

// Never put a candidate bid on a saved route.
const quotes = new WeakMap();
const nation = (w, endpoint) => endpoint < 0 ? GOLD : w.states.nation[endpoint];
const rate = (w, r) => fxRate(w, nation(w, r.src), nation(w, r.dst));

export function exploreSource(index, count, week, states) {
  if (states <= 16 || count <= 3) return true;
  return (index - Math.floor(week / 4) * 3 % count + count) % count < 3;
}

function maxBid(r, value) {
  if (!(value > 0 && r.conv > 0 && Number.isFinite(r.conv) && r.landed >= 0 && r.srcPrice >= 0)) return 0;
  const bid = r.srcPrice + (value - r.landed) / r.conv;
  return Number.isFinite(bid) && bid > 0 ? bid : 0;
}

export const deliveryQuote = r => quotes.get(r);
export const originBid = (r, value) => Math.min(maxBid(r, value), quotes.get(r)?.bid ?? Infinity);
export const eligibleWaiting = r => Math.min(r.waiting, quotes.get(r)?.target ?? Infinity);

function gross(w, r, ask, paid) {
  const fx = rate(w, r);
  const duty = r.tariff * r.border + (r.expTariff ?? 0) * r.srcPrice * fx;
  return ((paid ? 0 : ask * fx) + r.freightUnit + duty) * fxRate(w, nation(w, r.dst), r.nation);
}

export function grossFunding(w, r, value) {
  const bid = r.src < 0 ? r.srcPrice : originBid(r, value);
  const waiting = r.src < 0 ? 0 : eligibleWaiting(r);
  return (r.order > 0 ? r.order * gross(w, r, bid, false) : 0) +
    (waiting > 0 ? waiting * gross(w, r, r.srcPrice, true) : 0);
}

export function domesticTargets(w, tables, routes, order, shelf, targets) {
  const m = w.markets, width = w.dims.nGoods;
  const out = new Float64Array(shelf.length), incoming = new Float64Array(shelf.length);
  for (const r of routes) quotes.delete(r);
  function solve(r, src, dst, sourceShare, destinationShare) {
    const eta = etaOf(tables)[r.good], cover = coverOf(tables)[r.good], taper = taperOf(eta, cover);
    const sales = i => Math.max(0, m.flowAvg[i] - (m.exportAvg?.[i] ?? 0));
    const use = i => Math.max(0, (m.localWanted ?? m.buyLocal)?.[i] ?? sales(i));
    const price = (i, stock) => shelfPrice(m.base[i], eta, Math.max(0, stock), sales(i), cover, taper);
    const available = Math.max(0, shelf[src] - use(src)), waiting = Math.max(0, r.waiting);
    const cash = w.nations.ownersCash[r.nation], fx = rate(w, r);
    function value(q) {
      const balance = shelf[dst] + q * destinationShare - use(dst);
      if (!(sales(dst) > 0) && (!(use(dst) > 0) || balance > 0)) return 0;
      return Math.min(m.pe[dst], price(dst, balance));
    }
    function accept(q) {
      const v = value(q), paid = Math.min(q, waiting);
      if (!(v > 0 && Number.isFinite(v))) return false;
      if (waiting > 0 && !(v >= r.costUnit - r.srcPrice * fx + m.pe[src] * fx)) return false;
      let bill = paid * gross(w, r, r.srcPrice, true);
      if (q > waiting || waiting === 0) {
        const ask = price(src, available - Math.max(0, q - waiting) * sourceShare);
        if (!(ask > 0 && ask <= maxBid(r, v))) return false;
        bill += (q - paid) * gross(w, r, ask, false);
      }
      return bill <= cash;
    }
    let lo = 0, hi = waiting + available / sourceShare;
    if (cash >= 0 && Number.isFinite(cash) && hi > 0 && Number.isFinite(hi) && accept(0)) {
      if (accept(hi)) lo = hi;
      else for (let i = 0; i < 60 && hi - lo > 1e-12 * Math.max(1, hi); i++) {
        const mid = (lo + hi) * .5;
        if (accept(mid)) lo = mid;
        else hi = mid;
      }
    }
    const target = Math.min(lo, quotes.get(r)?.target ?? Infinity);
    const ask = price(src, available - Math.max(0, target-waiting)*sourceShare);
    const gain = value(target)-r.landed-r.conv*(ask-r.srcPrice);
    quotes.set(r, { target, bid: maxBid(r, value(target)), gain });
    return target;
  }
  for (const k of order) {
    const r = routes[k];
    if (r.src < 0 || r.dst < 0) continue;
    const s = r.src * width + r.good, d = r.dst * width + r.good;
    const q = targets[k] = solve(r, s, d, 1, 1);
    out[s] += Math.max(0, q - r.waiting);
    incoming[d] += q;
  }
  for (const k of order) {
    const r = routes[k], q = targets[k];
    if (r.src < 0 || r.dst < 0 || !(q > 0)) continue;
    const s = r.src * width + r.good, d = r.dst * width + r.good;
    const a = q > r.waiting ? out[s] / (q - r.waiting) : 1, b = incoming[d] / q;
    if (a > 1 || b > 1) targets[k] = solve(r, s, d, a, b);
  }
  incoming.fill(0);
  for (const k of order) {
    const r = routes[k];
    if (quotes.has(r)) incoming[r.dst*width+r.good] += targets[k];
  }
  for (const k of order) {
    const r = routes[k], quote = quotes.get(r);
    if (quote) quote.need = incoming[r.dst*width+r.good];
  }
}
