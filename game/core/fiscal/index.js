// Budget, taxes, bond use, works programme (P5-budget; specs/P5-budget.md and its Reconcile block).
//   initFiscal(world, tables): createSim after initFinance (finance on; createSim({ fiscal: false }) skips it).
//   fiscalWeekly(ctx): stage 6.3b (stages/finance.js), between banks.service and bonds.weekly, in the order of s.4:
//     (1) taxes collected; (2) line caps for next week, public-building bonus, poor relief, interest booked;
//     (3) month end: unemployment ring, works switch / target / sites / funding, repayment;
//     issue_bond orders (every week); (4) interest and tax rings, year-end values.
//   COMMANDS: set_tax_on, set_tax, set_duty, set_spending, set_works, set_repay, repay_now, issue_bond (s.7). Commands only
//   set fields; money moves at 6.3b. The M09 default card are answered with event_choose (R9).
//   Phase 10 scope-gaps (INDEX s.7): state_build (statebuild.js: state works queue, named levee / irrigation projects),
//   set_stamp and nudge (levies.js: stamp duties T-31 / T-36, subsidy, licence fee, guarantee, invitation),
//   lend_abroad (abroad.js: government loans abroad). Their weekly steps run at 6.3b after the taxes (stamps, nudges,
//   projects, loans); the queue starts and funds at the month end after the works programme.
// Hooks registered here (INDEX s.3): runCap, noteIncome, noteBuy, reliefPerWorker, taxActPassed.

import { HOLDER } from '../money.js';
import { MONTH_WEEKS } from '../state.js';
import { registerHooks, HOOKS } from '../hooks.js';
import * as bonds from '../finance/bonds.js';
import { mintMoney } from '../finance/currency.js';
import { TAX, N_TAX, N_TAX_SLOTS, N_BAND, LINE, N_LINE, RATE, FISCAL, DUTY_GOODS, TAX_IDS, BAND_IDS, LINE_IDS } from './consts.js';
import { collectWeekly, noteIncome, noteDuty, taxOpen, quarterOf, Wf, collection } from './taxes.js';
import { runCaps, payBonus, payRelief, repay, monthRing, clampLevels, capOf, bookSpend, interestWeek,
  isPublicRow, stateOwnedRow, reliefPerWorker, capped, capToRevenue, ensureMonth, spellPartial, noteObligations, OBL_LINES } from './budget.js';
import { aiSwitch, target, fund } from './works.js';
import './events.js';                                    // registers the M09 card handler
import * as stateBuild from './statebuild.js';
import * as levies from './levies.js';
import { nationalize } from './nationalize.js';
import * as abroad from './abroad.js';
import { stepSize as ssStepSize } from './socialSecurity.js';

export { TAX, BAND, LINE } from './consts.js';

const WEEKS_YEAR = 52;
/**
 * Minting (Raymond, 17 Dec 2026; Victoria 3's rule: base_values country_minting_add + country_gdp x GDP ÷
 * COUNTRY_GDP_MODIFIER_DIVISOR, capped at COUNTRY_GDP_MODIFIER_MAX_MULTIPLIER). Each week every nation's treasury
 * gets the larger of MINT.PER_STATE for each state it owns and outputYear ÷ MINT.GDP_DIVISOR (at most MINT.GDP_CAP):
 * the per-state floor, the output share takes over as the economy grows (Raymond, 17 Dec 2026). V3's money amounts are
 * scaled into ours by V3_MONEY, the factor every V3 good's cost carries in our base prices (tools/methods-gen.js
 * V3_PRICE): the floor is V3's 500 (static_modifiers/00_code_static_modifiers.txt base_values country_minting_add)
 * and the cap V3's 200,000 (defines COUNTRY_GDP_MODIFIER_MAX_MULTIPLIER), both in our money; the ÷ 1,000 is a ratio
 * and stays (Raymond, 19 Dec 2026). It is new money
 * without metal (currency.mintMoney; Raymond, 19 Dec 2026): vault gold and the world's gold stock are untouched.
 * flows.mintWeek[n] records the week's minting for the budget screens (reset with the other flows each week).
 */
export const V3_MONEY = 0.035;   // our money = V3's x 0.035: every V3 good's basePrice here is its V3 cost x 0.035
export const MINT = Object.freeze({ PER_STATE: 500 * V3_MONEY, GDP_DIVISOR: 1000, GDP_CAP: 200000 * V3_MONEY });

