// The overseas world (Phase 2, package D): four off-map regions, each one buyer and one seller per good, with
// slow prices that fall when flooded, finite pools and a bullion purse, reached only through ports.
// Contract: core/trade/CONTRACTS.md. Spec: markets.md s.8, world.md s.4, tables/overseas.md s.1-5 (data owner).
// Money: regions price and pay in gold (par 1). Purses are money holders (OVERSEAS_HOLDER); pools are goods outside
// Aurelith, checked by the 'overseas-goods' ledger check. The only goods source outside Aurelith is pool refill.

import { pow } from '../dmath.js';
import { HOLDER } from '../money.js';
import { listServices } from '../state.js';
import { recipeOf } from '../production.js';
import { payAcross, convert, GOLD } from './tariffs.js';
import { near } from '../ledger.js';
import { ports } from './legs.js';

/** Money holder type of a region (added to money.HOLDER as OVERSEAS: 7 at integration; id = region index). */
export const OVERSEAS_HOLDER = 7;

/** Starting values (overseas.md s.4; markets s.8). PROVISIONAL where marked; tune in build. */
export const OVERSEAS = Object.freeze({
  DEPTH: 0.3,          // buying price falls 30% per 100% shipped over normal (last 52 weeks)
  FLOOR: 0.4,          // x reference
  ASK_RISE: 0.3,       // selling price rises 30% per 100% bought over normal (mirror; PROVISIONAL)
  ASK_CAP: 1.75,       // x reference (PROVISIONAL, as the goods ceiling)
  STEP: 1 / 13,        // share of the gap to the depth target closed each week ("slow"; PROVISIONAL)
  PURSE_YEARS: 2,      // starting purse = 2 years of normal purchases at reference
  THIN: 0.5,           // purse under 50% of normal -> bids x (0.5 + purse share)
  BARTER: 0.2,         // under 20% the region stops buying for bullion (barter: later phase)
  CARRIER_SHARE: 0.5,  // share of sea freight paid to overseas carriers by a port without a steam method
                       // (overseas.md s.2 open point, recommended yes; PROVISIONAL, can be switched to 0)
  CYCLE_SD: 0.15,      // own cycle about +-15%, half-life 3 years, stream 'overseas' (on in the game; scenarios
  CYCLE_HALF_WEEKS: 156, //   may set continent.overseas.cycleOn = 0 for exact checks)
  RING: 52,            // weeks in the rolling shipped / bought window
});

/**
 * parseVolume(text) -> share of Aurelith's 1836 yearly output (normal yearly absorption or supply). DONE.
 * "6%" -> 0.06; "0 → 10%" -> 0 (the start value; the timeline raises it later); "20% of Aurelith's 1836 use" -> 0.2;
 * anything without a number -> 0.
 */
export function parseVolume(text) {
  if (typeof text === 'number') return text;
  const m = /(-?\d+(?:\.\d+)?)\s*%?/.exec(String(text ?? ''));
  return m ? Number(m[1]) / 100 : 0;
}

/**
 * depthFactor(shipped52, normal) -> multiplier of reference for the region's BUYING price. DONE.
 * 1 up to normal; above it 1 - DEPTH x (shipped / normal - 1), floor FLOOR. normal <= 0 -> FLOOR when shipped > 0.
 * Worked example 7: 1.5x normal -> 0.85 (2.40 -> 2.04); 3x -> 0.4.
 */
export function depthFactor(shipped52, normal) {
  if (!(normal > 0)) return shipped52 > 0 ? OVERSEAS.FLOOR : 1;
  const over = shipped52 / normal - 1;
  if (over <= 0) return 1;
  return Math.max(OVERSEAS.FLOOR, 1 - OVERSEAS.DEPTH * over);
}

/** askFactor(bought52, normal) -> multiplier of reference for the region's SELLING price (mirror, cap ASK_CAP). DONE. */
export function askFactor(bought52, normal) {
  if (!(normal > 0)) return OVERSEAS.ASK_CAP;
  const over = bought52 / normal - 1;
  if (over <= 0) return 1;
  // Raymond, 17 Dec 2026 (night): no cap. The region sells whatever is bought (buyFrom), so the price alone limits imports:
  // ten times the normal volume costs 3.7 x reference. (A good with no normal volume is still not sold: ASK_CAP above.)
  return 1 + OVERSEAS.ASK_RISE * over;
}

