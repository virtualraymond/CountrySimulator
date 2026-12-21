// P4-labour constants and the per-profession table (specs/P4-labour.md s.1, Reconcile R1, R2; INDEX Q1).
// Units: heads in thousands (R1); staff, openings and workers in staff units (su); money per su per week.
// Test model = tables without a `methods` table (maps/testmodel): PART 1, wages from the states row wageWeek, RU_GOOD 1,
// no lodging, CREW 1.

export const WF = 12 / 52;                  // month -> week
export const KEEP = 0.35;                   // production staff kept when run < 0.35 (labour s.4)
export const RISE = 0.25;                   // share of the gap to target closed per week (up)
export const STICKY = 0.99;                 // wage >= STICKY x wage at month start
// Q1 (decided 16 Dec 2026, PROVISIONAL): the wage-share target starts at 0.75 (the test model's value) and the
// half-rate down-drift patch (0.0015, only when L > D) is dropped: down-drift at the full 0.003 a month.
export const SHARE = 0.75;                  // statistics / explain only: no wage drifts toward a share any more (DEPEASANTING s.2)
export const GUARD = 0.9;                   // no market raise when the state's share12 >= GUARD (s.12 issue 3)
// within-need shares move toward their preference and local price target by at most BASE + SCALED x min(1, |gap| / SCALE) an
// update (Victoria 3 defines MAX_DEMAND_ADJUSTMENT_BASE_AMOUNT / _SCALED_AMOUNT / _SCALE); weekly for packages, monthly for legacy needs
export const MIX_ADJ_BASE = 0.01, MIX_ADJ_SCALED = 0.09, MIX_ADJ_SCALE = 1.0;
// owner answer to REVIEW-MONEY-FLOW Q4 (a), 16 Dec 2026: households.setBudgets' dissave rule (was stage A only, the
// warm-up's stand-in for the banks) runs in the game too: a non-owner group spends down cash above `weeks` of its weekly
// income at `rate` a week (PROVISIONAL values of stage A), so savings stay bounded and 1836 starts at stage A's equilibrium
export const DISSAVE = Object.freeze({ weeks: 8, rate: 0.05 });
export const PLOT_SHARE = 0.8;              // plot output value per Cottager worker / Farmhand start wage
export const SPEND_REF_WEEKS = 13;          // spendRef EMA
export const AVAIL_WEEKS = 4;               // a good stays "available" 4 weeks after the last week it was offered
export const FEAR = 1.5;                    // saving multiplier in Panic / Depression
export const ABOVE_TOP_SPEND = 0.5;         // share of income above Prosperous spent (others save the rest); P/G 1
// Servants' outside option (PROVISIONAL, REVIEW-W1 "servant wage runs away"): servant demand above Prosperous is
// price-blind (DS at lambda 4 is fixed), so a short servant market raised the wage without end. The servant going
// wage is capped at SERVANT_CAP_MULT x the state's Hands wage (labour.md s.8: servants leave service "only when
// factory pay beats board"; the 1.5 margin is board's value plus slack, so the cap is a runaway stop, not a level).
export const SERVANT_CAP_PROF = 'hands';
export const SERVANT_CAP_MULT = 1.5;
export const HIRE_NOTE = 0.95;              // staffFill crossing this -> 'hire' reason
export const WAGE_NOTE = 0.05;              // |w / noted - 1| >= 0.05 -> 'wage' reason
export const DISMISS_NOTE = 0.10;           // servants hired fall >= 10% of last month's in a month -> 'fire' reason
export const DISMISS_ALERT = 0.25;          //   >= 25% -> alert servants-dismissed
export const UNEMP_ALERT = 0.10;            // P (not in the spec's numbers): month-end alert when a nation crosses 10% jobless
/** Wage-share target step by Combination law (nations.combination: 0 banned, 1 tolerated, 2 recognised). */
export const COMBINATION_SHARE = Object.freeze([-0.05, 0, 0.05]);
export const WAGE_BOARDS_STEP = 2;          // nations.hours step "Workers' Protections": SHARE + 0.03 (R8)
export const WAGE_BOARDS_SHARE = 0.03;
/** Law mirror defaults (R8): created by initPeople if P5-politics has not. */
export const LAW_DEFAULTS = Object.freeze({ landReform: 2, combination: 0, hours: 0 });

