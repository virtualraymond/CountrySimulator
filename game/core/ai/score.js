// AI scoring helpers (specs/P7-ai.md s.4-8). Pure functions, pinned by tests/p7-ai.test.js against the spec's
// worked numbers: DONE once pinned. Units: money in the nation's own currency, rates as yearly fractions, weeks.

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

/** shortageCut(sig) -> 1 - 0.5 x sig (sig: P3 shortage signal of the scarcest input, 0..1). DONE. */
export const shortageCut = (sig) => 1 - 0.5 * clamp(sig, 0, 1);

/**
 * benefitRatio({ G, U, Hf, H, sig, wt, e, cost }) -> R = (G - U) x Hf x H x (1 - 0.5 sig) x wt x (1 + e) / cost (s.8).
 * G yearly revenue less inputs, U yearly upkeep, H horizon years, cost build cost. cost <= 0 -> 0. DONE.
 * Worked: G 2,000, U 400, cost 10,000, H 10, Hf 1, sig 0.4, wt 1.2, e +0.05 -> 1.6128.
 */
export function benefitRatio({ G, U, Hf = 1, H, sig = 0, wt = 1, e = 0, cost }) {
  if (!(cost > 0)) return 0;
  return (G - U) * Hf * H * shortageCut(sig) * wt * (1 + e) / cost;
}

/**
 * expectedPrice({ p, qNew, supply, x = 0, floor }) -> p x (1 - 0.75 x qNew / supply - x), at least floor (s.8).
 * x = v x (grow_own + grow_market) for state works and nudges. supply <= 0 -> the floor. DONE.
 */
export function expectedPrice({ p, qNew, supply, x = 0, floor }) {
  if (!(supply > 0)) return floor;
  return Math.max(floor, p * (1 - 0.75 * qNew / supply - x));
}

/** noiseDraw(stream, a) -> one draw in [-a, a) from the nation's own stream 'ai:<id>' (one per scored option). DONE. */
export const noiseDraw = (stream, a) => stream.range(-a, a);

/** bondMargin(H) -> clamp(0.03 - 0.025 x (H - 6) / 9, 0.005, 0.03): H 6 yr -> 0.03, 15 yr -> 0.005 (s.4.2). DONE. */
export const bondMargin = (H) => clamp(0.03 - 0.025 * (H - 6) / 9, 0.005, 0.03);

/** BAND: cash-band states (ai.band). */
export const BAND = Object.freeze({ FREEZE: -2, SHORT: -1, IN: 0, OVER: 1, SURPLUS: 2 });
export const BAND_IDS = Object.freeze({ [-2]: 'freeze', [-1]: 'short', 0: 'in', 1: 'over', 2: 'surplus' });

/**
 * cashBand({ S, B }) -> { lo: 13 S B, hi: 26 S B } (s.4.1). DONE.
 * Worked: S 1,000/wk, B 1.6 -> lo 20,800, hi 41,600 (surplus above 62,400); B 0.9 -> 11,700 - 23,400.
 */
export const cashBand = ({ S, B }) => ({ lo: 13 * S * B, hi: 26 * S * B });

/**
 * bandState({ cash, lo, hi, S, unsold }) -> BAND (s.4.1): surplus if cash > 1.5 hi; over if > hi; freeze if
 * cash < 4 S and the last issue was partly unsold; short if < lo; else in. DONE.
 */
export function bandState({ cash, lo, hi, S, unsold = false }) {
  if (cash > 1.5 * hi) return BAND.SURPLUS;
  if (cash > hi) return BAND.OVER;
  if (cash < 4 * S && unsold) return BAND.FREEZE;
  if (cash < lo) return BAND.SHORT;
  return BAND.IN;
}

/**
 * spendBase({ ringSum, revenueYear }) -> S = ringSum / 13, at least revenueYear / 52 x 0.5 (s.4.1). DONE.
 */
export const spendBase = ({ ringSum, revenueYear = 0 }) => Math.max(ringSum / 13, revenueYear / 52 * 0.5);

/**
 * bankRateTarget({ priceRise, lendGrowth, jobless, r, goldLost, gold }) -> T (s.5), clamped 0.02-0.10. DONE.
 * T = 0.04 + 1.5 (priceRise - 0.01) + 0.5 x boom x 0.01 - 0.5 (jobless - 0.06) + r + [gold] 0.1 x goldLost,
 * boom = clamp((lendGrowth - 0.05) / 0.10, -1, 1). Cases: A 0.090, B 0.020 (from -0.035), C 0.065.
 */