/**
 * purseFactor(purse, normalPurse) -> bid multiplier: 0 under BARTER; 0.5 + share under THIN; 1 from THIN to 1 / THIN
 * (2 x normal); above it share ÷ (0.5 x share + 1), the mirror of THIN in ratio terms (1 / (0.5 + 1 / share): 1 at 2 x
 * normal, 1.2 at 3 x, toward 2), so a purse grown on Aurelith's net imports buys more of its exports and the gold comes
 * back as export demand (owner answer to REVIEW-MONEY-FLOW Q5 (b), 16 Dec 2026; was 1 above THIN: no ceiling rule).
 */
export function purseFactor(purse, normalPurse) {
  if (!(normalPurse > 0)) return 1;
  const share = purse / normalPurse;
  if (share < OVERSEAS.BARTER) return 0;
  if (share < OVERSEAS.THIN) return 0.5 + share;
  if (share > 1 / OVERSEAS.THIN) return share / (OVERSEAS.THIN * share + 1);
  return 1;
}

/**
 * goldGrowth(world) -> the world gold stock ÷ its start (continent.bullion goldStock ÷ goldStock0; 1 without the
 * bullion book, e.g. the warm-up's stage A, or a save from before goldStock0). Owner answer to REVIEW-MONEY-FLOW R2-Q2
 * (b), 16 Dec 2026: the purses' yardstick grows with the world stock, so the world's mines alone do not move the bids
 * (Q5 (b) was meant to return Aurelith's own outflow).
 */
export function goldGrowth(world) {
  const bu = world.continent?.bullion;
  return bu?.goldStock0 > 0 && bu.goldStock > 0 ? bu.goldStock / bu.goldStock0 : 1;
}

/** yardstick(world, r) -> region r's normal purse now: normalPurse (the start purse) x goldGrowth (R2-Q2 (b)). Bids read it. */
export function yardstick(world, r) {
  return world.continent.overseas.normalPurse[r] * goldGrowth(world);
}

/**
 * sellerYardstick(world, r) -> the normal purse of a SELLER-ONLY region (normalPurse 0: it buys no Aurelith good with a
 * normal volume, e.g. the Jade Coast): PURSE_YEARS x its sales to Aurelith over the last 52 weeks at reference (the
 * buyers' rule, two years of normal trade at reference, on the side it trades), x goldGrowth. 0 for a buying region.
 * Owner answer to WARMUP-REPORT Q-B, 16 Dec 2026 ("give the Jade Coast a normal purse so it stops hoarding gold", the
 * report's (a)): see passOn. PROVISIONAL: the sales window is the bought ring, which starts full at the normal volume.
 */
export function sellerYardstick(world, r) {
  const o = world.continent.overseas, nG = world.dims.nGoods;
  if (o.normalPurse[r] > 0) return 0;
  let v = 0;
  for (let g = 0; g < nG; g++) { const i = r * nG + g; if (o.side[i] < 0) v += ringSum(o.bought, i) * o.ref[i]; }
  return OVERSEAS.PURSE_YEARS * v * goldGrowth(world);
}

/**
 * passOn(world) -> gold passed on this week. A seller-only region cannot spend its gold on Aurelith's goods, so the
 * Q5 (b) mirror (bids up above 2 x normal) never returns it: its purse above 1 / THIN (2) x sellerYardstick goes to the
 * buying regions' purses in proportion to their yardsticks (a stand-in for the world's trade outside Aurelith; owner
 * answer Q-B with the report's (a)), where Q5 (b) returns it to Aurelith as export demand. Purse to purse (gold): money
 * and bullion unchanged. No buying region: nothing moves.
 */
export function passOn(world) {
  const o = world.continent?.overseas;
  if (!o) return 0;
  const nR = o.purse.length;
  let yards = 0, moved = 0;
  for (let q = 0; q < nR; q++) yards += Math.max(0, yardstick(world, q));
  if (!(yards > 0)) return 0;
  for (let r = 0; r < nR; r++) {
    if (o.normalPurse[r] > 0) continue;
    const Y = sellerYardstick(world, r), x = o.purse[r] - Y / OVERSEAS.THIN;
    if (!(Y > 0) || !(x > 0)) continue;
    o.purse[r] -= x;
    for (let q = 0; q < nR; q++) { const y = yardstick(world, q); if (y > 0) o.purse[q] += x * y / yards; }
    moved += x;
  }
  return moved;
}

