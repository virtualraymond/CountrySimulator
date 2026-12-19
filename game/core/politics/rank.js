// Country rank, as Victoria 3 (design/unrest-diplomacy.md "Country rank"; V3 common/country_ranks/00_country_ranks.txt, common/defines
// NDiplomacy). A nation takes the highest rank whose bar its prestige meets: prestige_average_threshold x the average prestige of the nations
// OR prestige_relative_threshold x the highest nation's (Raymond, 19 Dec 2026: either bar). Prestige is V3's GDP term only,
// PRESTIGE_FROM_COUNTRY_GDP = 3 per PRESTIGE_FROM_COUNTRY_GDP_DIVISOR = 1,000,000 of yearly GDP (in gold): there are no armies, navies,
// country tiers, monuments or goods leaderboards here. V3's filler nations (PRESTIGE_MIN_NUM_COUNTRIES) are not used: the average is of
// the real nations. A nation keeps its rank while its prestige holds POWER_RANK_LOSS_THRESHOLD (90%) of that rank's bar; below it for
// DAYS_TO_LOSE_POWER_RANK (180 days = 26 weeks) it falls to the rank it earns. Updated at the month end (stages/politics.js).
//
// State (world.diplo): rank Int8Array(nN) = V3 rank_value (0 = unorganised), rankLow Int32Array(nN) = the week the nation first fell
// under its rank's hold bar, -1 while it holds it.
//
// Rank is read by Power Blocs (only Great and Major Powers lead one; mandate progress per member by rank) and by foreign investment
// (Trade League principle Foreign investment 3: members invest in fellow members of lower rank, finance/investment.js).

import { fxRate, GOLD } from '../trade/tariffs.js';
import { fx, sameBloc } from './principles.js';

// diplomacy.js's decentralized and gdpGold, repeated so finance/investment.js can import this file without diplomacy.js's import graph
const decentralized = (tables, n) => { const r = tables.nations.rows[n]; return !r || r.playable === false || r.id === 'unclaimed'; };
const gdpGold = (world, n) => (world.nations.outputYear?.[n] ?? 0) * fxRate(world, n, GOLD);

/** V3 recognized ranks, highest first: [id, name, rank_value, prestige_average_threshold, prestige_relative_threshold]. */
export const RANKS = Object.freeze([
  Object.freeze({ id: 'great_power', name: 'Great Power', value: 7, avg: 5.0, top: 0.75 }),
  Object.freeze({ id: 'major_power', name: 'Major Power', value: 6, avg: 2.5, top: 0.5 }),
  Object.freeze({ id: 'minor_power', name: 'Minor Power', value: 4, avg: 0.6, top: 0.15 }),
  Object.freeze({ id: 'insignificant_power', name: 'Insignificant Power', value: 2, avg: 0, top: 0 }),
]);
export const GREAT = 7, MAJOR = 6, MINOR = 4, INSIGNIFICANT = 2;
export const RANK = Object.freeze({ PRESTIGE_PER_MILLION: 3, LOSS: 0.9, LOSE_WEEKS: 26 });   // PRESTIGE_FROM_COUNTRY_GDP, POWER_RANK_LOSS_THRESHOLD, 180 days

/** rankRow(value) -> the RANKS row of a rank_value (null for 0). */
export const rankRow = (v) => RANKS.find((r) => r.value === v) ?? null;
/** rankName(value) -> "Great Power" ... ("Unorganised" for 0). */
export const rankName = (v) => rankRow(v)?.name ?? 'Unorganised';

/** prestigeOf(world, n) -> V3 prestige from GDP: 3 per million of yearly GDP in gold. */
export const prestigeOf = (world, n) => RANK.PRESTIGE_PER_MILLION * gdpGold(world, n) / 1e6;

/** field(world, tables) -> { p: prestige per nation (0 unorganised), avg, top } over the organised nations. */
function field(world, tables) {
  const nN = world.dims.nNations, p = new Float64Array(nN);
  let sum = 0, k = 0, top = 0;
  for (let n = 0; n < nN; n++) {
    if (decentralized(tables, n)) continue;
    p[n] = prestigeOf(world, n); sum += p[n]; k++; top = Math.max(top, p[n]);
  }
  return { p, avg: k ? sum / k : 0, top };
}

/** meets(row, p, F, k = 1) -> prestige p clears k x either of the rank's bars. */
const meets = (row, p, F, k = 1) => row.value === INSIGNIFICANT || (F.avg > 0 && p >= k * row.avg * F.avg) || (F.top > 0 && p >= k * row.top * F.top);
/** earned(p, F) -> the highest rank whose bar prestige p clears. */
const earned = (p, F) => RANKS.find((r) => meets(r, p, F)).value;