// ---- DEPEASANTING (docs/ledger/DEPEASANTING.md; maths reviewed 17 Dec 2026). Unit PI = the average peasant worker's
// weekly income at the 1836 start of the state: 1 PI in money = PI_SHARE x the old Farm laborer start wage (ANCHOR_WEEK)
// x a land factor (frontier_union and unclaimed 1.3). All numbers are named here.
export const DEP = Object.freeze({
  PI_SHARE: 0.8,             // 1 PI = 0.8 x the old farm-laborer start wage (the old PLOT_SHARE base)
  LAND_FACTOR: 1.3,          // frontier_union and the unclaimed nation: labour is dear
  CASH_PI: 0.1,              // cottage cash at start: 0.1 PI a worker (s.2, s.4)
  // subsistence income (Victoria 3 subsistence output, design/pops-wages-needs.md): new money a week per plot worker, in PI,
  // fixed in money (V3's building_subsistence_output_add is a fixed number, 12_subsistence.txt). V3 counts subsistence output
  // as a normal Laborer's wage (00_defines SUBSISTENCE_OUTPUT_AVERAGE_WAGE_RATE_FACTOR 150 x output 4 = wage rate 600), so a
  // peasant's start income is the Laborers' start wage: their ladder 1.3 PI less the plot's 1 PI (Raymond, 19 Dec 2026)
  SUBSIST_PI: 0.3,
  SUBSIST_SERF: 0.75,        // under Serfdom: V3 pm_corvee_labor 3 vs pm_serfdom_no 4 (building_subsistence_output_add)
  PRICE_WEEKS: 13,           // the staple price a peasant's plot income is valued at: a 13-week average (s.2)
  QUOTA: 0.002,              // Serfdom: at most 0.2% of peasant workers leave a week (s.5)
  REDEEM: 0.125, REDEEM_WEEKS: 1040,   // leaving Serfdom: 12.5% of plot product for 20 years, in kind (s.5)
  SITE_MAX: 0.30,            // at most 30% of a state's peasant workers on construction sites (s.6)
  VAC_WEEKS: 4,              // a wage rises when vacancies stay open 4 weeks with no candidate (s.2)
  DUES: Object.freeze({ serfdom: 0.25, tenant_farmers: 0.15, commercialized_agriculture: 0, homesteading: 0 }),
});
// Start wage ladder (PROF_ROWS below) is in PI (s.2 seeds): farm laborer 1.15, laborer 1.3, machinist 1.6, clerk 1.8, engineer 2.2, academic 3.0.

// ---- P10 (specs/P10-employment.md; its OWNER DECISION block of 16 Dec 2026 overrides the body: "use the Victoria 3
// rule"). Per-building wages, staff stocks, reserves and dividends, wealth levels, family plots. Reference values are
// the reference game's mechanics (numbers only, nothing else copied); our own numbers are marked "own" with the reason
// (only where units force it, owner rule).
export const P10 = Object.freeze({
  MARGIN_EMA: 0.25,          // own (spec s.2): margins from one week's clearing are noisy; ~4-week EMA = the cooldown
  M_RAISE: 0.20, M_HIRE: 0.15, M_CUT: 0.10,      // reference profit bands
  WAGE_STEP: 0.10,           // reference: a wage moves at most ~10% a week (owner: reference value, cooldown + bands guard)
  COOL: 4,                   // own (spec s.2, kept by the owner as the oscillation guard): weeks between cost actions
  NEW_FREEZE: 2,             // reference: no wage change in a building's first 2 weeks
  NEW_AGE: 13,               // own (spec s.2): our buildings are aggregates, so "under 10 workers always hire" becomes
                             // "a new vintage hires for a quarter whatever its margin and is exempt from cuts"
  RHO_RAISE: 0.90,           // reference: raise when workers' wealth is at or below 0.9 x target (owner Q3)
  RHO_CUT: 1.20,             // reference: cut wages only when workers are at or above 1.2 x target (owner Q3)
  RHO_LAYOFF: 0.66,          // reference: lay off only at or below 0.66 x target; between the bands: neither (owner Q3)
  M_LAYOFF: 0,               // owner answer M2 (16 Dec 2026): a loss lay-off only at a real loss (margin < 0), and
                             // never below KEEP x need: at constant returns a lay-off cannot restore the margin
  WAGE_TARGET: 0.67,         // reference: buildings target 2/3 of the expected living standard (owner Q6)
  RAISE_EMP: 0.5,            // reference: raise for unfilled jobs only while employment < 50% of full staff
  BW_MIN: 0.5,               // own (spec s.2): absolute floor = 0.5 x the state's start Farmhand wage
  LAYOFF_STEP: 0.05, NO_HIRE: 4,                 // reference
  EXCESS_BAND: 0.05,         // own (spec s.2): glut lay-offs only above 1.05 x need
  HIRE_MIN: 0.01, HIRE_MAX: 0.10, HIRE_START: 0.05, HIRE_ADAPT: 0.01, // reference hiring range and its weekly step
  HIRE_OK: 0.90, HIRE_FAIL: 0.50,                // own (spec s.2): what counts as a filled / failed request
  RES_HIRE: 0.75, RES_HIRE_EMP: 0.5,             // reference: hire on reserves above 75% while employment < 50%
  JOB_SWITCH: 1.10,          // reference: a worker changes job (plot included) only for >= 10% more income (owner Q5)
  POACH_MAX: 0.02,           // own (spec s.2): a line loses at most 2% of its staff a week to job switches (poaching,
                             // and quits to a plot, owner Q5): bounds a wage war and a rush to the plots
  RES_WEEKS: 4,              // own (spec s.2; units): the reserve cap is 4 weeks of costs (the old payout buffer)
  RES_RIDE: 0.5,             // reference: above half a reserve a losing building does not cut costs
  DEP_MIN: 0.25, DEP_MAX: 0.50,                  // reference: owners deposit 25-50% of profit into the reserve
  ROI_HIGH: 0.25, ROI_MED: 0.15, ROI_LOW: 0.05,  // reference: return = profit / costs bands of the fill time
  FILL_HIGH: 26, FILL_MED: 52, FILL_LOW: 78,     // reference: weeks to fill the reserve at high / medium / low return
  // Standard of living in Victoria 3's own points, unscaled (pops-wages-needs.md, 19 Dec 2026): wl is V3's wealth level
  // 0..99; the four table baskets are V3's wealth 5 / 10 / 15 / 25 buy packages (BASKET_WL), and the cost between them
  // follows V3's package cost curve (V3_PKG; basketAt, lamOfWl).
  WL_MAX: 99, WL_MIN: 1,    // V3 NUM_WEALTH_LEVELS 99: buy packages wealth_1..wealth_99, no wealth 0
  FE_RATE: 0.25,             // food security follows staple fill separately from wealth
  WL_EMA: 0.25,              // own (spec s.2): spendable income smoothed over ~4 weeks before levels move
  CLIMB: 1.02, HOLD: 0.98, UP_K: 0.2, DOWN_K: 0.1, DEEP: 0.75, DEEP_K: 0.5,   // reference level steps
  // Expected standard of living, Victoria 3's (common/static_modifiers/00_code_static_modifiers.txt: state_lower /
  // middle / upper_strata_expected_sol_add 5 / 10 / 15, state_expected_sol_from_literacy 5), unscaled.
  EXP_STRATA: Object.freeze({ lower: 5, middle: 10, upper: 15 }), EXP_LIT: 5,
  PLOT_BASE: 0.10,                               // own (spec s.2): plot land of a rural state (test model)
  RURAL_SHARE: 0.5,                              // own (spec s.2)
  SUB_LIT: 0.25,             // reference (owner rule 3, 16 Dec 2026): literacy adds only 25% as much to the expected
                             // level of people on subsistence plots
});
/**
 * V3_PKG[L]: Victoria 3's buy-package cost of wealth level L (common/buy_packages/00_buy_packages.txt wealth_L: the sum of its
 * popneed values, per 10,000 pops a week); V3_PKG[0] = 0. BASKET_WL: the V3 wealth levels of the four table baskets
 * (needs.json basket = V3 wealth 5 / 10 / 15 / 25 packages; professions.md s.3).
 */