/** mintingWeek(world, n, states) -> the week's minting for nation n (own currency). */
export function mintingWeek(world, n, states) {
  const out = world.nations.outputYear?.[n] ?? 0;
  return Math.max(states * MINT.PER_STATE, Math.min(MINT.GDP_CAP, Math.max(0, out) / MINT.GDP_DIVISOR));
}

/** mintWeekly(ctx): every nation's minting into its treasury; off while banks are off (warm-up stage A, test maps). */
export function mintWeekly(ctx) {
  const w = ctx.world;
  if (!w.fin?.on || !w.continent?.bullion) return;
  const nat = w.states.nation, nN = w.dims.nNations, k = new Float64Array(nN);
  if (!w.flows.mintWeek || w.flows.mintWeek.length !== nN) w.flows.mintWeek = new Float64Array(nN);
  for (let s = 0; s < nat.length; s++) if (nat[s] >= 0 && nat[s] < nN) k[nat[s]]++;
  for (let n = 0; n < nN; n++) {
    const v = mintingWeek(w, n, k[n]);
    if (v > 0) { mintMoney(ctx, n, v, HOLDER.TREASURY, n); w.flows.mintWeek[n] += v; }
  }
}

/**
 * initFiscal(world, tables): world.fiscal (s.2), the law mirrors nations.publicSpending / poorRelief when absent (R8),
 * the flows the taxes and lines book into, line fields on every building (runCap, profitMonth), public rows
 * TREASURY-owned (R11). Start taxes: head, land, duty on where the gate is open (no ramp: onWeek -1).
 */
