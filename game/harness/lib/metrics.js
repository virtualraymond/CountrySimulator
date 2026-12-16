// Metrics library. Two parts:
//  1. createCollector(sim): samples the world every week and at each year end, and times ticks.
//     summary() -> flat { "metric.name": number | string | null }; null = not modelled yet.
//  2. Pure measures ported from the test model (design/testmodel/experiments.py, model4_history.py)
//     and build_plan section 4.1, so every number means what it meant in RESULTS.md.
// No Node APIs here (performance is global in Node and browsers).

const mean = (v) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null);
const max = (v) => (v.length ? Math.max(...v) : null);
const min = (v) => (v.length ? Math.min(...v) : null);

/** Unemployment share of the whole continent, or null until Phase 4 adds households. */
export function unemploymentOf(world) {
  const h = world.households;
  if (!h || !h.workers || !h.unemployed) return null; // Phase 4: per state x profession SoA
  let w = 0, u = 0;
  for (let i = 0; i < h.workers.length; i++) { w += h.workers[i]; u += h.unemployed[i]; }
  return w > 0 ? u / w : null;
}

/** Price index: mean over goods of (mean price over states / base price). 1 = base prices. */
export function priceIndexOf(world, tables) {
  const { nStates, nGoods } = world.dims; const p = world.markets.price;
  if (!nStates || !nGoods) return null;
  let sum = 0;
  for (let g = 0; g < nGoods; g++) {
    let m = 0; for (let s = 0; s < nStates; s++) m += p[s * nGoods + g];
    sum += m / nStates / (tables.goods.rows[g].basePrice ?? 1);
  }
  return sum / nGoods;
}

/** Biggest price gap between states for any good: max over goods of (max / min - 1). */
export function priceGapOf(world) {
  const { nStates, nGoods } = world.dims; const p = world.markets.price;
  let worst = null;
  for (let g = 0; g < nGoods; g++) {
    const col = []; for (let s = 0; s < nStates; s++) col.push(p[s * nGoods + g]);
    const gap = priceGap(col); if (gap !== null && (worst === null || gap > worst)) worst = gap;
  }
  return worst;
}

export function stocksTotalOf(world) {
  let t = 0; const { qty, inTransit } = world.stocks;
  for (let i = 0; i < qty.length; i++) t += qty[i] + inTransit[i];
  return t;
}

/**
 * createCollector(sim) -> { week({ date, ms }), yearEnd(year), series, summary() }
 * Weekly samples are averaged per year (as experiments.py yearly()); stocks and gap are year-end values.
 */
export function createCollector(sim) {
  const { world, tables } = sim;
  const series = { year: [], priceIndex: [], priceGap: [], stocks: [], unemployment: [] };
  const msWeek = []; const monthMs = new Map(); // "year-month" -> ms
  let piAcc = [], unAcc = [];
  return {
    series, msWeek,
    week({ date, ms }) {
      msWeek.push(ms);
      const k = `${date.year}-${date.month}`; monthMs.set(k, (monthMs.get(k) ?? 0) + ms);
      const pi = priceIndexOf(world, tables); if (pi !== null) piAcc.push(pi);
      const un = unemploymentOf(world); if (un !== null) unAcc.push(un);
    },
    yearEnd(year) {
      series.year.push(year);
      series.priceIndex.push(mean(piAcc));
      series.unemployment.push(mean(unAcc));
      series.stocks.push(stocksTotalOf(world));
      series.priceGap.push(priceGapOf(world));
      piAcc = []; unAcc = [];
    },
    summary() {
      const months = [...monthMs.values()];
      const pi = series.priceIndex.filter((x) => x !== null);
      const un = series.unemployment.filter((x) => x !== null);
      return {
        'weeks.run': msWeek.length,
        'tick.msPerWeek.mean': mean(msWeek), 'tick.msPerWeek.max': max(msWeek),
        'tick.msPerMonth.mean': mean(months), 'tick.msPerMonth.max': max(months),
        'price.index.first': pi[0] ?? null, 'price.index.last': pi.at(-1) ?? null,
        'price.index.min': min(pi), 'price.index.max': max(pi),
        'price.longFall': longPriceFall(series.priceIndex),
        'price.gap.max': max(series.priceGap.filter((x) => x !== null)),
        'stocks.total.last': series.stocks.at(-1) ?? null,
        'unemployment.avg': mean(un), 'unemployment.peak': max(un),
      };
    },
  };
}

// ---- Pure measures (definitions from build_plan 4.1 and experiments.py) ----

