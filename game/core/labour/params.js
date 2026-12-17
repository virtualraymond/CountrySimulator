// P4-labour constants and the per-profession table (specs/P4-labour.md s.1, Reconcile R1, R2; INDEX Q1).
// Units: heads in thousands (R1); staff, openings and workers in staff units (su); money per su per week.
// Test model = tables without a `methods` table (maps/testmodel): PART 1, wages from the states row wageWeek, RU_GOOD 1,
// no lodging, no shop trade, CREW 1.

export const WF = 12 / 52;                  // month -> week
export const KEEP = 0.35;                   // production staff kept when run < 0.35 (labour s.4)
export const RISE = 0.25;                   // share of the gap to target closed per week (up)
export const STICKY = 0.99;                 // wage >= STICKY x wage at month start
// Q1 (decided 16 Dec 2026, PROVISIONAL): the wage-share target starts at 0.75 (the test model's value) and the
// half-rate down-drift patch (0.0015, only when L > D) is dropped: down-drift at the full 0.003 a month.
export const SHARE = 0.75;                  // statistics / explain only: no wage drifts toward a share any more (DEPEASANTING s.2)
export const GUARD = 0.9;                   // no market raise when the state's share12 >= GUARD (s.12 issue 3)
export const MIX_STEP = 0.10;               // within-need shares move 10% to target a month
export const OWNERS_SPEND_WEEK = 0.06 * WF; // owners' draw (Phase 1 rate, kept)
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
/**
 * Plot dues by land tenure law step (nations.landTenure: 0 bonded, 1 estates, 2 common land, 3 settlers' grants). NOT
 * used by the game: owner decision (a) of 16 Dec 2026, family plots owe no dues (land tax only; plots are subsistence,
 * owner rule 3). Kept for tools/seedsolve.js, the pre-P10 seed solver.
 */
export const DUES = Object.freeze([0.40, 0.25, 0, 0]);
/** Wage-share target step by Combination law (nations.combination: 0 banned, 1 tolerated, 2 recognised). */
export const COMBINATION_SHARE = Object.freeze([-0.05, 0, 0.05]);
export const WAGE_BOARDS_STEP = 3;          // nations.hours step "Wage boards": SHARE + 0.03 (R8)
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
  PRICE_WEEKS: 13,           // the staple price a peasant's plot income is valued at: a 13-week average (s.2)
  CAP_SHARE: 0.6,            // cottage fabric <= 60% of the state's start fabric demand (s.4)
  TAPER_HI: 0.6, TAPER_LO: 0.4,   // cottage output: full at 60% of the base fabric price, zero at 40% (s.4)
  QUOTA: 0.002,              // Serfdom: at most 0.2% of peasant workers leave a week (s.5)
  REDEEM: 0.125, REDEEM_WEEKS: 1040,   // leaving Serfdom: 12.5% of plot product for 20 years, in kind (s.5)
  SITE_MAX: 0.30,            // at most 30% of a state's peasant workers on construction sites (s.6)
  VAC_WEEKS: 4,              // a wage rises when vacancies stay open 4 weeks with no candidate (s.2)
  FLOOR_MULT: 1.1,           // country floor: no wage below 1.1 x peasant income, states with peasants only (s.2)
  SPARE_MULT: 3, HOME_MONTH: 0.005, HOME_LOAD: 0.9,   // Homesteading: spare land 3 x start P0; 0.5% a month while P > 0.9 P0 (s.5)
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
  UNDER_STAFF: 0.5,          // owner answer M5 (16 Dec 2026): under 50% of need a building steers by its full-run
                             // margin at today's prices (expectedWeek), not the EMAs of a week it barely worked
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
  // Owner decision 16 Dec 2026: 99 levels as in the reference game (one step changes a poor group's spending by ~4-6%,
  // was 10-15% at 40 levels). λ (basket position 0..4) = wl ÷ WL_PER, WL_PER = 99 / 4 = 24.75 levels a table basket
  // (the four baskets sit at wl 24.75 / 49.5 / 74.25 / 99).
  WL_MAX: 99, WL_PER: 24.75,
  FE_RATE: 0.25, SOL_HUNGER: 50, SOL_FAMINE_CAP: 24,   // V3WAY s.4: fed share fE moves 25% a week to foodFill; sol = wl - 50 (1 - fE), <= 24 in famine
  WL_EMA: 0.25,              // own (spec s.2): spendable income smoothed over ~4 weeks before levels move
  CLIMB: 1.02, HOLD: 0.98, UP_K: 0.2, DOWN_K: 0.1, DEEP: 0.75, DEEP_K: 0.5,   // reference level steps
  // Expected living standard (owner Q6): reference = strata base 5 / 10 / 15 + 5 x literacy, on a scale whose starving
  // line is 5 and struggling line 10. Own (units): our Subsistence basket (λ 1) is the starving line and Basic (λ 2)
  // the struggling line, so the bases are λ 1 / 2 / 3 + λ 1 x literacy, in levels x WL_PER (24.75): lower 24.75, middle
  // 49.5, upper 74.25, + 24.75 x literacy (the same baskets as at 40 levels; fractional on purpose, rho is a ratio).
  EXP_STRATA: Object.freeze({ lower: 24.75, middle: 49.5, upper: 74.25 }), EXP_LIT: 24.75,
  PLOT_RATE: 0.10, PLOT_FRICTION: 0.03,          // own (spec s.2): plots take 10% of the excess jobless a week
  PLOT_BASE: 0.10, PLOT_CAP: 4,                  // own (spec s.2): plot land of a rural state, hard cap 4 x P0
  PLOT_SETTLE: 0.28,                             // Raymond 17 Dec (collapse item 7): wage workers on the plot become
                                                 // Peasants after ~13 weeks: 1 - e^(-52/12/13) = 0.28 of them a month
  RURAL_SHARE: 0.5,                              // own (spec s.2)
  SUB_LIT: 0.25,             // reference (owner rule 3, 16 Dec 2026): literacy adds only 25% as much to the expected
                             // level of people on subsistence plots
});
/** Strata per profession (expected living standard, owner Q6); reference: labourers / machinists lower, clerks /
 * shopkeepers / engineers middle, owners upper. Our mechanics (fitters, smiths) sit with the reference machinists. */