export function initFiscal(world, tables) {
  const { nNations: nN, nStates: nS, nGoods: nG } = world.dims;
  const nat = world.nations, rows = tables.nations.rows;
  const testTech = new Uint8Array(nN * N_TAX);
  for (let n = 0; n < nN; n++) for (let t = 0; t < N_TAX; t++) testTech[n * N_TAX + t] = t <= TAX.DUTY ? 1 : 0;
  const F = {
    testTech, landPerWorker: true,
    on: new Uint8Array(nN * N_TAX), passed: new Uint8Array(nN * N_TAX), onWeek: new Int32Array(nN * N_TAX).fill(-1),
    rate: new Float64Array(nN * N_TAX), band: new Float64Array(nN * N_BAND), duty: new Float64Array(nN * nG),
    lastQ: new Int32Array(nN * N_TAX).fill(-1),
    level: new Float64Array(nN * N_LINE), pace: new Float64Array(nN).fill(FISCAL.PACE),
    keep: new Float64Array(nN).fill(FISCAL.BUFFER_WEEKS),
    works: new Uint8Array(nN), auto: new Uint8Array(nN).fill(1),
    jobs: new Float64Array(nS), uOverride: new Float64Array(nS).fill(-1), // -1 = no override (NaN would break the finite check)
    uRing: new Float64Array(nN * 12), uCount: new Int32Array(nN), avg3Prev: new Float64Array(nN),
    capBonus: new Float64Array(nS), collect: new Float64Array(nS).fill(FISCAL.COLLECT_BASE),
    wf: new Float64Array(nS),                          // Farmhand wage per week, cached at 6.3b (hooks get no tables)
    effRate: new Float64Array(nN * N_TAX),
    crisis: new Uint8Array(nN), crisisQ: new Int32Array(nN).fill(-1), defaultOpen: new Int32Array(nN).fill(-1),
    forced: new Uint8Array(nN),
    revTotal: new Float64Array(nN * N_TAX_SLOTS), baseTotal: new Float64Array(nN * N_TAX_SLOTS),
    spendTotal: new Float64Array(nN * N_LINE), spendMonth: new Float64Array(nN), obl4: new Float64Array(nN * OBL_LINES.length * 4),
    lineMonth: new Float64Array(nN), siteMonth: new Float64Array(nN),   // the month's lines 0-7 / site spending (answer M5)
    worksIssued: new Float64Array(nN), worksPaid: new Float64Array(nN),
    repaying: new Uint8Array(nN), repayOrder: new Float64Array(nN), issueOrders: [],
    need: new Float64Array(nN * N_LINE),
    interestYear: new Float64Array(nN), taxYear: new Float64Array(nN),
    taxAvg: new Float64Array(nN), intAvg: new Float64Array(nN), taxSet: new Uint8Array(nN), intSet: new Uint8Array(nN),   // V3WAY s.3: 13-week averages (xbar), set at the first week
    interestPrev: new Float64Array(nN), taxPrev: new Float64Array(nN),
    intRing: new Float64Array(nN * WEEKS_YEAR), taxRing: new Float64Array(nN * WEEKS_YEAR),
    capital: new Int32Array(nN).fill(-1), tariffState: new Uint8Array(nS),
  };
  world.fiscal = F;
  // law mirrors (R8: P5-politics owns them; created here with the defaults when absent, never written after start)
  if (!nat.publicSpending) nat.publicSpending = Int8Array.from(rows, (r) => lawStep(r.publicSpending, 0, 2));
  if (!nat.poorRelief) nat.poorRelief = Int8Array.from(rows, (r) => lawStep(r.poorRelief, 1, 3));
  // flows (zeroed by the tick)
  world.flows.taxWeek = new Float64Array(nN * N_TAX_SLOTS);
  world.flows.spendWeek = new Float64Array(nN * N_LINE);
  world.flows.wageBase = new Float64Array(nS);
  world.flows.payoutBase = new Float64Array(nN);
  world.flows.dutyBase = new Float64Array(nS);
  // capital state (effRate) and port / border states (tariff need points)
  const stIdx = tables.states.index;
  for (let n = 0; n < nN; n++) {
    const c = rows[n].capital != null ? stIdx.get(rows[n].capital) : undefined;
    F.capital[n] = c !== undefined ? c : world.states.nation.indexOf(n);
  }
  for (let s = 0; s < nS; s++) {
    const r = tables.states.rows[s];
    if (r.harbour > 0 || r.port > 0 || r.seaZone) F.tariffState[s] = 1;
  }
  for (const l of tables.legs?.rows ?? []) {
    if (!l.border) continue;
    for (const id of [l.from, l.to]) { const s = stIdx.get(id); if (s !== undefined) F.tariffState[s] = 1; }
  }
  // taxes, rates, duties, lines
  const dutyG = DUTY_GOODS.map((id) => tables.goods.index.get(id)).filter((g) => g !== undefined);
  for (let n = 0; n < nN; n++) {
    for (let t = 0; t < N_TAX; t++) {
      const i = n * N_TAX + t;
      F.rate[i] = RATE.START[t];
      F.on[i] = t <= TAX.DUTY && taxOpen(world, tables, n, t) ? 1 : 0;
      F.passed[i] = F.on[i];
    }
    for (let b = 0; b < N_BAND; b++) F.band[n * N_BAND + b] = RATE.BAND_START[b];
    for (const g of dutyG) F.duty[n * nG + g] = RATE.DUTY_START;
    for (let l = 0; l < N_LINE; l++) F.level[n * N_LINE + l] = l === LINE.REPAY ? 0 : 1;
  }
  startBudget(world, tables);
  for (let s = 0; s < nS; s++) F.wf[s] = Wf(world, tables, s);
  for (const bd of world.buildings) {
    bd.runCap = 1; bd.profitMonth = 0;
    if (stateOwnedRow(tables, bd.type)) bd.ownerType = HOLDER.TREASURY;    // R11: public rows (and the construction sector) are the treasury's
  }
  for (const site of world.sites ?? []) { site.ownerType ??= HOLDER.OWNERS; site.purpose ??= 'private'; }
  for (let s = 0; s < nS; s++) F.collect[s] = collection(world, tables, s);
  // Phase 10 scope-gaps: queue, levies, loans abroad (also created lazily by their modules for older saves)
  stateBuild.ensureState(world);
  levies.ensureLevies(world);
  abroad.ensureAbroad(world);
  for (const site of world.sites ?? []) site.stamp = 1;       // sites already started never pay the building duty
}

/** lawStep(v, def, max): a law mirror's start step from a nations row (a whole step index), else the default. */
function lawStep(v, def, max) {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max ? v : def;
}