/** Region status per region x good (overseas.status; reasons on change only). */
export const STATUS = Object.freeze({ NORMAL: 0, GLUT: 1, THIN: 2, BARTER: 3 });
const STATUS_ACT = Object.freeze(['normal', 'glut', 'thin_purse', 'barter']);
const GLUT_AT = 0.9; // depthFactor under this -> 'glut'

const regionRows = (tables) => tables.overseas_regions?.rows ?? [];
const ringSum = (ring, cell) => {
  let t = 0;
  const o = cell * OVERSEAS.RING;
  for (let w = 0; w < OVERSEAS.RING; w++) t += ring[o + w];
  return t;
};
const headOf = (world) => world.week % OVERSEAS.RING;

/**
 * initOverseas(world, tables, yearlyOutput: Float64Array(nGoods)) -> void.
 * Adds world.continent.overseas (saved), regions in overseas_regions row order, r x g = r * nGoods + g:
 *   side   Int8Array   +1 region buys from Aurelith, -1 region sells to Aurelith, 0 not traded (trade rows;
 *                       a row with refPrice null is not traded yet)
 *   ref    Float64Array reference price, gold per unit = refPrice x goods base x world level (1 in Phase 2) x trend
 *                       (Phase 2: start value only; timeline trends and weather link Phase 6)
 *   price  Float64Array current price (bid if side +1, ask if side -1); starts at ref
 *   normal Float64Array normal yearly volume = parseVolume(volume) x yearlyOutput[g]
 *   pool   Float64Array goods the region holds to sell (side -1); starts at normal / 4; refills normal / 52 a week up to
 *                       normal / 2 (the only goods source outside Aurelith; booked as refill)
 *   inbound Float64Array goods at sea toward the region (owned by the exporting trader until arrival)
 *   shipped, bought Float64Array(nR * nG * RING) rolling weekly ring (exports to / imports from the region); head = week % RING;
 *                       starts full at normal / RING a week (the region's normal trade over the last year)
 *   purse  Float64Array(nR) gold; start = PURSE_YEARS x sum over side +1 goods of normal x ref
 *   normalPurse Float64Array(nR) = the start purse (purseFactor's yardstick, x goldGrowth: yardstick; 0 = seller-only)
 *   cycle  Float64Array(nR * nG) own-cycle multiplier (1 at start); cycleOn 1
 *   status Int8Array(nR * nG) STATUS of the last reason record (contract addition: 'on change only' needs memory)
 *   wkRefill, wkBought, wkSent, wkSold, wkSpoil Float64Array(nR * nG): this week's pool refill, goods bought from the
 *                       pool, lots dispatched toward the region, lots sold to it on arrival, reserved zero for legacy saves
 *                       (zeroed in weekly; read by the 'overseas-goods' and 'shipments' checks)
 *   soldCum, paidCum Float64Array(nR * nG) reports: units sold to the region on arrival and gold it paid, since the
 *                       start (debug panels and the flood scenario; never read by the simulation)
 * yearlyOutput: Phase 2 uses 52 x flows.made of week 0 (traders call this once at the end of week 0, before the
 * first route search at week 4). PROVISIONAL until the converged 1836 start (R4 rule 11).
 */
export function initOverseas(world, tables, yearlyOutput) {
  const rows = regionRows(tables);
  const nR = rows.length, nG = world.dims.nGoods, n = nR * nG;
  const F = (k = n) => new Float64Array(k);
  const o = {
    side: new Int8Array(n), ref: F(), price: F(), normal: F(), pool: F(), inbound: F(),
    shipped: F(n * OVERSEAS.RING), bought: F(n * OVERSEAS.RING),
    purse: F(nR), normalPurse: F(nR), cycle: F().fill(1), cycleOn: 1, status: new Int8Array(n),
    wkRefill: F(), wkBought: F(), wkSent: F(), wkSold: F(), wkSpoil: F(),
    soldCum: F(), paidCum: F(),   // reports: goods sold to the region and gold it paid since the start (integration)
  };
  rows.forEach((row, r) => {
    for (const t of row.trade ?? []) {
      const g = tables.goods.index.get(t.good);
      if (g === undefined || t.refPrice == null) continue;
      const i = r * nG + g;
      o.side[i] = t.side === 'buys' ? 1 : -1;
      o.ref[i] = t.refPrice * (tables.goods.rows[g].basePrice ?? 1);
      o.price[i] = o.ref[i];
      o.normal[i] = parseVolume(t.volume) * (yearlyOutput[g] ?? 0);
      if (o.side[i] < 0) o.pool[i] = o.normal[i] / 4;
      else o.purse[r] += OVERSEAS.PURSE_YEARS * o.normal[i] * o.ref[i];
      // The 52-week window starts full at the normal pace (integration fix): the region has been taking (or selling)
      // its normal volume, so shipments over normal move the price from the first week. With an empty window a
      // flood of up to a whole year's normal volume passed in the first year with no price effect.
      const ring = o.side[i] > 0 ? o.shipped : o.bought;
      ring.fill(o.normal[i] / OVERSEAS.RING, i * OVERSEAS.RING, (i + 1) * OVERSEAS.RING);
    }
    o.normalPurse[r] = o.purse[r];
  });
  world.continent.overseas = o;
}