export function bankRateTarget({ priceRise, lendGrowth, jobless = 0.06, r = 0, goldLost = 0, gold = false }) {
  const boom = clamp((lendGrowth - 0.05) / 0.10, -1, 1);
  const T = 0.04 + 1.5 * (priceRise - 0.01) + 0.5 * boom * 0.01 - 0.5 * (jobless - 0.06) + r + (gold ? 0.1 * goldLost : 0);
  return clamp(T, 0.02, 0.10);
}

/** limitTarget({ stance, lendGrowth, failedRecently }) -> F* (s.5): guardian 1.25 (1.50 when growth > 0.10); growth 1.00. DONE. */
export function limitTarget({ stance, lendGrowth, failedRecently = false }) {
  if (stance === 'growth' && !failedRecently) return 1.0;
  return lendGrowth > 0.10 ? 1.50 : 1.25;
}

/** stepLimit(f, Fstar) -> f + clamp(F* - f, -0.03, 0.03) (approached 0.03 a month, s.5). DONE. */
export const stepLimit = (f, Fstar) => f + clamp(Fstar - f, -0.03, 0.03);

/**
 * stepShare({ share, phase, lawDefault }) -> guardian building-loan limit (s.5): Overheating +0.01 to 0.55; Panic or
 * Depression -0.01 to 0.20; else 5% of the gap back to the law default. phase: banks PHASE index (2 hot, 3 panic, 4 dep). DONE.
 */
export function stepShare({ share, phase, lawDefault }) {
  if (phase === 2) return Math.min(0.55, share + 0.01);
  if (phase === 3 || phase === 4) return Math.max(0.20, share - 0.01);
  return share + 0.05 * (lawDefault - share);
}

/**
 * cardCosts({ D, capital, loss12, treasury, lolr }) -> { hole, cut, fail, bailout, lend } (s.6). DONE.
 * hole = max(0, -capital) + 0.016 D + loss12; cut = min(0.30 D, hole); fail = 1.05 cut;
 * bailout = hole x (1 + 0.2 [treasury < hole]); lend = 0.9 fail only with T-38 (lolr) and capital > 0, else null.
 */
export function cardCosts({ D, capital, loss12, treasury, lolr = false }) {
  const hole = Math.max(0, -capital) + 0.016 * Math.max(0, D) + Math.max(0, loss12);
  const cut = Math.min(0.30 * Math.max(0, D), hole);
  const fail = 1.05 * cut;
  const bailout = hole * (1 + (treasury < hole ? 0.2 : 0));
  const lend = lolr && capital > 0 ? 0.9 * fail : null;
  return { hole, cut, fail, bailout, lend };
}

/**
 * pickCard(costs, allowed, preferred) -> card id: the lowest cost among allowed ('lend' | 'bailout' | 'fail', a cost
 * of null = not allowed); the personality default `preferred` instead when its cost <= 1.10 x the lowest (s.6). DONE.
 * Worked (hole 11,800): rich treasury, default fail -> fail (12,390 <= 12,980); default bailout -> bailout;
 * treasury 5,000, default bailout -> fail (14,160 > 13,629).
 */
export function pickCard(costs, allowed, preferred) {
  let best = null, low = Infinity;
  for (const id of ['lend', 'bailout', 'fail']) {           // fixed order: ties go to the earlier id
    if (!allowed.includes(id) || costs[id] === null || costs[id] === undefined) continue;
    if (costs[id] < low) { low = costs[id]; best = id; }
  }
  if (best === null) return null;
  if (preferred && allowed.includes(preferred) && costs[preferred] != null && costs[preferred] <= 1.10 * low) return preferred;
  return best;
}

/**
 * reviewScore({ gain, cost, revenueYear }) -> (gain - cost) / (0.01 x revenueYear) (s.7): keep >= 1.0, add >= 1.2.
 * revenueYear <= 0 -> 0 (nothing to compare with). DONE.
 */
export const reviewScore = ({ gain, cost, revenueYear }) => (revenueYear > 0 ? (gain - cost) / (0.01 * revenueYear) : 0);

/**
 * protectGainCost({ t, imports, losses, shift = 0.5 }) -> { gain, cost } (PROV, s.7 "Protect"; the spec names the
 * score, not the estimates): gain = min(yearly losses of the home producers on the chain, t x imports) (protection at
 * most turns their loss round, by at most the extra price on the import volume); cost = t x imports x (1 - shift)
 * (home buyers pay the extra on the imports still bought; `shift` = share of imports displaced by home output).
 */
export function protectGainCost({ t, imports, losses, shift = 0.5 }) {
  return { gain: Math.min(Math.max(0, losses), t * Math.max(0, imports)), cost: t * Math.max(0, imports) * (1 - shift) };
}

/**
 * subsidyGainCost({ rate, exports }) -> { gain: rate x yearly exports (paid to exporters), cost: 0 } (PROV, s.7:
 * home price is at the floor, so home buyers lose nothing; the treasury cost is capped separately at 5% of S).
 */