/** fiscalWeekly(ctx): stage 6.3b (s.4). No-op without world.fiscal. */
export function fiscalWeekly(ctx) {
  const { world, tables, date } = ctx, F = world.fiscal;
  if (!F) return;
  const nN = world.dims.nNations, nS = world.dims.nStates;
  for (let s = 0; s < nS; s++) F.wf[s] = Wf(world, tables, s);
  ssStepSize(world, tables, 7 - (world.institutionDays ?? 0));   // the Social Security institution's size moves toward its level (socialSecurity.js)
  // (1) taxes, and minting
  collectWeekly(ctx);
  mintWeekly(ctx);
  // (2) line caps for next week, bonus, relief
  for (let n = 0; n < nN; n++) clampLevels(world, n);
  runCaps(ctx);
  payBonus(ctx);
  payRelief(ctx);
  // Phase 10: building stamp duty on new private sites, nudges, named projects, loans abroad (orders and month-end service)
  levies.chargeStamps(ctx);
  levies.runNudges(ctx);
  noteObligations(world);      // V3WAY s.1: the guarantee / export-subsidy / nudge lines' need = their 4-week average spend
  for (let n = 0; n < nN; n++) stateBuild.autoPause(ctx, n);   // the treasury hit 0 with auto-pause on: pause government construction
  stateBuild.runProjects(ctx);
  abroad.runLoans(ctx);
  // interest due this week (paid by bonds.weekly at 6.4; booked on the INTEREST line from the same sum)
  const intWeek = new Float64Array(nN);
  for (let n = 0; n < nN; n++) { intWeek[n] = interestWeek(world, n); bookSpend(world, n, LINE.INTEREST, intWeek[n]); }
  // (3) month end
  if (date.monthEnd) {
    monthRing(world);
    const next = (date.month + 1) % 12;
    for (let n = 0; n < nN; n++) {
      aiSwitch(ctx, n);
      target(ctx, n);
      fund(ctx, n, next);
      stateBuild.privatize(ctx, n);
    }
    for (let n = 0; n < nN; n++) repay(ctx, n, MONTH_WEEKS[date.month]);
  }
  // named-project bonds (issue_bond), sold the week they are ordered
  if (F.issueOrders.length) {
    for (const o of F.issueOrders.splice(0)) bonds.issue(ctx, o.nation, { face: o.face, kind: o.kind, purpose: 'named' });
  }
  // (4) rings: tax paid (slots 0-5) and interest due, 52 weeks
  const slot = world.week % WEEKS_YEAR, tw = world.flows.taxWeek, lw = world.flows.levyWeek;
  for (let n = 0; n < nN; n++) {
    let tax = lw ? lw[n] : 0;                               // Phase 10: stamp duties and licence fees count as taxes
    for (let k = 0; k < N_TAX_SLOTS; k++) tax += tw[n * N_TAX_SLOTS + k];
    const i = n * WEEKS_YEAR + slot;
    F.taxRing[i] = tax; F.intRing[i] = intWeek[n];           // the rings stay: the month's revenue and interest read them
    // V3WAY-17DEC s.3: taxYear / interestYear = 52 x a 13-week average, the first week sets it (no ramp)
    if (F.taxSet[n]) F.taxAvg[n] += (tax - F.taxAvg[n]) / bonds.AVG_WEEKS;
    else { F.taxAvg[n] = F.taxYear[n] > 0 ? F.taxYear[n] / WEEKS_YEAR : tax; F.taxSet[n] = 1; }
    if (F.intSet[n]) F.intAvg[n] += (intWeek[n] - F.intAvg[n]) / bonds.AVG_WEEKS;
    else { F.intAvg[n] = F.interestYear[n] > 0 ? F.interestYear[n] / WEEKS_YEAR : intWeek[n]; F.intSet[n] = 1; }
    F.taxYear[n] = WEEKS_YEAR * F.taxAvg[n]; F.interestYear[n] = WEEKS_YEAR * F.intAvg[n];
  }
  // owner answers of 16 Dec 2026: the unclaimed lands' spending is capped at revenue (no borrowing), stage A and game;
  // so is a nation's in a default spell (hard credit limit, K (a): the forced budget; bonds.enterSpell)
  // a default spell whose month's interest + works + sites exceed its revenue: one partial default (fiscal N1, 16 Dec 2026)
  if (date.monthEnd) for (let n = 0; n < nN; n++) spellPartial(ctx, n, MONTH_WEEKS[date.month]);
  if (date.monthEnd) for (let n = 0; n < nN; n++) if (capped(tables, world, n)) capToRevenue(ctx, n, MONTH_WEEKS[date.month]);
  if (date.monthEnd) { F.spendMonth.fill(0); ensureMonth(F, nN); F.lineMonth.fill(0); F.siteMonth.fill(0); }
  if (date.weekOfYear === WEEKS_YEAR - 1) { F.interestPrev.set(F.interestYear); F.taxPrev.set(F.taxYear); }
}