export const V3_PKG = Object.freeze([0, 151, 165, 181, 200, 221, 241, 265, 290, 314, 355, 392, 429, 473, 519, 572, 629, 694, 761, 836,
  921, 1013, 1114, 1224, 1348, 1502, 1653, 1814, 1996, 2194, 2428, 2702, 2970, 3251, 3563, 3919, 4302, 4714, 5172, 5681, 6215,
  6824, 7504, 8240, 9065, 9944, 10940, 12032, 13233, 14554, 16010, 17607, 19370, 21310, 23445, 25787, 28372, 31207, 34333, 37764,
  41535, 45686, 50253, 55274, 60803, 66882, 73567, 80924, 89016, 97913, 107706, 118472, 130319, 143350, 157686, 173450, 190796,
  209873, 230862, 253945, 279341, 307271, 337997, 371795, 408974, 449873, 494855, 544340, 598775, 658652, 724514, 796964, 876659,
  964324, 1060754, 1166832, 1283512, 1411862, 1553047, 1708352]);
export const BASKET_WL = Object.freeze([5, 10, 15, 25]);
/**
 * V3_NEED_PKG[need][L - 25]: Victoria 3's buy-package value of one popneed at wealth L = 25..99 (common/buy_packages/
 * 00_buy_packages.txt, per 10,000 pops a week), for the popneeds whose value grows above wealth 25 and whose goods our needs
 * hold (V3_NEEDS_OF). Read by aboveTopWeights: how a household's spending above the last table basket splits over needs.
 */