/**
 * weekly(ctx): stage 3 step 2, before arrivals.
 * 0. zero the wk* arrays.
 * 1. head = week % RING: zero shipped[.., head] and bought[.., head] (that slot now holds this week).
 * 2. pool refill (side -1): add min(normal/52, normal/2 - pool); wkRefill.
 * 3. own cycle (cycleOn): cycle = 1 + (cycle - 1) x 2^(-1/CYCLE_HALF_WEEKS) + noise from stream 'overseas'
 *    (dmath only), regions and goods in dense order. Noise sd = CYCLE_SD x sqrt(1 - phi^2) so the cycle's
 *    long-run spread is CYCLE_SD; one draw per region x good (traded or not), so the stream never shifts.
 * 3b. passOn (owner answer Q-B): a seller-only region's purse above 2 x sellerYardstick goes to the buying regions.
 * 4. target = ref x cycle x (side +1: depthFactor(sum shipped, normal) x purseFactor(purse, yardstick);
 *                            side -1: askFactor(sum bought, normal));  price += STEP x (target - price).
 * 5. reasons on change only: kind 'overseas', actor { type: 'region', id }, act 'glut' (depthFactor < 0.9) /
 *    'normal' / 'thin_purse' / 'barter', target good, amount price, because shipped_share, purse_share.
 */
export function weekly(ctx) {
  const { world, tables } = ctx;
  const o = world.continent.overseas;
  if (!o) return;
  const nR = o.purse.length, nG = world.dims.nGoods, n = nR * nG, RING = OVERSEAS.RING;
  for (const k of ['wkRefill', 'wkBought', 'wkSent', 'wkSold', 'wkSpoil']) o[k].fill(0);
  const head = headOf(world);
  for (let i = 0; i < n; i++) { o.shipped[i * RING + head] = 0; o.bought[i * RING + head] = 0; }

  // Raymond, 17 Dec 2026 (night): a selling region's normal volume follows what was bought from it over the last year
  // (a 52-week average of the yearly purchases), never under its start volume: a region that sells more gets used to
  // selling more, so imports can grow year by year while a sudden jump stays dear. normal0 is made on first use (old saves).
  if (!o.normal0 || o.normal0.length !== n) o.normal0 = Float64Array.from(o.normal);
  for (let i = 0; i < n; i++) {
    if (o.side[i] >= 0 || !(o.normal0[i] > 0)) continue;
    let b52 = 0;
    for (let k = 0; k < RING; k++) b52 += o.bought[i * RING + k];
    b52 *= 52 / RING;
    o.normal[i] = Math.max(o.normal0[i], o.normal[i] + (b52 - o.normal[i]) / 52);
  }

  for (let i = 0; i < n; i++) {
    if (o.side[i] >= 0) continue;
    const add = Math.min(o.normal[i] / 52, o.normal[i] / 2 - o.pool[i]);
    if (add > 0) { o.pool[i] += add; o.wkRefill[i] = add; }
  }

  if (o.cycleOn) {
    const phi = pow(2, -1 / OVERSEAS.CYCLE_HALF_WEEKS);
    const sd = OVERSEAS.CYCLE_SD * Math.sqrt(1 - phi * phi);
    const st = ctx.rng.stream('overseas');
    for (let i = 0; i < n; i++) o.cycle[i] = 1 + (o.cycle[i] - 1) * phi + sd * st.normal();
  }

  passOn(world);                       // owner answer Q-B: a seller-only region's gold above 2 x its normal purse moves on

  const regions = regionRows(tables);
  for (let r = 0; r < nR; r++) {
    const Y = yardstick(world, r);     // owner answer R2-Q2 (b): the normal purse grows with the world gold stock
    const pf = purseFactor(o.purse[r], Y);
    const purseShare = Y > 0 ? o.purse[r] / Y : 1;
    for (let g = 0; g < nG; g++) {
      const i = r * nG + g, side = o.side[i];
      if (side === 0) continue;
      let target, status = STATUS.NORMAL, shipped = 0;
      if (side > 0) {
        shipped = ringSum(o.shipped, i);
        const df = depthFactor(shipped, o.normal[i]);
        target = o.ref[i] * o.cycle[i] * df * pf;
        status = pf === 0 ? STATUS.BARTER : pf < 1 ? STATUS.THIN : df < GLUT_AT ? STATUS.GLUT : STATUS.NORMAL;
      } else {
        target = o.ref[i] * o.cycle[i] * askFactor(ringSum(o.bought, i), o.normal[i]);
      }
      o.price[i] += OVERSEAS.STEP * (target - o.price[i]);
      if (status !== o.status[i]) {
        o.status[i] = status;
        ctx.reason({
          kind: 'overseas',
          actor: { type: 'region', id: regions[r].id },
          act: STATUS_ACT[status],
          target: { type: 'good', id: tables.goods.rows[g].id },
          amount: o.price[i],
          because: [
            { factor: 'shipped_share', value: o.normal[i] > 0 ? shipped / o.normal[i] : 0 },
            { factor: 'purse_share', value: purseShare },
          ],
        });
      }
    }
  }
}