// ---------------------------------------------------------------- commands (s.7)

const reject = (ctx, cmd, code) => { ctx.alert({ kind: 'command-rejected', command: cmd.kind, code }); };

function nationOf(ctx, cmd) {
  const n = ctx.tables.nations.index.get(cmd.nation);
  if (n === undefined || !ctx.world.fiscal) { reject(ctx, cmd, ctx.world.fiscal ? 'unknown_nation' : 'no_fiscal'); return -1; }
  return n;
}

/** taxIndex(x) -> TAX index from an id ('head') or an index; -1 if unknown. */
const taxIndex = (x) => (typeof x === 'number' ? (x >= 0 && x < N_TAX ? x : -1) : TAX_IDS.indexOf(x));
const lineIndex = (x) => (typeof x === 'number' ? (x >= 0 && x < N_LINE ? x : -1) : LINE_IDS.indexOf(x));
const bandIndex = (x) => (typeof x === 'number' ? (x >= 0 && x < N_BAND ? x : -1) : BAND_IDS.indexOf(x));
const okNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** switchOn(ctx, n, t): on; the first switch-on also sets passed and onWeek (the ramp starts). */
function switchOn(ctx, n, t) {
  const F = ctx.world.fiscal, i = n * N_TAX + t;
  F.on[i] = 1;
  if (!F.passed[i]) { F.passed[i] = 1; F.onWeek[i] = ctx.world.week; }
}

/**
 * startBudget(world, tables): the frozen start's budget over the law defaults (owner answer A of 16 Dec 2026: the tax
 * rates and spending levels the AI Treasury desk set in the warm-up's stage A are written into startNations). Per
 * row, each field given replaces the default: taxOn (a tax on in the start counts as passed, no ramp: onWeek -1),
 * taxRate, bands (income-tax bands), lines (levels of lines 0-7), repayPace / repayKeep. A row without them (seed and
 * test maps) keeps initFiscal's defaults. Plain data copied, no money moves.
 */
export function startBudget(world, tables) {
  const F = world.fiscal, nIdx = tables.nations.index;
  for (const r of tables.startNations?.rows ?? []) {
    const n = nIdx.get(r.id);
    if (n === undefined) continue;
    for (let t = 0; t < N_TAX; t++) {
      const i = n * N_TAX + t, id = TAX_IDS[t];
      if (r.taxOn?.[id] != null) { F.on[i] = r.taxOn[id] ? 1 : 0; F.passed[i] = F.on[i] ? 1 : F.passed[i]; }
      if (r.taxRate?.[id] != null) F.rate[i] = r.taxRate[id];
    }
    for (let b = 0; b < N_BAND; b++) if (r.bands?.[BAND_IDS[b]] != null) F.band[n * N_BAND + b] = r.bands[BAND_IDS[b]];
    for (let l = 0; l <= LINE.RELIEF; l++) if (r.lines?.[LINE_IDS[l]] != null) F.level[n * N_LINE + l] = r.lines[LINE_IDS[l]];
    if (r.revenueWeek != null) { F.taxAvg[n] = r.revenueWeek; F.taxYear[n] = WEEKS_YEAR * r.revenueWeek; F.taxSet[n] = 1; }   // V3WAY s.3: the freeze's weekly revenue
    if (r.repayPace != null) F.pace[n] = r.repayPace;
    if (r.repayKeep != null) F.keep[n] = r.repayKeep;
  }
}