export const V3_NEED_PKG = Object.freeze({
  luxury_items: Object.freeze([247, 281, 330, 379, 425, 515, 589, 669, 769, 883, 993, 1098, 1222, 1359, 1497, 1687, 1822, 1997, 2173, 2380, 2646, 2888, 3065, 3378, 3614, 3982, 4430, 4830, 5267, 5687, 6261, 6762, 7373, 7965, 8767, 9648, 10718, 11795, 13103, 14419, 15866, 17459, 19210, 21136, 23255, 25586, 28150, 30971, 34074, 37486, 41240, 45370, 49912, 54909, 60406, 66452, 73102, 80418, 88465, 97317, 107055, 117765, 129547, 142508, 156764, 172446, 189696, 208671, 229544, 252503, 277759, 305541, 336100, 369716, 406693]),
  luxury_drinks: Object.freeze([184, 202, 226, 245, 270, 289, 317, 347, 385, 426, 430, 476, 530, 589, 649, 675, 754, 826, 931, 1020, 1078, 1177, 1297, 1429, 1590, 1752, 1772, 1932, 2107, 2275, 2504, 2705, 2949, 3186, 3507, 3859, 4287, 4718, 5241, 5768, 6347, 6983, 7684, 8455, 9302, 10235, 11260, 12388, 13629, 14995, 16496, 18148, 19965, 21964, 24162, 26581, 29241, 32167, 35386, 38927, 42822, 47106, 51819, 57003, 62706, 68978, 75878, 83468, 91817, 101001, 111104, 122216, 134440, 147886, 162677]),
  free_movement: Object.freeze([74, 82, 91, 115, 127, 165, 181, 223, 247, 274, 331, 366, 407, 453, 499, 562, 628, 689, 776, 850, 980, 1070, 1179, 1299, 1446, 1593, 1772, 1932, 2107, 2275, 2504, 2705, 2949, 3186, 3507, 3859, 4287, 4718, 5241, 5768, 6347, 6983, 7684, 8455, 9302, 10235, 11260, 12388, 13629, 14995, 16496, 18148, 19965, 21964, 24162, 26581, 29241, 32167, 35386, 38927, 42822, 47106, 51819, 57003, 62706, 68978, 75878, 83468, 91817, 101001, 111104, 122216, 134440, 147886, 162677]),
  communication: Object.freeze([25, 28, 31, 33, 36, 63, 91, 124, 137, 152, 199, 220, 244, 272, 349, 450, 565, 689, 776, 850, 980, 1070, 1179, 1299, 1446, 1593, 1772, 1932, 2107, 2275, 2504, 2705, 2949, 3186, 3507, 3859, 4287, 4718, 5241, 5768, 6347, 6983, 7684, 8455, 9302, 10235, 11260, 12388, 13629, 14995, 16496, 18148, 19965, 21964, 24162, 26581, 29241, 32167, 35386, 38927, 42822, 47106, 51819, 57003, 62706, 68978, 75878, 83468, 91817, 101001, 111104, 122216, 134440, 147886, 162677]),
  intoxicants: Object.freeze([120, 134, 148, 164, 181, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216, 216]),
  luxury_food: Object.freeze([74, 84, 103, 147, 199, 265, 317, 347, 385, 426, 464, 549, 611, 680, 749, 843, 879, 964, 1009, 1105, 1274, 1391, 1533, 1689, 1879, 2070, 2126, 2319, 2528, 2730, 2755, 2975, 3244, 3505, 3857, 3859, 4287, 4718, 5241, 5768, 6347, 6983, 7684, 8455, 9302, 10235, 11260, 12388, 13629, 14995, 16496, 18148, 19965, 21964, 24162, 26581, 29241, 32167, 35386, 38927, 42822, 47106, 51819, 57003, 62706, 68978, 75878, 83468, 91817, 101001, 111104, 122216, 134440, 147886, 162677]),
  household_items: Object.freeze([147, 161, 183, 196, 209, 209, 238, 238, 238, 238, 238, 238, 238, 238, 238, 238, 238, 238, 238, 238, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
});
/**
 * V3_NEEDS_OF[our need id] -> the Victoria 3 popneeds it stands for above wealth 25, matched by goods: fine goods = luxury items,
 * modern goods (motorcars, telephones) = free movement and communication. V3's services and leisure have no need of
 * ours (no goods for them), so their part falls to the needs that do (Raymond, 19 Dec 2026).
 */
export const V3_NEEDS_OF = Object.freeze({
  fine_goods: ['luxury_items'], luxury_drinks: ['luxury_drinks'], luxury_food: ['luxury_food'], modern_goods: ['free_movement', 'communication'],
  intoxicants: ['intoxicants'], household_goods: ['household_items'],
});

/**
 * aboveTopWeights(N, L, out) -> out[i] = Σ over need i's V3 popneeds of max(0, package at wealth L - package at wealth 25):
 * the share of spending above the last table basket (V3 wealth 25) that need i takes at wealth L, unnormalised (V3 buy
 * packages; linear between whole levels; L capped at 99; L <= 25 reads 26, where the split starts).
 */
export function aboveTopWeights(N, L, out = new Float64Array(N.nN)) {
  const top = BASKET_WL[3], x = Math.min(P10.WL_MAX, Math.max(top + 1, L)) - top, i = Math.min(Math.floor(x), P10.WL_MAX - top - 1), f = x - i;
  out.fill(0);
  N.v3.forEach((ks, n) => {
    for (const k of ks) { const a = V3_NEED_PKG[k]; out[n] += Math.max(0, a[i] + f * (a[i + 1] - a[i]) - a[0]); }
  });
  return out;
}
/** Victoria 3 DEPENDENT_CONSUMPTION_RATIO (common/defines/00_defines.txt): a dependent (not in the workforce) consumes this share of a working adult's needs. */
export const DEPENDENT_CONSUMPTION = 0.5;
export const PEASANT_MARKET_SHARE = 0.05;

/** pkgAt(L) -> V3_PKG at a fractional level L (linear between whole levels; 0..WL_MAX). */
export function pkgAt(L) {
  if (!(L > 0)) return 0;
  if (L >= P10.WL_MAX) return V3_PKG[P10.WL_MAX];
  const i = Math.floor(L);
  return V3_PKG[i] + (L - i) * (V3_PKG[i + 1] - V3_PKG[i]);
}

/** levelOfPkg(v) -> the fractional wealth level whose package costs v (inverse of pkgAt). */
function levelOfPkg(v) {
  if (!(v > 0)) return 0;
  if (v >= V3_PKG[P10.WL_MAX]) return P10.WL_MAX;
  let i = 0;
  while (V3_PKG[i + 1] <= v) i++;
  return i + (v - V3_PKG[i]) / (V3_PKG[i + 1] - V3_PKG[i]);
}

/**
 * lamOfWl(L) -> the position 0..4 on the four table baskets of wealth level L: below wealth 5 the share of its package,
 * between two baskets 1..4 by package cost, from wealth 25 up 4.
 */
export function lamOfWl(L) {
  const A = BASKET_WL, v = pkgAt(L);
  if (v <= V3_PKG[A[0]]) return v / V3_PKG[A[0]];
  for (let k = 0; k < 3; k++) if (L < A[k + 1]) return k + 1 + (v - V3_PKG[A[k]]) / (V3_PKG[A[k + 1]] - V3_PKG[A[k]]);
  return 4;
}

/** wlOfLam(lam) -> the fractional wealth level at basket position lam (inverse of lamOfWl; lam >= 4 gives wealth 25). */
export function wlOfLam(lam) {
  const A = BASKET_WL;
  if (!(lam > 0)) return 0;
  if (lam < 1) return levelOfPkg(lam * V3_PKG[A[0]]);
  if (lam >= 4) return A[3];
  const k = Math.floor(lam) - 1;
  return levelOfPkg(V3_PKG[A[k]] + (lam - k - 1) * (V3_PKG[A[k + 1]] - V3_PKG[A[k]]));
}

/**
 * basketAt(C, L) -> the cost of wealth level L from the four table basket costs C[0..3] (V3 wealth 5 / 10 / 15 / 25):
 * below wealth 5, C0 x its package share; between baskets, by V3 package cost; above wealth 25, C3 x its package ÷ wealth 25's.
 */
export function basketAt(C, L) {
  if (C.curve) return C.curve[Math.max(0,Math.min(99,Math.floor(L)))];
  const A = BASKET_WL, v = pkgAt(L);
  if (L <= A[0]) return C[0] * v / V3_PKG[A[0]];
  for (let k = 0; k < 3; k++) {
    if (L <= A[k + 1]) return C[k] + (C[k + 1] - C[k]) * (v - V3_PKG[A[k]]) / (V3_PKG[A[k + 1]] - V3_PKG[A[k]]);
  }
  return C[3] * v / V3_PKG[A[3]];
}

/**
 * levelOfCost(C, Y, o = 0) -> the fractional V3 wealth level that spending Y affords on the four table basket costs
 * C[o..o+3] (inverse of basketAt): 0 without baskets.
 */
export function levelOfCost(C, Y, o = 0) {
  if (C.curve) {
    for (let l=99;l>0;l--) if (C.curve[l] > 0 && C.curve[l] <= Y) return l;
    return 0;
  }
  if (!(C[o] > 0) || !(Y > 0)) return 0;
  if (Y >= C[o + 3]) return Math.min(P10.WL_MAX, levelOfPkg(Y / C[o + 3] * V3_PKG[BASKET_WL[3]]));
  if (Y < C[o]) return wlOfLam(Y / C[o]);
  for (let k = 0; k < 3; k++) {
    const a = C[o + k], c = C[o + k + 1];
    if (Y < c) return wlOfLam(k + 1 + (c > a ? (Y - a) / (c - a) : 1));
  }
  return BASKET_WL[3];
}

/** Strata per profession (expected living standard, owner Q6); reference: labourers / machinists lower, clerks /
 * shopkeepers / engineers middle, owners upper. Our mechanics (fitters, smiths) sit with the reference machinists. */
const STRATA = {
  cottagers: 'lower', servants: 'lower', hands: 'lower', operatives: 'lower', mechanics: 'lower',
  farmers: 'middle', bookkeepers: 'middle', bureaucrats: 'middle', clergymen: 'middle', officers: 'upper', merchants: 'middle', professionals: 'middle', proprietors: 'upper', gentry: 'upper',
};

/**
 * expectedWl(LP, p, lit, sub = 0) -> expected wealth level of profession p at literacy lit (owner Q6; 0..WL_MAX).
 * sub = the group's share of workers on subsistence plots (owner rule 3, 16 Dec 2026): their literacy term counts
 * SUB_LIT (reference 0.25), so the group's expectation is base + EXP_LIT x lit x (1 - (1 - SUB_LIT) x sub).
 */
export function expectedWl(LP, p, lit, sub = 0) {
  const base = P10.EXP_STRATA[LP.strata[p]] ?? P10.EXP_STRATA.lower;
  const k = 1 - (1 - P10.SUB_LIT) * Math.max(0, Math.min(1, sub));
  return Math.min(P10.WL_MAX, base + P10.EXP_LIT * Math.max(0, Math.min(1, lit)) * k);
}

/** fillWeeks(roi) -> weeks to fill a reserve at return roi = profit / costs (reference: 26 / 52 / 78, interpolated). */
export function fillWeeks(roi) {
  if (roi >= P10.ROI_HIGH) return P10.FILL_HIGH;
  if (roi <= P10.ROI_LOW) return P10.FILL_LOW;
  if (roi >= P10.ROI_MED) return P10.FILL_MED + (P10.FILL_HIGH - P10.FILL_MED) * (roi - P10.ROI_MED) / (P10.ROI_HIGH - P10.ROI_MED);
  return P10.FILL_LOW + (P10.FILL_MED - P10.FILL_LOW) * (roi - P10.ROI_LOW) / (P10.ROI_MED - P10.ROI_LOW);
}

/**
 * depositShare(reserveCap, profit, roi) -> share of this week's net profit kept in the reserve (reference): the share
 * that fills an empty reserve in fillWeeks(roi) weeks, clamped to 25-50% of the profit.
 */
export function depositShare(cap, profit, roi) {
  if (!(profit > 0)) return P10.DEP_MIN;
  const k = cap / (fillWeeks(roi) * profit);
  return Math.min(P10.DEP_MAX, Math.max(P10.DEP_MIN, k));
}

// Board per hired servant (goods.md: £0.68 a month): staple 1.1 rations, lodging 0.5 places, per su per month.
export const BOARD_STAPLE = 1.1;
export const BOARD_LODGING = 0.5;

/**
 * Per profession (s.1): PART workers per head, wage x anchor at start (null: plot / draw), save rate (Cottagers by
 * tier), saved from income above ('C0' | 'C1' | 'zero' | 'none'), seeks wage work, town (pays Lodging).
 * PW = PART / start work share (R2) for the population variant of the worker count.
 */
const PROF_ROWS = {
  cottagers:     { part: 0.45, ladder: null, rate: 0,    bline: 'C1',   seeks: false, town: false, pw: 0.45 / 0.56 },
  servants:      { part: 0.70, ladder: 1.125, rate: 0.03, bline: 'zero', seeks: true,  town: false, pw: 0.70 / 0.93 },
  hands:         { part: 0.45, ladder: 1.3,  rate: 0.02, bline: 'C0',   seeks: true,  town: true,  pw: 0.45 / 0.56 },
  // every wage ladder = V3 wage_weight x our Laborers' 1.3: machinists, clerks 1.5; farmers 2; engineers, shopkeepers 3; bureaucrats, academics 4 (Raymond 19 Dec 2026)
  farmers:       { part: 0.45, ladder: 2.6,  rate: 0.04, bline: 'C0',   seeks: true,  town: false, pw: 0.45 / 0.56 },
  operatives:    { part: 0.45, ladder: 1.95,  rate: 0.04, bline: 'C0',   seeks: true,  town: true,  pw: 0.45 / 0.56 },
  mechanics:     { part: 0.45, ladder: 3.9,  rate: 0.08, bline: 'C0',   seeks: true,  town: true,  pw: 0.45 / 0.56 },
  bookkeepers:   { part: 0.45, ladder: 1.95,  rate: 0.08, bline: 'C0',   seeks: true,  town: true,  pw: 0.45 / 0.56 },
  bureaucrats:   { part: 0.45, ladder: 5.2,  rate: 0.08, bline: 'C0',   seeks: true,  town: true,  pw: 0.45 / 0.56 },
  clergymen:     { part: 0.45, ladder: 3.9,  rate: 0.08, bline: 'C0',   seeks: true,  town: true,  pw: 0.45 / 0.56 },
  officers:      { part: 0.45, ladder: 6.5,  rate: 0.08, bline: 'C0',   seeks: true,  town: true,  pw: 0.45 / 0.56 },
  merchants:     { part: 0.45, ladder: 3.9,  rate: 0.15, bline: 'zero', seeks: true,  town: true,  pw: 0.45 / 0.56 },
  professionals: { part: 0.45, ladder: 5.2,  rate: 0.10, bline: 'zero', seeks: true,  town: true,  pw: 0.45 / 0.56 },
  proprietors:   { part: 0,    ladder: null, rate: 0,    bline: 'none', seeks: false, town: true,  pw: 0 },
  gentry:        { part: 0,    ladder: null, rate: 0,    bline: 'none', seeks: false, town: false, pw: 0 },
};
/** Cottager save rate by tier (0 plot-bound, 1 smallholders, 2 yeomen) and the tier bounds on r (s.6.1). */
export const CO_RATE = Object.freeze([0, 0.03, 0.08]);
export const CO_TIER_AT = Object.freeze([0.9, 1.3]);

/** Substitute donors per opening profession, in order (s.4.2 step 2). */
const DONORS = {
  hands: ['operatives', 'mechanics'],
  farmers: ['cottagers', 'hands'],
  operatives: ['hands', 'servants', 'mechanics'],
  bookkeepers: ['merchants', 'professionals'],
  bureaucrats: ['bookkeepers', 'merchants', 'professionals'],
  merchants: ['professionals'],
  clergymen: ['bookkeepers', 'professionals'],
  officers: ['bureaucrats', 'merchants'],
};

/** Victoria 3's stimulants, intoxicants and luxury drinks (pop_needs): below Hands, Cottagers and Servants buy half. */
const COMFORTS = new Set(['stimulants', 'intoxicants', 'luxury_drinks']);
/** Need multipliers M[p][need] (professions s.4); servants' staple / lodging / heat x (1 - e_sv) are applied at run time. */
const NEED_MULT = {
  cottagers: { lodging: 0, heat_and_light: 0.5 },
  farmers: { lodging: 0 },
  servants: { clothing: 0.5 },
  professionals: { services: 1.5 },
  proprietors: { modern_goods: 2 },
  gentry: { lodging: 0, fine_goods: 1.5, heat_and_light: 1.5, household_goods: 1.5 },
};
/** Domestic service per head at Comfortable / Prosperous (k = 2, 3; k <= 1: 0). Cottagers: yeomen only. */
const DS_ROWS = {
  mechanics: [0, 0.04], bookkeepers: [0.04, 0.08], merchants: [0.08, 0.15], professionals: [0.1, 0.2],
  proprietors: [0.3, 0.6], gentry: [0.5, 1.0],
};
export const DS_YEOMEN = Object.freeze([0.05, 0.05]);

export const LEVEL_KEYS = Object.freeze(['subsistence', 'basic', 'comfortable', 'prosperous']);

const cache = new WeakMap();

/**
 * labourParams(tables) -> LP (cached per tables object): model constants and per-profession arrays.
 * Without a professions table: one generic wage profession (index 0) so the household arrays (nProf = 1) still work.
 */
export function labourParams(tables) {
  let LP = cache.get(tables);
  if (LP) return LP;
  const test = !tables.methods;
  const rows = tables.professions?.rows ?? [];
  const nP = Math.max(1, rows.length);
  const ids = rows.length ? rows.map((r) => r.id) : ['workers'];
  const idx = (id) => { const i = ids.indexOf(id); return i; };
  const f64 = () => new Float64Array(nP);
  const PART = f64(), PW = f64(), LADDER = f64(), RATE = f64();
  const BLINE = new Int8Array(nP);           // 0 none, 1 C0, 2 C1, 3 zero
  const WP = new Uint8Array(nP), TOWN = new Uint8Array(nP), OWNER = new Uint8Array(nP);
  const strata = ids.map((id) => STRATA[id] ?? 'lower');
  const BL = { none: 0, C0: 1, C1: 2, zero: 3 };
  ids.forEach((id, p) => {
    const r = PROF_ROWS[id] ?? (rows.length ? { part: 0.45, ladder: null, rate: 0, bline: 'C0', seeks: false, town: false, pw: 0.45 / 0.56 }
      : { part: 1, ladder: 1, rate: 0, bline: 'C0', seeks: true, town: false, pw: 1 });
    PART[p] = test ? 1 : r.part;
    PW[p] = test ? 1 : r.pw;
    LADDER[p] = r.ladder === null ? 0 : test ? (id === 'servants' ? 0.9 : 1) : r.ladder;
    RATE[p] = r.rate;
    BLINE[p] = BL[r.bline];
    WP[p] = r.seeks ? 1 : 0;
    TOWN[p] = r.town ? 1 : 0;
    OWNER[p] = id === 'proprietors' || id === 'gentry' ? 1 : 0;
  });
  const co = idx('cottagers'), fm = idx('farmers'), bu = idx('bureaucrats'), sv = idx('servants'), ha = idx('hands');
  const op = idx('operatives'), pr = idx('proprietors'), ge = idx('gentry');
  const openingDonors = ids.map((id) => (DONORS[id] ?? []).map(idx).filter((q) => q >= 0));
  LP = {
    test, nP, ids, PART, PW, LADDER, RATE, BLINE, WP, TOWN, OWNER, openingDonors, donors: test ? openingDonors : ids.map(() => []), strata,
    co, fm, bu, sv, ha, op, pr, ge,
    svCap: idx(SERVANT_CAP_PROF),                    // servants' wage cap profession (PROVISIONAL)
    generic: ha >= 0 ? ha : 0,                       // staff prof -1 (test model generic worker): Laborers
    HPS: 1,
    RU_GOOD: test ? 1 : 0.24,
    RU_LODGING: 1,
    CREW: test ? 1 : 13,                 // a construction sector level's Hands (20 x the 0.65 staff per level, Raymond 18 Dec 2026)
    ANCHOR_WEEK: 2.4 * WF,
  };
  LP.needs = compileNeeds(tables, LP);
  cache.set(tables, LP);
  return LP;
}

/**
 * compileNeeds(tables, LP) -> { list, nSlots, staple, lodging, fine, Bq, mult, gate, DS }:
 * list[n] = { id, items: [{ kind: 'good'|'service', idx, weight, slot }], first slot } in table order (the
 * Services need is skipped in part A, s.12 issue 8); Bq[n*4+k] basket per head per month (null = 0); mult / gate per
 * profession x need (Gt at k <= 1, Cottagers' household gate by tier is applied at run time); DS[p*4+k].
 */
function compileNeeds(tables, LP) {
  const rows = tables.needs?.rows ?? [];
  const svc = tables.services?.rows ?? (tables.goods.rows.filter((r) => r.kind === 'freight' || r.kind === 'service'));
  const svcIdx = new Map(svc.map((r, k) => [r.id, k]));
  const list = [];
  let slot = 0;
  for (const r of rows) {
    if (!r.values && r.id === 'services') continue;                 // s.12 issue 8: no priced good in part A
    const items = [];
    for (const it of r.goods ?? []) {
      const isSvc = tables.services ? svcIdx.has(it.good) : false;
      const g = isSvc ? svcIdx.get(it.good) : tables.goods.index.get(it.good);
      if (g === undefined) continue;
      if (isSvc && it.good === 'service') continue;    // Domestic service: hired directly (s.8)
      items.push({ kind: isSvc ? 'service' : 'good', idx: g, weight: typeof it.weight === 'number' ? it.weight : 1,
        max: typeof it.max === 'number' ? it.max : 1, min: typeof it.min === 'number' ? it.min : 0, slot: slot++, id: it.good });
    }
    if (!items.length) continue;
    list.push({ id: r.id, items, values: r.values, lodging: r.id === 'lodging' });
  }
  const nN = list.length, nP = LP.nP;
  const Bq = new Float64Array(nN * 4);
  list.forEach((n, i) => {
    const row = rows.find((r) => r.id === n.id);
    LEVEL_KEYS.forEach((k, j) => { const v = row.basket?.[k]; Bq[i * 4 + j] = typeof v === 'number' ? v : 0; });
  });
  if (list.some(n => n.values)) {
    // Weekly quantities per thousand working adults in units of the default good.
    const packages = new Float64Array(100 * nN);
    list.forEach((n,i) => {
      if (n.values?.length !== 99) throw Error('Missing wealth schedule for '+n.id);
      const price = tables.goods.rows[n.items[0].idx].basePrice;
      for (let l=1;l<=99;l++) packages[l*nN+i] = n.values[l-1] * 0.035 / (10 * price);
      for (let k=0;k<4;k++) Bq[i*4+k] = packages[BASKET_WL[k]*nN+i];
    });
    const find = id => list.findIndex(n=>n.id===id);
    return {list,nN,nSlots:slot,Bq,packages,luxuryFood:find('luxury_food'),staple:find('staple_food'),lodging:-1,fine:find('fine_goods'),
      household:find('household_goods'),v3:list.map(n=>[rows.find(r=>r.id===n.id).key])};
  }
  const mult = new Float64Array(nP * nN).fill(1), gate = new Float64Array(nP * nN).fill(1);
  const DS = new Float64Array(nP * 4);
  const ord = (id) => LP.ids.indexOf(id);
  LP.ids.forEach((pid, p) => {
    list.forEach((n, i) => {
      const m = NEED_MULT[pid]?.[n.id];
      if (m !== undefined) mult[p * nN + i] = m;
      if (n.lodging && !LP.TOWN[p] && pid !== 'servants') mult[p * nN + i] = 0;   // town = no: no Lodging
      if (n.id === 'household_goods') {
        gate[p * nN + i] = p >= ord('operatives') && ord('operatives') >= 0 ? 1
          : ['farmers', 'servants', 'hands'].includes(pid) ? 0.5 : pid === 'cottagers' ? 0 : 1;
      } else if (COMFORTS.has(n.id)) {
        gate[p * nN + i] = p >= ord('hands') && ord('hands') >= 0 ? 1
          : ['cottagers', 'servants'].includes(pid) ? 0.5 : 1;
      }
    });
    const ds = DS_ROWS[pid];
    if (ds) { DS[p * 4 + 2] = ds[0]; DS[p * 4 + 3] = ds[1]; }
  });
  const find = (id) => list.findIndex((n) => n.id === id);
  return {
    list, nN, nSlots: slot, Bq, mult, gate, DS,
    staple: find('staple_food'), lodging: find('lodging'), fine: find('fine_goods'), v3: list.map((n) => V3_NEEDS_OF[n.id] ?? []),
    household: find('household_goods'),
  };
}

/** startWage(tables, LP, s, p) -> w0 before floors: test model states wageWeek x ladder; full ANCHOR_WEEK x ladder. */
export function startWage(tables, LP, s, p) {
  if (!(LP.LADDER[p] > 0)) return 0;
  const ww = tables.states.rows[s].wageWeek;
  if (LP.test && typeof ww === 'number') return ww * LP.LADDER[p];
  if (LP.test) return LP.ANCHOR_WEEK * LP.LADDER[p] / par0OfState(tables, s);   // P8-start s.8.4: the old anchor (test model)
  return piWeek(tables, s) * LP.LADDER[p];                                       // DEPEASANTING s.2: seeds in PI
}

/** landFactor(tables, s) -> 1.3 in frontier_union and unclaimed states (dear labour), else 1 (DEPEASANTING unit note). */
export function landFactor(tables, s) {
  const n = tables.nations.index.get(tables.states.rows[s].nation), r = n === undefined ? null : tables.nations.rows[n];
  return r && (r.archetype === 'frontier_union' || r.id === 'unclaimed') ? DEP.LAND_FACTOR : 1;
}

/** piWeek(tables, s) -> 1 PI in the state's own money a week: PI_SHARE x ANCHOR_WEEK (the old farm-laborer start wage) ÷ par0 x land factor. */
export function piWeek(tables, s) {
  return DEP.PI_SHARE * (2.4 * WF) / par0OfState(tables, s) * landFactor(tables, s);
}

/** par0OfState(tables, s) -> nations row par0 of state s's nation (P8-map s.4.1), 1 when absent. */
export function par0OfState(tables, s) {
  const n = tables.nations.index.get(tables.states.rows[s].nation);
  const v = n === undefined ? undefined : tables.nations.rows[n].par0;
  return typeof v === 'number' && v > 0 ? v : 1;
}

/** stapleGood(tables, LP) -> goods index of the staple (first good of staple_food), else grain, else -1. */
export function stapleGood(tables, LP) {
  const n = LP.needs.staple;
  if (n >= 0) { const it = LP.needs.list[n].items[0]; if (it.kind === 'good') return it.idx; }
  return tables.goods.index.get('grain') ?? -1;
}

/**
 * plotYieldDep(tables, LP, s, dues, cot) -> plot output per peasant su per week at fertility 1 for tables without the plot grain row
 * (plots.js plotGrainRate, Victoria 3's subsistence grain, replaces it; DEPEASANTING s.2): y in PI with
 * (1 - dues) y + cot = 1, cot = the cottage industry's income per peasant at base prices in PI (plots.js cottageStart; default
 * CASH_PI for tables without the cottage row), in staple at the local base price (a fixed output per peasant: no crowding,
 * arable land as in V3).
 */
export function plotYieldDep(tables, LP, s, dues, cot = DEP.CASH_PI) {
  const g = stapleGood(tables, LP);
  if (g < 0) return 0;
  const base = (tables.goods.rows[g].basePrice ?? 1) / par0OfState(tables, s);
  const y = Math.max(0, 1 - cot) / (1 - dues);
  return y * piWeek(tables, s) / base;
}

/** plotYieldOf(tables, LP, s) -> plot output per Cottager su per week at fertility 1 (s.6.1; start w0, base price). */
export function plotYieldOf(tables, LP, s) {
  const g = stapleGood(tables, LP);
  if (g < 0 || LP.ha < 0) return 0;
  const base = (tables.goods.rows[g].basePrice ?? 1) / par0OfState(tables, s); // local base (P8 s.8.4)
  return PLOT_SHARE * startWage(tables, LP, s, LP.ha) / base;
}