const STRATA = {
  cottagers: 'lower', farmhands: 'lower', servants: 'lower', hands: 'lower', operatives: 'lower', mechanics: 'lower',
  bookkeepers: 'middle', merchants: 'middle', professionals: 'middle', proprietors: 'upper', gentry: 'upper',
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
  farmhands:     { part: 0.45, ladder: 1.15, rate: 0.01, bline: 'C0',   seeks: true,  town: false, pw: 0.45 / 0.56 },
  servants:      { part: 0.70, ladder: 1.125, rate: 0.03, bline: 'zero', seeks: true,  town: false, pw: 0.70 / 0.93 },
  hands:         { part: 0.45, ladder: 1.3,  rate: 0.02, bline: 'C0',   seeks: true,  town: true,  pw: 0.45 / 0.56 },
  operatives:    { part: 0.45, ladder: 1.6,  rate: 0.04, bline: 'C0',   seeks: true,  town: true,  pw: 0.45 / 0.56 },
  mechanics:     { part: 0.45, ladder: 2.2,  rate: 0.08, bline: 'C0',   seeks: true,  town: true,  pw: 0.45 / 0.56 },
  bookkeepers:   { part: 0.45, ladder: 1.8,  rate: 0.08, bline: 'C0',   seeks: true,  town: true,  pw: 0.45 / 0.56 },
  merchants:     { part: 0.45, ladder: 2.0,  rate: 0.15, bline: 'zero', seeks: true,  town: true,  pw: 0.45 / 0.56 },
  professionals: { part: 0.45, ladder: 3.0,  rate: 0.10, bline: 'zero', seeks: true,  town: true,  pw: 0.45 / 0.56 },
  proprietors:   { part: 0,    ladder: null, rate: 0,    bline: 'none', seeks: false, town: true,  pw: 0 },
  gentry:        { part: 0,    ladder: null, rate: 0,    bline: 'none', seeks: false, town: false, pw: 0 },
};
/** Cottager save rate by tier (0 plot-bound, 1 smallholders, 2 yeomen) and the tier bounds on r (s.6.1). */
export const CO_RATE = Object.freeze([0, 0.03, 0.08]);
export const CO_TIER_AT = Object.freeze([0.9, 1.3]);

/** Substitute donors per opening profession, in order (s.4.2 step 2). */
const DONORS = {
  farmhands: ['hands', 'operatives', 'mechanics'],
  hands: ['operatives', 'mechanics'],
  operatives: ['hands', 'farmhands', 'servants', 'mechanics'],
  bookkeepers: ['merchants', 'professionals'],
  merchants: ['professionals'],
};