/** Price gap = max / min - 1 over a list of prices (states). null if fewer than 2 or min <= 0. */
export function priceGap(prices) {
  const v = prices.filter((x) => Number.isFinite(x));
  if (v.length < 2) return null;
  const lo = Math.min(...v); return lo > 0 ? Math.max(...v) / lo - 1 : null;
}

/**
 * Long price fall: biggest fall of the 3-year moving average price index over a span of at least
 * 15 years: max over a, b with b - a >= span of 1 - avg3[b] / avg3[a]. 0 if it never falls, null if too short.
 */
export function longPriceFall(yearly, { window = 3, span = 15 } = {}) {
  const avg = [];
  for (let i = 0; i + window <= yearly.length; i++) {
    const w = yearly.slice(i, i + window); avg.push(w.some((x) => x === null) ? null : mean(w));
  }
  if (avg.length <= span) return null;
  let best = 0;
  for (let a = 0; a < avg.length; a++) for (let b = a + span; b < avg.length; b++) {
    if (avg[a] > 0 && avg[b] !== null) best = Math.max(best, 1 - avg[b] / avg[a]);
  }
  return best;
}

/**
 * Bust episodes: panics in any nation less than `mergeYears` (2) apart count as one (experiments.py).
 * panics: [{ t (years, fractional), nation }] -> [{ start, last, nations: Set }]
 */
export function bustEpisodes(panics, mergeYears = 2) {
  const eps = [];
  for (const { t, nation } of [...panics].sort((a, b) => a.t - b.t)) {
    const last = eps.at(-1);
    if (last && t - last.last < mergeYears) { last.last = t; last.nations.add(nation); }
    else eps.push({ start: t, last: t, nations: new Set([nation]) });
  }
  return eps;
}

/** Years between bust starts. */
export const gapsBetween = (eps) => eps.slice(1).map((e, i) => e.start - eps[i].start);

/**
 * Bust peak: worst yearly unemployment (any nation) in the 5 years from each bust's start year.
 * unByNation: { nation: { year: share } }
 */
export function bustPeaks(eps, unByNation, years = 5) {
  const out = [];
  for (const e of eps) {
    const y0 = Math.floor(e.start); let worst = null;
    for (const un of Object.values(unByNation)) for (let y = y0; y < y0 + years; y++) {
      if (un[y] !== undefined && (worst === null || un[y] > worst)) worst = un[y];
    }
    if (worst !== null) out.push(worst);
  }
  return out;
}

/**
 * Continent-wide crises: at least `share` (40%) of the continent's deposits in panic within 12 months.
 * panics: [{ t (years), holder (bank or nation id), deposits }]; totalDeposits: continent deposits.
 * A holder counts once per window. After a crisis is found, counting restarts after its window.
 * Returns [{ start, end, share }].
 */
export function continentCrises(panics, totalDeposits, { share = 0.4, windowYears = 1 } = {}) {
  const ps = [...panics].sort((a, b) => a.t - b.t); const out = [];
  let i = 0;
  while (i < ps.length) {
    const seen = new Map();
    for (let j = i; j < ps.length && ps[j].t - ps[i].t < windowYears; j++) {
      seen.set(ps[j].holder, Math.max(seen.get(ps[j].holder) ?? 0, ps[j].deposits));
    }
    const sh = [...seen.values()].reduce((a, b) => a + b, 0) / totalDeposits;
    if (totalDeposits > 0 && sh >= share) {
      const start = ps[i].t; out.push({ start, end: start + windowYears, share: sh });
      while (i < ps.length && ps[i].t < start + windowYears) i++;
    } else i++;
  }
  return out;
}

/** Freight fall: 1 - late / early (e.g. freight price on rail legs, 1836 vs 1900). */
export const freightFall = (early, late) => (early > 0 ? 1 - late / early : null);

/** Real wage change: mean over 1896-1900 / mean over 1848-52 - 1. series: { year: realWage }. */
export function realWageChange(series, from = [1848, 1852], to = [1896, 1900]) {
  const pick = ([a, b]) => mean(Object.entries(series).filter(([y]) => +y >= a && +y <= b).map(([, v]) => v));
  const a = pick(from), b = pick(to);
  return a && b !== null ? b / a - 1 : null;
}

/** Divergence: richest / poorest income per head. */
export function divergence(incomePerHead) {
  const v = incomePerHead.filter((x) => Number.isFinite(x) && x > 0);
  return v.length >= 2 ? Math.max(...v) / Math.min(...v) : null;
}
