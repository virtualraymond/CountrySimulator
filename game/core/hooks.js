// Cross-phase hooks (specs/INDEX.md s.3, R16). Wave 0 put every call site into the P1-P3 files; the owning package
// registers its function from its own module at import time (registerHooks({ name: fn })), so no wave-1 package
// edits a P1-P3 line. The defaults below leave the Phase 1-3 game exactly as it was (multipliers 1, additions 0).
//
// Rules: a hook reads the world and returns a number / flag, or records a note in the owner's own state. A hook
// never moves money or goods (that stays in pay / payAcross / bankOp and the stock helpers at the call site).
// Registered by (INDEX s.3): P5-budget runCap, noteIncome, noteBuy, reliefPerWorker, taxActPassed;
// P5-politics outMult, offerMult, priceCap, tariffFactor, tariffMonth, confAdd, confSpeed, noteFailure, lendOpen,
// premiumAdd, bondRefuse, investMult, hurdleAdd, privateInvest, lawWageFloor, budgetAct, pushLaws;
// P4-population rentCap; P6-paths onRegimeFall, mark, startCommission.

/** Income bands for noteIncome (= P5-budget BAND: lower = wages and crews by state, upper = owners' payouts by nation). */
export const INCOME = Object.freeze({ LOWER: 0, MIDDLE: 1, UPPER: 2 });

const DEFAULTS = Object.freeze({
  // ---- production (core/production.js)
  /** runCap(world, b) -> cap on building b's planned run this week (P5-budget lines; 1 = no cap). production.plan. */
  runCap: () => 1,
  /** outMult(world, s, b) -> output multiplier of building b in state s (P5-politics unrest, laws). production.postSells. */
  outMult: () => 1,
  /** blocOut(world, tables, bd) -> output multiplier of building bd from its nation's Power Bloc principles (1 = none; politics/principles.js). production.postSells / postServiceSells. */
  blocOut: () => 1,
  /** offerMult(world, s, b) -> share of b's offer posted (the rest stays held, P5-politics). production.postSells. */
  offerMult: () => 1,
  // ---- income and purchases
  /** noteIncome(world, band, id, amount): band INCOME.LOWER (id = state: wages, crews) or UPPER (id = nation: payouts). */
  noteIncome: () => {},
  /** noteBuy(world, s, g, cost): households of state s paid cost for good g (P5-budget duty base). households.noteBuy. */
  noteBuy: () => {},
  // ---- market prices
  /** priceCap(world, s, g) -> highest price of good g in state s this week (P5-politics price ceilings; Infinity = none). */
  priceCap: () => Infinity,
  /** rentCap(world, s) -> cap on the lodging price in state s, 0 = none (P4-population Housing law). services.js. */
  rentCap: () => 0,
  // ---- trade (core/trade/tariffs.js)
  /**
   * tariffFactor(world, importer, exporter, g) -> { level, factor, war }: rate = (TARIFF_LEVELS[level] + protect + war)
   * x factor. Default: the importer's own law level, no agreement, no tariff war (P5-politics customs unions, treaties).
   */
  tariffFactor: (world, importer) => ({ level: world.nations.tariffLevel[importer], factor: 1, war: 0 }),
  /** tariffMonth(world, n, duty): a duty charged to nation n's treasury (P5-politics diplo.tariffMonth). chargeTariff. */
  tariffMonth: () => {},
  // ---- banks (core/finance/banks.js)
  /** confAdd(world, n) -> points added to the confidence target (P5-politics moods and unrest). */
  confAdd: () => 0,
  /** confSpeed(world, n) -> multiplier of the monthly confidence step (P5-politics Press law). */
  confSpeed: () => 1,
  /** noteFailure(world, n, cutShare): a bank failure in n cut deposits by cutShare (P5-politics memories, windows). */
  noteFailure: () => {},
  /** lendOpen(world, m, n) -> banks / owners of m may lend to, buy bonds of, invest in n (P5-politics relations, embargo). */
  lendOpen: () => true,
  // ---- bonds (core/finance/bonds.js)
  /** premiumAdd(world, n) -> extra bond premium (yearly share) of nation n (P5-politics Exchange mood). */
  premiumAdd: () => 0,
  /** bondRefuse(world, n) -> home banks refuse n's new bonds this week (P5-politics run on the treasury). */
  bondRefuse: () => false,
  // ---- investment (core/finance/investment.js)
  /** investMult(world, n) -> multiplier of the owners' monthly commit cap of nation n (P5-politics). */
  investMult: () => 1,
  /** hurdleAdd(world, n) -> points (yearly share) added to the investors' hurdle in n (P5-politics laws). */
  hurdleAdd: () => 0,
  /** privateInvest(world, n) -> 0 stops private starts in n (Planned economy), 1 allows them (P5-politics). */
  privateInvest: () => 1,
  // ---- wage floors (called by P4-labour's updateWages)
  /** reliefPerWorker(world, s, p) -> the weekly income welfare tops a worker of profession p in s up to (0 if the step in force does not insure p); not a wage floor (P5-budget). */
  reliefPerWorker: () => 0,
  /** lawWageFloor(world, s, p) -> wage floor of profession p in s from laws: max(minWage, union) (P5-politics); 0 = none. */
  lawWageFloor: () => 0,
  // ---- politics <-> budget <-> progress
  /** taxActPassed(ctx, n, tax): the budget act for tax passed (P5-budget switches the tax on). */
  taxActPassed: () => {},
  /** budgetAct(ctx, n, tax) -> 'pass' | 'campaign' (P5-politics; first switch-on of a tax). */
  budgetAct: () => 'pass',
  /** onRegimeFall(ctx, n, how): the regime of n fell (P6-paths losses). */
  onRegimeFall: () => {},
  /** mark(ctx, n, kind): a Stability mark for n (P6-paths). */
  mark: () => {},
  /** pushLaws(ctx, n, steps): move law groups toward the winners (P5-politics). */
  pushLaws: () => {},
  /** startCommission(ctx, n, until, creditor): a debt commission on n until week `until` (P6-paths losses). */
  startCommission: () => {},
});

/** The live hook table. Call sites read HOOKS.<name>(...) every time (never cache the function). */
export const HOOKS = { ...DEFAULTS };

/** registerHooks({ name: fn, ... }): an owner installs its hooks (unknown names throw: a typo must not pass silently). */
export function registerHooks(obj) {
  for (const [k, fn] of Object.entries(obj)) {
    if (!(k in DEFAULTS)) throw new Error(`registerHooks: unknown hook "${k}"`);
    if (typeof fn !== 'function') throw new Error(`registerHooks: hook "${k}" is not a function`);
    HOOKS[k] = fn;
  }
}

/** resetHooks(names?): back to the defaults (tests). */
export function resetHooks(names = Object.keys(DEFAULTS)) {
  for (const k of names) HOOKS[k] = DEFAULTS[k];
}

export const HOOK_DEFAULTS = DEFAULTS;