export const subsidyGainCost = ({ rate, exports }) => ({ gain: rate * Math.max(0, exports), cost: 0 });

// ---------------------------------------------------------------- P7b helpers (Treasury tax / works, Cabinet, Trade)

/**
 * worksLevel({ k, cap }) -> works-line level the AI sets when it switches the programme on (s.4.3 with R21 / Q2): the
 * programme is need-based (P5-budget: crews = level x 0.6 x jobless above 3%), the slump response k (weak 0.10,
 * moderate 0.25, strong 0.40) is the extra on top of the need, and the Public spending law caps the level
 * (100 / 125 / 150%). PROV (Q2 replaced W = min(k, kLaw) x S52). DONE.
 */
export const worksLevel = ({ k, cap }) => Math.min(1 + k, cap);

/**
 * taxPick({ on, rate, max, min, weight, base }, mode) -> tax index or -1 (s.4.3, PROV). Per tax t (arrays of N_TAX):
 * weight[t] = Σ_g clout_g x max(0, -stance[t][g]) (the clout of the groups that dislike it); base[t] = £ a year per
 * rate point (revenue / rate). mode 'raise': the open tax (on, rate + 0.01 <= max) whose payers have the least
 * weight (ties: lower index); mode 'cut': the most hated tax, largest weight / base (approval loss per £), rate -
 * 0.01 >= min, weight > 0 only. DONE.
 */
export function taxPick({ on, rate, max, min, weight, base }, mode) {
  let best = -1, v = mode === 'raise' ? Infinity : 0;
  for (let t = 0; t < on.length; t++) {
    if (!on[t]) continue;
    if (mode === 'raise') {
      if (!(rate[t] + 0.01 <= max[t] + 1e-12)) continue;
      if (weight[t] < v - 1e-12) { v = weight[t]; best = t; }
    } else {
      if (!(rate[t] - 0.01 >= min[t] - 1e-12) || !(weight[t] > 0)) continue;
      const h = weight[t] / Math.max(1e-9, base[t]);
      if (h > v + 1e-15) { v = h; best = t; }
    }
  }
  return best;
}

/**
 * APPROVAL_PT: £ a year of one clout-weighted approval point, as a share of yearly output (PROV, tbl-ai 3.1).
 * Phase 10 tuning (REVIEW-W2 item 3, PROVISIONAL): 0.002 -> 0.0006. On the frozen 1836 start the best open law of each
 * nation scored 2.4-10.9 at 0.002 (1-6 options per nation over the 1.2 bar, so every nation campaigned every year);
 * at 0.0006 the best is 0.7-3.3 (median about 1.5; 0-2 options over the bar, 5 for the unclaimed lands), so a nation
 * campaigns only for a law its groups clearly want.
 */
export const APPROVAL_PT = 0.0006;

/**
 * lawRatio({ A, H, Hf, W, costMult = 1 }) -> value ÷ cost of a law campaign (tbl-ai 3.1, PROV). Value a year =
 * A x APPROVAL_PT x output (A = clout-weighted stance gain + lean + push, x1.5 in a window); over H x Hf years;
 * cost = 0.012 x output / 52 x costMult x W weeks (P5 campaign cost); output cancels. DONE.
 * Worked: A 0.6, H 10, Hf 1, W 26 -> 0.6 x 0.0006 x 52 x 10 / (0.012 x 26) = 0.6 (2.0 at the table's 0.002).
 */
export function lawRatio({ A, H, Hf = 1, W, costMult = 1 }) {
  if (!(W > 0)) return 0;
  return A * APPROVAL_PT * 52 * H * Hf / (0.012 * costMult * W);
}

/** campaignOdds({ p, q }) -> net weekly advance chance p - 0.6 q (P5 s.6.1 BACK 0.6): the "success odds" the AI gates on (PROV). DONE. */
export const campaignOdds = ({ p, q }) => p - 0.6 * q;

/**
 * pactRatio({ saving, revenueYear }) -> saving ÷ (0.01 x revenueYear) (tbl-ai 3.6: propose >= 1.2, accept >= 1.0;
 * same scale as the trade review). saving = yearly tariff saved on actual flows. DONE.
 */
export const pactRatio = ({ saving, revenueYear }) => (revenueYear > 0 ? saving / (0.01 * revenueYear) : 0);

/** warCost({ hitExports, hitImports, points = 0.25 }) -> yearly £ cost of a tariff war: the war points on own exports and on own imports (PROV). DONE. */
export const warCost = ({ hitExports, hitImports, points = 0.25 }) => points * (Math.max(0, hitExports) + Math.max(0, hitImports));