/**
 * bidPrice(world, r, g) -> gold per unit the region pays for Aurelith goods now (0 if it does not buy g).
 * 0 also while the purse is under BARTER (the region stops buying for bullion; the price itself only drifts there).
 */
export function bidPrice(world, r, g) {
  const o = world.continent.overseas;
  if (!o) return 0;
  const i = r * world.dims.nGoods + g;
  if (o.side[i] !== 1) return 0;
  if (purseFactor(o.purse[r], yardstick(world, r)) === 0) return 0;
  return o.price[i];
}

/**
 * planBid(world, r, g) -> gold per unit the region's bid is heading for with every shipment already made or under way:
 * ref x cycle x depthFactor(shipped over the last 52 weeks + inbound, normal) x purseFactor (weekly's target with the
 * goods at sea counted); 0 when the region does not buy g or is at barter. Traders plan exports on it (market audit T4
 * of 16 Dec 2026: the bid itself moves 1/13 a week on a year's shipments, so planning on it flooded the region and the
 * flows boomed and bust). Pure read.
 */
export function planBid(world, r, g) {
  const o = world.continent?.overseas;
  if (!o) return 0;
  const i = r * world.dims.nGoods + g;
  if (o.side[i] !== 1) return 0;
  const pf = purseFactor(o.purse[r], yardstick(world, r));
  if (pf === 0) return 0;
  return o.ref[i] * o.cycle[i] * depthFactor(ringSum(o.shipped, i) + Math.max(0, o.inbound[i]), o.normal[i]) * pf;
}

/** askPrice(world, r, g) -> gold per unit the region asks (Infinity if it does not sell g). */
export function askPrice(world, r, g) {
  const o = world.continent.overseas;
  if (!o) return Infinity;
  const i = r * world.dims.nGoods + g;
  return o.side[i] === -1 ? o.price[i] : Infinity;
}

// 'First lot after a gap' without extra state: nothing in this week's or last week's ring slot.
const afterGap = (ring, i, head) => {
  const RING = OVERSEAS.RING;
  return ring[i * RING + head] === 0 && ring[i * RING + (head + RING - 1) % RING] === 0;
};

/**
 * sellTo(ctx, r, g, qty, nation) -> gold paid.
 * An export lot arrives: inbound -= qty, wkSold[r,g] += qty; the region pays min(qty x bidPrice, purse) from its purse
 * to TRADER[nation] via tariffs.payAcross (gold -> nation currency, fee to OWNERS[nation]; the purse is the region's
 * cash cell, so payAcross lowers it); shipped[head] += qty; goods leave the world of Aurelith for good.
 * A purse under BARTER buys nothing (bidPrice 0): the lot is a loss (PROVISIONAL; barter later).
 * Reason 'trade' act 'sell_overseas' on the first lot after a gap (nothing shipped to r,g this week or last week).
 */