function ensure(world) {
  const D = world.diplo, nN = world.dims.nNations;
  if (!(D.rank?.length === nN)) { D.rank = new Int8Array(nN); D.rankLow = new Int32Array(nN).fill(-1); }
  return D;
}

/** updateRanks(world, tables): month end. Rises at once; a fall waits 26 weeks under 90% of the rank's bar. */
export function updateRanks(world, tables) {
  if (!world.diplo) return;
  const D = ensure(world), F = field(world, tables), first = !D.rank.some((v) => v > 0);
  for (let n = 0; n < D.rank.length; n++) {
    if (decentralized(tables, n)) { D.rank[n] = 0; D.rankLow[n] = -1; continue; }
    const e = earned(F.p[n], F), cur = D.rank[n];
    if (first || e >= cur) { D.rank[n] = e; D.rankLow[n] = -1; continue; }
    if (meets(rankRow(cur), F.p[n], F, RANK.LOSS)) { D.rankLow[n] = -1; continue; }
    if (D.rankLow[n] < 0) D.rankLow[n] = world.week;
    if (world.week - D.rankLow[n] >= RANK.LOSE_WEEKS) { D.rank[n] = e; D.rankLow[n] = -1; }
  }
}

/** rankOf(world, tables, n) -> n's rank_value; before the first month end, the rank its prestige earns now. */
export function rankOf(world, tables, n) {
  if (decentralized(tables, n)) return 0;
  const r = world.diplo?.rank?.[n];
  if (r > 0) return r;
  const F = field(world, tables);
  return earned(F.p[n], F);
}

/**
 * rankView(world, tables, n) -> { value, name, prestige, avg, top, ratioAvg, ratioTop, lowSince, bars: [{ name, avg, top, met }], lines }:
 * the hover: what n's prestige is against the average and the highest nation, and each rank's bar.
 */
export function rankView(world, tables, n) {
  const F = field(world, tables), p = F.p[n], value = rankOf(world, tables, n);
  const ratioAvg = F.avg > 0 ? p / F.avg : 0, ratioTop = F.top > 0 ? p / F.top : 0;
  const lowSince = world.diplo?.rankLow?.[n] ?? -1;
  const bars = RANKS.filter((r) => r.value !== INSIGNIFICANT).map((r) => ({ name: r.name, avg: r.avg, top: r.top, met: meets(r, p, F) }));
  const f2 = (x) => (Math.round(x * 100) / 100).toFixed(2);
  const lines = [
    `Prestige ${f2(p)}: 3 per million of yearly GDP in gold (Victoria 3; no army, navy or monuments here)`,
    `${f2(ratioAvg)} x the average of the nations, ${f2(ratioTop)} x the highest`,
    ...bars.map((b) => `${b.met ? '✓' : '✗'} ${b.name}: ${b.avg} x the average or ${b.top} x the highest`),
    ...(lowSince >= 0 ? [`Under 90% of the ${rankName(value)} bar since week ${lowSince}: the rank is lost after 26 weeks`] : []),
  ];
  return { value, name: rankName(value), prestige: p, avg: F.avg, top: F.top, ratioAvg, ratioTop, lowSince, bars, lines };
}

// ---------------------------------------------------------------- foreign investment rights

/**
 * investRight(world, tables, n, h) -> null, or why the owners of nation n may build in nation h: 'lower_rank' when both are members of one active
 * Power Bloc that holds Foreign investment 3 (V3 allows_foreign_investment_in_lower_rank: "Members can always invest in power bloc countries of
 * lower rank") and h ranks lower. V3's other sources (a Foreign Investment Rights treaty, an overlord in its subject) do not exist here.
 */
export function investRight(world, tables, n, h) {
  if (n === h || !world.diplo?.blocs?.length) return null;
  if (!(fx(world, n, 'investLower') > 0) || !sameBloc(world, n, h)) return null;
  return rankOf(world, tables, n) > rankOf(world, tables, h) ? 'lower_rank' : null;
}

/** investHosts(world, tables, n) -> the nations n's owners may build in besides their own (investRight). */
export function investHosts(world, tables, n) {
  const out = [];
  if (!world.diplo?.blocs?.length || !(fx(world, n, 'investLower') > 0)) return out;
  for (let h = 0; h < world.dims.nNations; h++) if (investRight(world, tables, n, h)) out.push(h);
  return out;
}

/** rightLine(world, tables, n, h) -> the hover line naming the right: "Trade League principle Foreign investment: Ulith (Great Power) invests in Cascoren (Minor Power), a lower rank". */
export function rightLine(world, tables, n, h) {
  const nm = (m) => tables.nations.rows[m]?.name ?? tables.nations.rows[m]?.id ?? m;
  return `Trade League principle Foreign investment: ${nm(n)} (${rankName(rankOf(world, tables, n))}) invests in ${nm(h)} (${rankName(rankOf(world, tables, h))}), a lower rank`;
}