export const COMMANDS = {
  /** set_tax_on { tax, on }: gate (locked); first switch-on needs the budget act (R30). No change lock, as in Victoria 3 (lastQ is the AI's own pace record). */
  set_tax_on(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const { world, tables } = ctx, F = world.fiscal, a = cmd.args ?? {};
    const t = taxIndex(a.tax);
    if (t < 0) return reject(ctx, cmd, 'unknown_tax');
    const i = n * N_TAX + t, on = a.on ? 1 : 0;
    if (on && !taxOpen(world, tables, n, t)) return reject(ctx, cmd, 'locked');
    if (F.on[i] === on) return;
    F.lastQ[i] = quarterOf(world);
    if (!on) { F.on[i] = 0; return; }
    if (!F.passed[i] && HOOKS.budgetAct(ctx, n, t) === 'campaign') {
      ctx.alert({ kind: 'budget-act', nation: cmd.nation, tax: TAX_IDS[t] });   // stays off until taxActPassed (R30)
      return;
    }
    switchOn(ctx, n, t);
  },
  /** set_tax { tax, rate } or { tax: 'income', band, rate }: on (off), range; any time, as in Victoria 3. */
  set_tax(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const F = ctx.world.fiscal, a = cmd.args ?? {};
    const t = taxIndex(a.tax);
    if (t < 0 || t === TAX.DUTY) return reject(ctx, cmd, 'unknown_tax');
    const i = n * N_TAX + t;
    if (!F.on[i]) return reject(ctx, cmd, 'off');
    if (!okNum(a.rate)) return reject(ctx, cmd, 'range');
    let b = -1;
    if (t === TAX.INCOME) {
      b = bandIndex(a.band);
      if (b < 0) return reject(ctx, cmd, 'unknown_band');
      if (a.rate < RATE.BAND_MIN[b] || a.rate > RATE.BAND_MAX[b]) return reject(ctx, cmd, 'range');
    } else if (a.rate < RATE.MIN[t] || a.rate > RATE.MAX[t]) return reject(ctx, cmd, 'range');
    F.lastQ[i] = quarterOf(ctx.world);   // the AI's pace record, not a lock
    if (b >= 0) F.band[n * N_BAND + b] = a.rate; else F.rate[i] = a.rate;
  },
  /** set_duty { good, rate }: dutiable good (not_dutiable), T-28 (locked), range; any time. */
  set_duty(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const { world, tables } = ctx, F = world.fiscal, a = cmd.args ?? {};
    const g = tables.goods.index.get(a.good);
    if (g === undefined || !DUTY_GOODS.includes(a.good)) return reject(ctx, cmd, 'not_dutiable');
    if (!taxOpen(world, tables, n, TAX.DUTY)) return reject(ctx, cmd, 'locked');
    if (!okNum(a.rate) || a.rate < RATE.DUTY_MIN || a.rate > RATE.DUTY_MAX) return reject(ctx, cmd, 'range');
    const i = n * N_TAX + TAX.DUTY;
    F.lastQ[i] = quarterOf(world);   // the AI's pace record, not a lock
    F.duty[n * world.dims.nGoods + g] = a.rate;
  },
  /** set_spending { line, level }: lines 0-7, 0 <= level <= CAP (cap); forced budget: <= 0.8 (forced). */
  set_spending(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const F = ctx.world.fiscal, a = cmd.args ?? {};
    const l = lineIndex(a.line);
    if (l < 0 || l > LINE.RELIEF || l === LINE.STATE_WORKS) return reject(ctx, cmd, 'unknown_line');   // state_works is a spending record, no slider
    if (!okNum(a.level) || a.level < 0 || a.level > capOf(ctx.world, n)) return reject(ctx, cmd, 'cap');
    if (F.forced[n] && a.level > FISCAL.FORCED_CAP) return reject(ctx, cmd, 'forced');
    F.level[n * N_LINE + l] = a.level;
  },
  /** set_works_pause { paused }: the player pauses or resumes government construction (statebuild.js: no starts, no funding). */
  set_works_pause(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    stateBuild.ensureState(ctx.world).worksPaused[n] = cmd.args?.paused ? 1 : 0;
  },
  /** set_private_ban { on }: debug toggle. While on, private investors start no new construction in any nation
   *  (investment.js plan); sites already under way finish. */
  set_private_ban(ctx, cmd) {
    if (!ctx.world.invest) return;
    ctx.world.invest.banPrivate = cmd.args?.on ? 1 : 0;
  },
  /** set_works_autopause { on }: pause government construction automatically when the treasury reaches 0 (statebuild.autoPause). */
  set_works_autopause(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    stateBuild.ensureState(ctx.world).worksAutoPause[n] = cmd.args?.on ? 1 : 0;
    stateBuild.autoPause(ctx, n);
  },
  /** set_works { on, level? }: level <= CAP (cap); forced budget: on rejected (forced). */
  set_works(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const F = ctx.world.fiscal, a = cmd.args ?? {};
    if (a.level !== undefined && (!okNum(a.level) || a.level < 0 || a.level > capOf(ctx.world, n))) return reject(ctx, cmd, 'cap');
    if (a.on && F.forced[n]) return reject(ctx, cmd, 'forced');
    F.works[n] = a.on ? 1 : 0;
    if (a.level !== undefined) F.level[n * N_LINE + LINE.WORKS] = a.level;
  },
  /**
   * set_auto_budget { on } (bible s.9.1, 17 Dec 2026 night): the player's optional auto-budget. While on, the AI Treasury
   * desk runs this nation's budget each week by the same fiscal rule as an AI nation (cash band orders on taxes, lines
   * and repayment, the 7% / 5.5% works trigger), through commands, without tariff campaigns, loans abroad or card
   * answers (ai/index.js runAiStage, AUTO_BUDGET_DESKS). world.ai.autoBudget is made on first use (old saves: none).
   */
  set_auto_budget(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const ai = ctx.world.ai;
    if (!ai) return reject(ctx, cmd, 'no_ai');
    if (!ai.autoBudget) { if (!cmd.args?.on) return; ai.autoBudget = new Uint8Array(ctx.world.dims.nNations); }
    ai.autoBudget[n] = cmd.args?.on ? 1 : 0;
  },
  /**
   * set_auto_build { on }: the player's auto-build (18 Dec 2026). While on, the AI works desk queues this nation's
   * sector and freight orders every four weeks. Profitable levels fill remaining points each week.
   * world.ai.autoBuild is made on first use (old saves: none).
   */
  set_auto_build(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const ai = ctx.world.ai;
    if (!ai) return reject(ctx, cmd, 'no_ai');
    if (!ai.autoBuild) { if (!cmd.args?.on) return; ai.autoBuild = new Uint8Array(ctx.world.dims.nNations); }
    // 0 off, 1 normal government works, 2 transport-only debug mode.
    ai.autoBuild[n] = cmd.args?.on ? (cmd.args.transportOnly === true ? 2 : 1) : 0;
  },
  /** set_repay { pace, keep? }: pace 0-0.03 of the debt a month (range); keep = weeks of spending held back (13). */
  set_repay(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const F = ctx.world.fiscal, a = cmd.args ?? {};
    if (!okNum(a.pace) || a.pace < 0 || a.pace > FISCAL.PACE_MAX) return reject(ctx, cmd, 'range');
    if (a.keep !== undefined && (!okNum(a.keep) || a.keep < 0)) return reject(ctx, cmd, 'range');
    F.pace[n] = a.pace;
    F.keep[n] = a.keep ?? FISCAL.BUFFER_WEEKS;
  },
  /** repay_now { amount }: an order paid at the next month end (6.3b), up to treasury - buffer (R14). */
  repay_now(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const a = cmd.args ?? {};
    if (!okNum(a.amount) || !(a.amount > 0)) return reject(ctx, cmd, 'range');
    ctx.world.fiscal.repayOrder[n] += a.amount;
  },
  /**
   * state_build { state, type, size?, priority?, leg? }: queue a state works project (statebuild.js; a railway is laid on leg). Rejects: unknown_state,
   * not_own, unknown_type, locked, law (Economic system: infrastructure only under Traditional / Market), range, full.
   */
  state_build(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const a = cmd.args ?? {};
    const code = stateBuild.check(ctx, n, a);
    if (code) return reject(ctx, cmd, code);
    stateBuild.enqueue(ctx, n, a, cmd.src === 'ai');   // an AI item is checked again at its start (investment audit M8)
  },
  /**
   * buy_held { building }: the treasury buys a bank-held building (a bankrupt owners' building the bank keeps running) at its sale
   * price. Rejects: unknown_building, not_own_building, not_for_sale, locked, law, no_funds (statebuild.buyHeld).
   */
  buy_held(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const code = stateBuild.buyHeld(ctx, n, cmd.args?.building);
    if (code) reject(ctx, cmd, code);
  },
  /**
   * nationalize { building, levels?, paid? (default true), owner? (owners' nation index) }: the treasury buys out private levels as
   * Victoria 3 (fiscal/nationalize.js). Rejects: unknown_building, not_own_building, law, unpaid_law, nothing, range, no_funds.
   */
  nationalize(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const a = cmd.args ?? {};
    const code = nationalize(ctx, n, a.building, a.levels ?? Infinity, a.paid !== false, a.owner ?? null);
    if (code) reject(ctx, cmd, code);
  },
  /**
   * state_build_move { index, dir: 'up' | 'down' | 'top' | 'bottom', state?, type? }: move the nation's index-th waiting state
   * project one place, or to the top / bottom of its queue (statebuild.js). Rejects: range, no_project, stale (state / type no longer match), edge (already first / last).
   */
  state_build_move(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const a = cmd.args ?? {};
    const code = stateBuild.checkQueueOrder(ctx, n, a, true);
    if (code) return reject(ctx, cmd, code);
    stateBuild.moveQueued(ctx, n, a);
  },
  /**
   * state_build_cancel { index, state?, type? }: drop the nation's index-th waiting state project. Nothing was paid on it
   * (pay as you go), so nothing is lost or refunded. Rejects: range, no_project, stale.
   */
  state_build_cancel(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const a = cmd.args ?? {};
    const code = stateBuild.checkQueueOrder(ctx, n, a);
    if (code) return reject(ctx, cmd, code);
    stateBuild.cancelQueued(ctx, n, a);
  },
  /** state_site_cancel { site, started, state, type, all? }: cancel construction (all: every level of it in the state) and return the site's remaining cash. */
  state_site_cancel(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const code = stateBuild.cancelSite(ctx, n, cmd.args ?? {});
    if (code) reject(ctx, cmd, code);
  },
  /** set_stamp { kind: 'shares' | 'building', rate }: stamp duty (levies.js). Rejects: unknown_kind, locked, range, quarter. */
  set_stamp(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const a = cmd.args ?? {};
    const code = levies.checkStamp(ctx, n, a);
    if (code) return reject(ctx, cmd, code);
    levies.setStamp(ctx, n, a);
  },
  /**
   * nudge { kind: subsidy | licence (type, rate) | guarantee (building) } or { cancel: id } (levies.js).
   * Rejects: unknown_kind, unknown_type, unknown_building, unknown_nudge, range, duplicate, limit, not_own, cooldown.
   */
  nudge(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const a = cmd.args ?? {};
    const code = levies.checkNudge(ctx, n, a);
    if (code) return reject(ctx, cmd, code);
    levies.addNudge(ctx, n, a);
  },
  /**
   * lend_abroad { to, amount, years? }: refused with 'no_state_loans' (V3WAY-17DEC s.7: no state-to-state loans). abroad.js stays
   * for old saves that hold loans (runLoans still services them); no new loan is ever started.
   */
  lend_abroad(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    return reject(ctx, cmd, 'no_state_loans');
  },
  /** issue_bond { face, kind }: a named project loan (kind 10y, 20y, perpetual), sold at this week's 6.3b. */
  issue_bond(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const a = cmd.args ?? {};
    if (!FISCAL.BOND_KINDS.includes(a.kind)) return reject(ctx, cmd, 'kind');
    if (!okNum(a.face) || !(a.face > 0)) return reject(ctx, cmd, 'range');
    ctx.world.fiscal.issueOrders.push({ nation: n, face: a.face, kind: a.kind });
  },
};

// ---------------------------------------------------------------- hooks (INDEX s.3)

registerHooks({
  runCap: (world, b) => (world.fiscal ? world.buildings[b].runCap ?? 1 : 1),
  noteIncome: (world, band, id, amount) => noteIncome(world, band, id, amount),
  noteBuy: (world, s, g, cost) => noteDuty(world, s, g, cost),
  reliefPerWorker: (world, s, p) => (world.fiscal ? reliefPerWorker(world, s, p) : 0),   // the income welfare tops a covered worker up to: k x Wf(s)
  taxActPassed: (ctx, n, tax) => {                                                 // R30: the budget act passed
    if (!ctx.world.fiscal) return;
    const t = taxIndex(tax);
    if (t >= 0) switchOn(ctx, n, t);
  },
});