export function sellTo(ctx, r, g, qty, nation, spot = false) {
  const { world, tables } = ctx;
  const o = world.continent.overseas;
  if (!o || !(qty > 0)) return 0;
  const i = r * world.dims.nGoods + g, head = headOf(world);
  const paid = spot ? qty * o.price[i] : Math.min(qty * bidPrice(world, r, g), Math.max(0, o.purse[r]));
  if (spot && (!(paid > 0) || paid > o.purse[r] + 1e-9)) throw new Error('Unfunded regional export');
  if (afterGap(o.shipped, i, head)) {
    ctx.reason({ kind: 'trade', actor: { type: 'trader', id: tables.nations.rows[nation].id }, act: 'sell_overseas',
      target: { type: 'good', id: tables.goods.rows[g].id }, where: { to: regionRows(tables)[r].id }, amount: qty });
  }
  if (spot) o.wkSent[i] += qty;
  else o.inbound[i] -= qty;
  o.wkSold[i] += qty;
  o.shipped[i * OVERSEAS.RING + head] += qty;
  if (paid > 0) payAcross(ctx, OVERSEAS_HOLDER, r, HOLDER.TRADER, nation, paid);
  if (o.soldCum) { o.soldCum[i] += qty; o.paidCum[i] += paid; }
  return paid;
}

/**
 * buyFrom(ctx, r, g, qty, nation) -> units got (<= pool).
 * TRADER[nation] pays got x askPrice (gold, converted to its currency at the fixed rate) to the region via payAcross
 * (nation currency -> gold; the region receives it less the 0.5% fee, which goes to OWNERS[nation]);
 * pool -= got; bought[head] += got; wkBought[r,g] += got. Called by traders.dispatch after the route's shipping cleared.
 * Reason 'trade' act 'buy_overseas' on the first lot after a gap.
 */
export function buyFrom(ctx, r, g, qty, nation) {
  const { world, tables } = ctx;
  const o = world.continent.overseas;
  if (!o || !(qty > 0)) return 0;
  const i = r * world.dims.nGoods + g;
  const ask = askPrice(world, r, g);
  if (!Number.isFinite(ask)) return 0;
  // Raymond, 17 Dec 2026 (night): a region sells as much as buyers pay for; its price rises with the volume (askFactor).
  // What its pool lacks is refilled on the spot (booked as refill, the only goods source outside Aurelith). A good with
  // no normal volume has no price to rise from, so it is still limited to its pool (empty).
  if (o.normal[i] > 0 && qty > o.pool[i]) { const add = qty - Math.max(0, o.pool[i]); o.pool[i] += add; o.wkRefill[i] += add; }
  const got = Math.min(qty, Math.max(0, o.pool[i]));
  if (!(got > 0)) return 0;
  const head = headOf(world);
  if (afterGap(o.bought, i, head)) {
    ctx.reason({ kind: 'trade', actor: { type: 'trader', id: tables.nations.rows[nation].id }, act: 'buy_overseas',
      target: { type: 'good', id: tables.goods.rows[g].id }, where: { from: regionRows(tables)[r].id }, amount: got });
  }
  o.pool[i] -= got;
  o.bought[i * OVERSEAS.RING + head] += got;
  o.wkBought[i] += got;
  const cost = convert(world, got * ask, GOLD, nation);
  if (cost > 0) payAcross(ctx, HOLDER.TRADER, nation, OVERSEAS_HOLDER, r, cost);
  return got;
}

/** sellsShipping(tables, b) -> b's recipe outputs the 'shipping' service. Phase 10 (speed; same answer): recipeOf reads
 *  only the tables, b.type and b.method, so the answer is kept per (tables, type, method). */
const shipCache = new WeakMap();
function sellsShipping(tables, b) {
  let m = shipCache.get(tables);
  if (!m) shipCache.set(tables, m = new Map());
  const key = `${b.type}\u0000${typeof b.method}\u0000${b.method}`;   // (typeof: a number method is not its string)
  let v = m.get(key);
  if (v === undefined) {
    const k = listServices(tables).findIndex((x) => x.id === 'shipping');
    m.set(key, v = recipeOf(tables, b).outputs.some((x) => x.item.kind === 'service' && x.item.idx === k));
  }
  return v;
}