/** Need multipliers M[p][need] (professions s.4); servants' staple / lodging / heat x (1 - e_sv) are applied at run time. */
const NEED_MULT = {
  cottagers: { lodging: 0, heat_and_light: 0.5 },
  farmhands: { lodging: 0 },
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
/** Need ids whose goods carry shop trade (s.5.2): staple 0.05; made consumer goods 0.2; heat, lodging, services 0. */
const SHOP_MADE_NEEDS = new Set(['clothing', 'household_goods', 'small_comforts', 'fine_goods', 'modern_goods']);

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
  const co = idx('cottagers'), fa = idx('farmhands'), sv = idx('servants'), ha = idx('hands');
  const op = idx('operatives'), pr = idx('proprietors'), ge = idx('gentry');
  const donors = ids.map((id) => (DONORS[id] ?? []).map(idx).filter((q) => q >= 0));
  const svcIds = (tables.services?.rows ?? []).map((r) => r.id);
  LP = {
    test, nP, ids, PART, PW, LADDER, RATE, BLINE, WP, TOWN, OWNER, donors, strata,
    co, fa, sv, ha, op, pr, ge,
    svCap: idx(SERVANT_CAP_PROF),                    // servants' wage cap profession (PROVISIONAL)
    generic: fa >= 0 ? fa : 0,                       // staff prof -1 (test model generic worker): Farmhands
    HPS: 1,
    RU_GOOD: test ? 1 : 0.24,
    RU_LODGING: 1,
    CREW: test ? 1 : 20,
    SHOP_MADE: test || !svcIds.includes('shoptrade') ? 0 : 0.2,
    SHOP_STAPLE: test || !svcIds.includes('shoptrade') ? 0 : 0.05,
    ANCHOR_WEEK: 2.4 * WF,
  };
  LP.needs = compileNeeds(tables, LP);
  cache.set(tables, LP);
  return LP;
}

/**
 * compileNeeds(tables, LP) -> { list, nSlots, staple, lodging, fine, Bq, mult, gate, DS }:
 * list[n] = { id, items: [{ kind: 'good'|'service', idx, weight, slot, shop }], first slot } in table order (the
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
    if (r.id === 'services') continue;                 // s.12 issue 8: no priced good in part A
    const items = [];
    for (const it of r.goods ?? []) {
      const isSvc = tables.services ? svcIdx.has(it.good) : false;
      const g = isSvc ? svcIdx.get(it.good) : tables.goods.index.get(it.good);
      if (g === undefined) continue;
      if (isSvc && it.good === 'service') continue;    // Domestic service: hired directly (s.8)
      const shop = r.id === 'staple_food' ? LP.SHOP_STAPLE : SHOP_MADE_NEEDS.has(r.id) ? LP.SHOP_MADE : 0;
      items.push({ kind: isSvc ? 'service' : 'good', idx: g, weight: typeof it.weight === 'number' ? it.weight : 1, slot: slot++, shop, id: it.good });
    }
    if (!items.length) continue;
    list.push({ id: r.id, items, lodging: r.id === 'lodging' });
  }
  const nN = list.length, nP = LP.nP;
  const Bq = new Float64Array(nN * 4);
  list.forEach((n, i) => {
    const row = rows.find((r) => r.id === n.id);
    LEVEL_KEYS.forEach((k, j) => { const v = row.basket?.[k]; Bq[i * 4 + j] = typeof v === 'number' ? v : 0; });
  });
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
          : ['farmhands', 'servants', 'hands'].includes(pid) ? 0.5 : pid === 'cottagers' ? 0 : 1;
      } else if (n.id === 'small_comforts') {
        gate[p * nN + i] = p >= ord('hands') && ord('hands') >= 0 ? 1
          : ['cottagers', 'farmhands', 'servants'].includes(pid) ? 0.5 : 1;
      }
    });
    const ds = DS_ROWS[pid];
    if (ds) { DS[p * 4 + 2] = ds[0]; DS[p * 4 + 3] = ds[1]; }
  });
  const find = (id) => list.findIndex((n) => n.id === id);
  return {
    list, nN, nSlots: slot, Bq, mult, gate, DS,
    staple: find('staple_food'), lodging: find('lodging'), fine: find('fine_goods'),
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
function par0OfState(tables, s) {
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
 * plotYieldDep(tables, LP, s, c, dues) -> plot output per peasant su per week at fertility 1 (DEPEASANTING s.2): y in PI
 * with (1 - dues) y sqrt(c) + 0.1 = 1 (c < 1) or (1 - dues) y + 0.1 = 1 (c >= 1), in staple at the local base price.
 */
export function plotYieldDep(tables, LP, s, c, dues) {
  const g = stapleGood(tables, LP);
  if (g < 0) return 0;
  const base = (tables.goods.rows[g].basePrice ?? 1) / par0OfState(tables, s);
  const y = (1 - DEP.CASH_PI) / ((1 - dues) * (c < 1 ? Math.sqrt(Math.max(c, 1e-9)) : 1));
  return y * piWeek(tables, s) / base;
}

/** plotYieldOf(tables, LP, s) -> plot output per Cottager su per week at fertility 1 (s.6.1; start w0, base price). */
export function plotYieldOf(tables, LP, s) {
  const g = stapleGood(tables, LP);
  if (g < 0 || LP.fa < 0) return 0;
  const base = (tables.goods.rows[g].basePrice ?? 1) / par0OfState(tables, s); // local base (P8 s.8.4)
  return PLOT_SHARE * startWage(tables, LP, s, LP.fa) / base;
}