/** portLevels(world, tables, s) -> capacity of the state's buildings that sell the 'shipping' service. */
export function portLevels(world, tables, s) {
  const k = listServices(tables).findIndex((x) => x.id === 'shipping');
  if (k < 0) return 0;
  let lv = 0;
  for (const b of world.buildings) {
    if (b.state !== s) continue;
    if (sellsShipping(tables, b)) lv += b.capacity;
  }
  return lv;
}

/**
 * seaRoute(world, tables, s, r, lvAt = null) -> { sailWeeks, steam, portLevels } or null.
 * Port-only access: null unless state s has a seaZone, the region lists sail weeks for it, and the state has at least
 * one port level (port buildings selling shipping). lvAt (speed): an optional Float64Array(nStates) memo of portLevels
 * for one unchanged world, NaN = not yet known (traders.findRoutes). steam = the port runs a steam method (legs.ports: method id
 * without 'sail'), the same rule as legs.legCost (review P2 fix 5; Phase 6 adds the T-07 / T-14 tech gate). Freight per unit =
 * freightUnits(COAST) + freightUnits(SEA, sailWeeks), bought from the port state's shipping.
 */
export function seaRoute(world, tables, s, r, lvAt = null) {
  const zone = tables.states.rows[s]?.seaZone;
  if (!zone) return null;
  const sailWeeks = regionRows(tables)[r]?.sailWeeks?.[zone];
  if (sailWeeks == null) return null;
  // lvAt (speed): the caller's per-state memo of portLevels for one unchanged world (traders.findRoutes), NaN = unknown
  let lv = lvAt ? lvAt[s] : NaN;
  if (Number.isNaN(lv)) { lv = portLevels(world, tables, s); if (lvAt) lvAt[s] = lv; }
  if (!(lv > 0)) return null;
  return { sailWeeks, steam: ports(world, tables).steam[s] === 1, portLevels: lv };
}

// ---- Ledger checks (package D; added to PHASE2_CHECKS at integration) ----

const regionGood = (tables, i, nG) => `region:${regionRows(tables)[Math.floor(i / nG)]?.id ?? '#'} good:${tables.goods.rows[i % nG].id}`;

/** 'overseas-goods': per region x good, Δpool = wkRefill - wkBought; Δinbound = wkSent - wkSold. */
export const overseasGoodsCheck = {
  id: 'overseas-goods',
  begin(world) {
    const o = world.continent?.overseas;
    return o ? { pool: Float64Array.from(o.pool), inbound: Float64Array.from(o.inbound) } : null;
  },
  end(world, tables, memo) {
    const o = world.continent?.overseas;
    if (!o || !memo) return [];
    const out = [], nG = world.dims.nGoods;
    for (let i = 0; i < o.pool.length; i++) {
      const ep = memo.pool[i] + o.wkRefill[i] - o.wkBought[i];
      if (!near(ep, o.pool[i])) out.push({ check: 'overseas-goods', week: world.week, expected: ep, actual: o.pool[i], holder: `${regionGood(tables, i, nG)} pool` });
      const ei = memo.inbound[i] + o.wkSent[i] - o.wkSold[i];
      if (!near(ei, o.inbound[i])) out.push({ check: 'overseas-goods', week: world.week, expected: ei, actual: o.inbound[i], holder: `${regionGood(tables, i, nG)} inbound` });
    }
    return out;
  },
};

/** 'shipments': per good, Σ_s shippedIn - Σ_s shippedOut = Σ_r wkBought - Σ_r wkSent. */
export const shipmentsCheck = {
  id: 'shipments',
  begin() { return null; },
  end(world, tables) {
    const o = world.continent?.overseas, f = world.flows;
    const nG = world.dims.nGoods, nS = world.dims.nStates, out = [];
    for (let g = 0; g < nG; g++) {
      let land = 0, sea = 0;
      for (let s = 0; s < nS; s++) land += (f.shippedIn?.[s * nG + g] ?? 0) - (f.shippedOut?.[s * nG + g] ?? 0);
      if (o) for (let r = 0; r < o.purse.length; r++) sea += o.wkBought[r * nG + g] - o.wkSent[r * nG + g];
      if (!near(land, sea)) out.push({ check: 'shipments', week: world.week, expected: sea, actual: land, holder: `good:${tables.goods.rows[g].id}` });
    }
    return out;
  },
};

export const OVERSEAS_CHECKS = Object.freeze([overseasGoodsCheck, shipmentsCheck]);
