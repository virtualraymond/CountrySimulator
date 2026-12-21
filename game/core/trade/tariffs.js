// Tariffs and subventions per good (levels -3..+3 under the Trade Policy caps), the embargo, player overrides and exchange conversion.
// Rules: design/markets-trade.md ("Tariffs and subventions per good", "Trade Policy sets the caps"); contract: core/trade/CONTRACTS.md.
// Every cross-border payment goes through payAcross: it converts at the fixed rate, takes the 0.5% fee and books the
// gold that moves between nations (nations.goldNet), so the 'money-gold' and 'money-nation' checks hold.

import { pay, addCash, cashCheck, HOLDER, householdNation, noteTreasuryOut, REDEEM_PURPOSE } from '../money.js';
import { HOOKS } from '../hooks.js';
import { embargoBarred } from '../politics/principles.js';
import { shipMetal } from '../finance/currency.js';
import { bookSpend } from '../fiscal/budget.js';
import { LINE } from '../fiscal/consts.js';
import { LEVEL_GRACE_WEEKS, LEVEL_COOLDOWN_WEEKS } from './consts.js';

/** Trade Policy law steps (laws ids tariff.free_trade_0 / moderate_10 = Mercantilism / protectionist_25). Ids stay for saves. */
export const TARIFF_LAW_IDS = Object.freeze(['tariff.free_trade_0', 'tariff.moderate_10', 'tariff.protectionist_25']);
/** The four caps each Trade Policy step sets (Victoria 3 common/laws/01_trade_policy.txt; design/markets-trade.md "Trade Policy
 *  sets the caps"): the rate at Maximum is the cap x 1.0; a good's level takes a fraction of it. */
export const LAW_CAPS = Object.freeze([
  Object.freeze({ impT: 0, expT: 0, expS: 0.5, impS: 0.5 }),      // Free Trade
  Object.freeze({ impT: 0.5, expT: 0.2, expS: 0.5, impS: 0.2 }),  // Mercantilism
  Object.freeze({ impT: 0.5, expT: 0.5, expS: 0.5, impS: 0.5 }),  // Protectionism
]);
/** Headline import-tariff cap by law step: the scale the law preview and the AI's pact savings compare steps on. */
export const TARIFF_LEVELS = Object.freeze(LAW_CAPS.map((c) => c.impT));
/** Per-good levels (Victoria 3 TARIFF_LEVEL_EFFECT_*, SUBVENTION_LEVEL_EFFECT_*): -3..-1 subventions, 0 none, +1..+3 tariffs.
 *  Fraction of the cap by |level|: 0.25 / 0.5 / 1.0. Default +1 Low Tariffs (DEFAULT_IMPORT/EXPORT_TARIFFS). */
export const LEVEL_FRACTION = Object.freeze([0, 0.25, 0.5, 1]);
export const LEVEL_NAMES = Object.freeze({ '-3': 'Maximum Subventions', '-2': 'High Subventions', '-1': 'Low Subventions', 0: 'No Tariffs or Subventions',
  1: 'Low Tariffs', 2: 'High Tariffs', 3: 'Maximum Tariffs' });
export const DEFAULT_LEVEL = 1;
export { LEVEL_GRACE_WEEKS, LEVEL_COOLDOWN_WEEKS };   // trade/consts.js (the screens import them from there)
export const NEVER_CHANGED = -1000000;

/** Per-good exceptions: only the embargo is left (the protect / subsidise exceptions became per-good levels). */
export const EXCEPTION = Object.freeze({ EMBARGO: 'embargo' });
export const FX_FEE = 0.005;          // exchange fee on every conversion (markets s.7)

/** Player overrides (markets s.5). Each lasts OVERRIDE_WEEKS, then expires (alert 2 weeks before). */
export const OVERRIDE = Object.freeze({ EMBARGO: 'embargo', EXPORT_BAN: 'export_ban', GUARANTEE: 'guarantee', CLOSE_LEG: 'close_leg' });
export const OVERRIDE_WEEKS = 26;

/** Holder id meaning "gold / overseas" in nation arguments (par 1). */
export const GOLD = -1;

/**
 * initTariffs(world, tables): adds (saved)
 *   nations.tariffLevel Int8Array (Trade Policy law step 0..2; from nations row `tariff` law id, default 0 free trade)
 *   nations.tariffImp / tariffExp Int8Array nNations x nGoods (per-good import / export level -3..+3, default +1 where legal, else 0)
 *   nations.tariffImpWk / tariffExpWk Int32Array nNations x nGoods (week the current cooldown cycle began; NEVER_CHANGED)
 *   nations.dutyImp / dutyExp Float64Array nNations x nGoods (this week's net: tariff income +, subvention cost -; zeroed in planFlows)
 *   nations.par        Float64Array (gold per unit of currency; nations row `goldPar`, default 1; fixed until Phase 3)
 *   nations.goldNet    Float64Array (gold value received minus paid across borders since week 0; running total)
 *   nations.tariffWeek Float64Array (tariff revenue this week, own currency; zeroed by traders.planFlows)
 *   nations.subsidyWeek Float64Array (export subsidies paid this week)
 *   trade.exceptions   [{ nation, good: id, kind: EXCEPTION }]   (dense order = order set; ids, not indices)
 *   trade.overrides    [{ kind: OVERRIDE, nation, target?: nation id, good?: id|null, state?: id|null, leg?: id,
 *                          from: week, until: week }]
 */
export function initTariffs(world, tables) {
  const nN = world.dims.nNations;
  const nat = world.nations;
  nat.tariffLevel = new Int8Array(nN);
  nat.par = new Float64Array(nN).fill(1);
  nat.goldNet = new Float64Array(nN);
  nat.tariffWeek = new Float64Array(nN);
  nat.subsidyWeek = new Float64Array(nN);
  const nG = world.dims.nGoods;
  nat.tariffImp = new Int8Array(nN * nG);
  nat.tariffExp = new Int8Array(nN * nG);
  nat.tariffImpWk = new Int32Array(nN * nG).fill(NEVER_CHANGED);
  nat.tariffExpWk = new Int32Array(nN * nG).fill(NEVER_CHANGED);
  nat.dutyImp = new Float64Array(nN * nG);
  nat.dutyExp = new Float64Array(nN * nG);
  tables.nations.rows.forEach((r, n) => {
    const t = TARIFF_LAW_IDS.indexOf(r.tariff);
    applyTradeLaw(world, n, Math.max(0, t), true);
    if (typeof r.goldPar === 'number' && r.goldPar > 0) nat.par[n] = r.goldPar;
  });
  world.trade ??= {};
  world.trade.exceptions = [];
  world.trade.overrides = [];
}

// ids <-> indices (records keep ids; the sim works on indices)
const nationId = (tables, n) => tables.nations.rows[n]?.id;
const goodId = (tables, g) => tables.goods.rows[g]?.id;
const stateId = (tables, s) => tables.states.rows[s]?.id;

/** exceptionKind(world, tables, nation, g) -> EXCEPTION kind set by nation (index) on good g (index), or null. */
export function exceptionKind(world, tables, nation, g) {
  const list = world.trade?.exceptions;
  if (!list || !list.length || nation === GOLD) return null;
  const nid = nationId(tables, nation), gid = goodId(tables, g);
  for (const e of list) if (e.nation === nid && e.good === gid) return e.kind;
  return null;
}

/**
 * fxRate(world, fromNation, toNation) -> units of `to` currency for one unit of `from`. DONE.
 * = par[from] / par[to]; GOLD (-1) has par 1. Same nation -> 1.
 */
export function fxRate(world, fromNation, toNation) {
  if (fromNation === toNation) return 1;
  const par = world.nations.par;
  const pf = fromNation === GOLD ? 1 : (par ? par[fromNation] : 1);
  const pt = toNation === GOLD ? 1 : (par ? par[toNation] : 1);
  return pf / pt;
}

/** convert(world, amount, fromNation, toNation) -> amount in `to` currency, no fee. DONE. */
export const convert = (world, amount, fromNation, toNation) => amount * fxRate(world, fromNation, toNation);

/** levelAt(world, dir, n, g) -> nation n's level (-3..+3) on good g, dir 'import' | 'export'. */
export function levelAt(world, dir, n, g) {
  const a = dir === 'import' ? world.nations.tariffImp : world.nations.tariffExp;
  return a ? a[n * world.dims.nGoods + g] : defaultLevel(world, n, dir);
}
const lawOf = (world, n) => world.nations.tariffLevel?.[n] ?? 0;
/** lawCap(step, field) -> the Trade Policy step's cap ('impT' | 'expT' | 'expS' | 'impS'). */
export const lawCap = (step, field) => (LAW_CAPS[step] ?? LAW_CAPS[0])[field];
/** Only the cap for this direction and sign controls a per-good setting. */
export function legalLevel(caps, dir, level) {
  const cap = dir === 'import' ? (level > 0 ? caps.impT : caps.impS) : (level > 0 ? caps.expT : caps.expS);
  return cap > 0 ? level : 0;
}

export const defaultLevel = (world, n, dir) => legalLevel(LAW_CAPS[lawOf(world, n)], dir, DEFAULT_LEVEL);

/** Starting law overrides choose defaults. Later changes and save loads only clear prohibited orders. */
export function applyTradeLaw(world, n, step, opening = false) {
  const nat = world.nations, caps = LAW_CAPS[step], size = world.dims.nGoods;
  nat.tariffLevel[n] = step;
  for (const [dir, levels, weeks] of [['import', nat.tariffImp, nat.tariffImpWk], ['export', nat.tariffExp, nat.tariffExpWk]]) {
    if (!levels) continue;
    for (let i = n * size; i < (n + 1) * size; i++) {
      const next = legalLevel(caps, dir, opening ? DEFAULT_LEVEL : levels[i]);
      if (next !== levels[i]) {
        levels[i] = next;
        weeks[i] = NEVER_CHANGED;
      }
    }
  }
  if (!caps.impT && world.ai?.aimed) world.ai.aimed = world.ai.aimed.filter(a => a.n !== n);
  if (!caps.impT && world.diplo?.warPts) world.diplo.warPts = world.diplo.warPts.filter(w => w.importer !== n);
}

/** rateOf(level, cap) -> the rate a level gives under a cap (0 for the wrong sign). tariff: level > 0; subvention: level < 0. */
export const tariffPart = (level, cap) => (level > 0 ? cap * LEVEL_FRACTION[Math.min(3, level)] : 0);
export const subventionPart = (level, cap) => (level < 0 ? cap * LEVEL_FRACTION[Math.min(3, -level)] : 0);

/**
 * tariffRate(world, tables, importer, exporter, g) -> the import tariff, a share of the border value, or -1 when the good
 * is embargoed by the importer (exception EMBARGO).
 * importer === exporter -> 0 (no internal tariffs). exporter GOLD (overseas) is a foreign source like any other.
 * rate = (impT cap of the law step x fraction of the importer's import level on g + war) x factor, where
 * { level, factor, war } = HOOKS.tariffFactor(world, importer, exporter, g) (P5-politics: customs-union step,
 * agreement factor treaty 0.7 / pact 0.4 / union 0, tariff-war points; default: own law step, 1, 0). Subvention levels
 * give 0 here (importSubventionRate pays them).
 */
export function tariffRate(world, tables, importer, exporter, g) {
  if (importer === exporter || importer === GOLD) return 0;      // no internal tariffs; exports to regions pay none
  if (exceptionKind(world, tables, importer, g) === EXCEPTION.EMBARGO) return -1;
  const tf = HOOKS.tariffFactor(world, importer, exporter, g);
  if (!lawCap(lawOf(world, importer), 'impT') || !lawCap(tf.level, 'impT')) return 0;
  return (tariffPart(levelAt(world, 'import', importer, g), lawCap(tf.level, 'impT')) + tf.war) * tf.factor;
}

/** subsidyRate(world, tables, exporter, g) -> the export subvention, a share of the export value (0 unless the exporter's
 *  export level on g is negative). */
export function subsidyRate(world, tables, exporter, g) {
  if (exporter === GOLD) return 0;
  return subventionPart(levelAt(world, 'export', exporter, g), lawCap(lawOf(world, exporter), 'expS'));
}
/** exportTariffRate(world, tables, exporter, g) -> the export tariff, a share of the export value (the trader pays the
 *  exporter's treasury). */
export function exportTariffRate(world, tables, exporter, g) {
  if (exporter === GOLD) return 0;
  return tariffPart(levelAt(world, 'export', exporter, g), lawCap(lawOf(world, exporter), 'expT'));
}
/** importSubventionRate(world, tables, importer, g) -> the import subvention, a share of the border value (the importer's
 *  treasury pays the trader). */
export function importSubventionRate(world, tables, importer, g) {
  if (importer === GOLD) return 0;
  return subventionPart(levelAt(world, 'import', importer, g), lawCap(lawOf(world, importer), 'impS'));
}

/**
 * landedCost({ srcPrice, freight, rateSrcToDst, tariff, subsidy, minMargin = 0.03 }) -> parts in DESTINATION
 * currency. DONE (pure; markets s.4.2 and worked example 5).
 *   srcPrice: source price (source currency, or gold for overseas); freight: freight to the border in source
 *   currency + freight after the border in destination currency, already split by the caller as
 *   { before, after }; rateSrcToDst: fxRate(src, dst); tariff: tariffRate (>= 0); subsidy: subsidyRate.
 *   border   = (srcPrice + freight.before) x rate / (1 - FX_FEE)   (the same fee factor settleBook / payAcross charge)
 *   duty     = tariff x border
 *   sub      = subsidy x srcPrice x rate
 *   margin   = minMargin x srcPrice x rate
 *   landed   = border + freight.after + duty - sub + margin
 * Two more terms: expTariff (the exporter's export tariff, a share of srcPrice, adds to duty) and impSub (the importer's
 * import subvention, a share of the border value, adds to sub).
 */
export function landedCost({ srcPrice, freight, rateSrcToDst, tariff, subsidy = 0, expTariff = 0, impSub = 0, minMargin = 0.03 }) {
  return landedInto({}, srcPrice, freight.before, freight.after, rateSrcToDst, tariff, subsidy, minMargin, expTariff, impSub);
}

/** landedInto(o, srcPrice, before, after, rate, tariff, subsidy, minMargin) -> o with landedCost's parts written into it
 *  (border, duty, sub, margin, landed; the same sums). Phase 10 (speed): traders.routeCosts passes a kept object. */
export function landedInto(o, srcPrice, before, after, rate, tariff, subsidy, minMargin, expTariff = 0, impSub = 0) {
  const border = (srcPrice + before) * rate / (1 - FX_FEE);
  const duty = tariff * border + expTariff * srcPrice * rate;
  const sub = subsidy * srcPrice * rate + impSub * border;
  const margin = minMargin * srcPrice * rate;
  o.border = border; o.duty = duty; o.sub = sub; o.margin = margin; o.landed = border + after + duty - sub + margin;
  return o;
}

/**
 * holderNation(world, type, id) -> nation index of a money holder, GOLD for overseas regions. DONE.
 * BUILDING -> states.nation[building.state]; HOUSEHOLDS -> nation of the group's state; OWNERS / TREASURY / TRADER -> id;
 * OVERSEAS (7) -> GOLD.
 */
export function holderNation(world, type, id) {
  switch (type) {
    case HOLDER.BUILDING: return world.states.nation[world.buildings[id].state];
    case HOLDER.HOUSEHOLDS: return householdNation(world, id);     // id = household group (wave 0)
    case HOLDER.OWNERS: case HOLDER.TREASURY: case HOLDER.TRADER: return id;
    case HOLDER.SITE: return world.sites[id].nation;                 // Phase 3 building sites
    default: return GOLD;
  }
}

/**
 * payAcross(ctx, fromType, fromId, toType, toId, amountFrom) -> amount received (payee currency).
 * Same nation: plain money.pay. Otherwise, with r = fxRate(payerNation, payeeNation):
 *   payer pays amountFrom (own currency);
 *   OWNERS[payerNation] receive FX_FEE x amountFrom (the converting banks; Phase 3: bank income) - when the payer
 *     is overseas (GOLD), OWNERS[payeeNation] receive FX_FEE x amountFrom x r instead (in payee currency);
 *   payee receives (1 - FX_FEE) x amountFrom x r;
 *   gold moved g = (1 - FX_FEE) x amountFrom x par[payerNation]: goldNet[payer] -= g, goldNet[payee] += g
 *   (GOLD side: the overseas purse, booked by overseas.js).
 *   Overseas payer: the fee stays in the payee nation, so g = amountFrom (gold) - the whole amount enters it
 *   (contract fix: with g = (1 - FX_FEE) x amountFrom the 'money-nation' check would miss the fee).
 * Never refuses: callers cap orders by cash first (traders.cashScale).
 * A TREASURY payer counts in flows.treasuryOut unless purpose === 'redeem' (P7 s.1).
 */
export function payAcross(ctx, fromType, fromId, toType, toId, amountFrom, purpose = null) {
  const world = ctx.world;
  const pn = holderNation(world, fromType, fromId), qn = holderNation(world, toType, toId);
  if (pn === qn) { pay(world, fromType, fromId, toType, toId, amountFrom, purpose); return amountFrom; }
  if (!(amountFrom > 0)) return 0;
  if (fromType === HOLDER.TREASURY && purpose !== REDEEM_PURPOSE) noteTreasuryOut(world, fromId, amountFrom);
  const r = fxRate(world, pn, qn);
  const fee = FX_FEE * amountFrom;                 // payer currency
  const got = (1 - FX_FEE) * amountFrom * r;       // payee currency
  cashCheck(world, toType);   // (P10 speed-cold: the cells are written directly, as money.pay does)
  addCash(world, fromType, fromId, -amountFrom);
  addCash(world, toType, toId, got);
  const gn = world.nations.goldNet;
  const fin = world.fin ? world : null;            // Phase 3 (finance on): deposits, cross flows and metal (CONTRACTS s.4.3)
  const nN = world.dims.nNations;
  if (pn === GOLD) {                               // overseas payer: the payee side converts and keeps the fee
    world.nations.ownersCash[qn] += fee * r;
    gn[qn] += amountFrom;                          // par[GOLD] = 1
    if (fin) {
      world.banks.deposits[qn] += amountFrom * r;
      world.flows.bankCross[qn] += amountFrom * r;
      shipMetal(ctx, GOLD, qn, amountFrom);
    }
  } else {
    world.nations.ownersCash[pn] += fee;
    const g = (1 - FX_FEE) * amountFrom * world.nations.par[pn];
    gn[pn] -= g;
    if (qn !== GOLD) gn[qn] += g;
    if (fin) {
      const left = amountFrom - fee;               // the fee stays at home (the converting banks' owners)
      world.banks.deposits[pn] -= left;
      world.flows.bankCross[nN + pn] += left;
      if (qn !== GOLD) { world.banks.deposits[qn] += got; world.flows.bankCross[qn] += got; }
      shipMetal(ctx, pn, qn, g, qn === GOLD ? toId : -1);
    }
  }
  return got;
}

/**
 * chargeTariff(ctx, nation, borderValue, rate, good) -> duty.
 * TRADER[nation] -> TREASURY[nation], same currency (the importer's own trade sector pays its own treasury);
 * nations.tariffWeek[nation] += duty. Charged at dispatch on the units dispatched (traders.dispatch).
 */
export function chargeTariff(ctx, nation, borderValue, rate, good, trader = nation) {
  const duty = rate > 0 && borderValue > 0 ? rate * borderValue : 0;
  if (duty > 0) {
    const amount = convert(ctx.world, duty, nation, trader);
    const received = payAcross(ctx, HOLDER.TRADER, trader, HOLDER.TREASURY, nation, amount);
    ctx.world.nations.tariffWeek[nation] += received;
    const di = ctx.world.nations.dutyImp; if (di && good != null) di[nation * ctx.world.dims.nGoods + good] += received;
    HOOKS.tariffMonth(ctx.world, nation, received);
    return amount;   // P5-politics diplo.tariffMonth
  }
  return duty;
}

/**
 * paySubsidy(ctx, payer, traderNation, value, rate, good, dir = 'export') -> amount.
 * A subvention: TREASURY[payer] -> TRADER[traderNation] via payAcross (crosses a border when the trader is foreign).
 * dir 'export': the exporter pays rate x the export value (its own currency); dir 'import': the importer pays
 * rate x the border value. nations.subsidyWeek[payer] += amount and the per-good dutyExp / dutyImp go down; booked on the
 * EXPORT_SUBSIDY budget line, shown as "Subventions" (design/markets-trade.md; the id is kept for saves).
 */
export function paySubsidy(ctx, payer, traderNation, value, rate, good = null, dir = 'export') {
  const amount = rate > 0 && value > 0 ? rate * value : 0;   // the payer's currency
  if (amount > 0) {
    const world = ctx.world;
    payAcross(ctx, HOLDER.TREASURY, payer, HOLDER.TRADER, traderNation, amount);
    world.nations.subsidyWeek[payer] += amount;
    const d = dir === 'import' ? world.nations.dutyImp : world.nations.dutyExp;
    if (d && good != null) d[payer * world.dims.nGoods + good] -= amount;
    if (world.fiscal) bookSpend(world, payer, LINE.EXPORT_SUBSIDY, amount);
  }
  return amount;
}

/**
 * chargeExportTariff(ctx, exporter, traderNation, exportValue, rate, good) -> amount received (exporter's currency).
 * The export tariff: TRADER[traderNation] -> TREASURY[exporter] via payAcross, rate x the export value (exporter's
 * currency, converted for the trader); nations.tariffWeek[exporter] and dutyExp go up.
 */
export function chargeExportTariff(ctx, exporter, traderNation, exportValue, rate, good = null) {
  const world = ctx.world;
  const amount = rate > 0 && exportValue > 0 ? rate * exportValue : 0;
  if (!(amount > 0)) return 0;
  const got = payAcross(ctx, HOLDER.TRADER, traderNation, HOLDER.TREASURY, exporter, convert(world, amount, exporter, traderNation));
  world.nations.tariffWeek[exporter] += got;
  if (world.nations.dutyExp && good != null) world.nations.dutyExp[exporter * world.dims.nGoods + good] += got;
  return got;
}

/**
 * blockedBy(world, tables, { trader, srcNation, dstNation, srcState, good, legs }) -> code or null.
 * Codes, first match wins: 'embargo_good' (dstNation has EMBARGO exception on good, srcNation !== dstNation),
 * 'embargo' (an EMBARGO override between srcNation and dstNation, either side set it; good null = all goods),
 * 'export_ban' (EXPORT_BAN by srcNation on good, state null or === srcState, and dstNation !== srcNation;
 * overseas destination counts as foreign), 'closed_leg' (any leg on the path closed). srcNation/dstNation GOLD
 * for overseas ends.
 */
export function blockedBy(world, tables, route) {
  const { srcNation, dstNation, srcState, good, legs } = route;
  if (srcNation !== dstNation && dstNation !== GOLD
    && exceptionKind(world, tables, dstNation, good) === EXCEPTION.EMBARGO) return 'embargo_good';
  const ov = world.trade?.overrides;
  if (ov && ov.length) {
    const gid = goodId(tables, good);
    const sid = srcState >= 0 ? stateId(tables, srcState) : null;
    const src = srcNation === GOLD ? null : nationId(tables, srcNation);
    const dst = dstNation === GOLD ? null : nationId(tables, dstNation);
    if (srcNation !== dstNation) {
      for (const o of ov) {
        if (o.kind !== OVERRIDE.EMBARGO || (o.good != null && o.good !== gid)) continue;
        if ((o.nation === src && o.target === dst) || (o.nation === dst && o.target === src)) return 'embargo';
      }
      for (const o of ov) {
        if (o.kind !== OVERRIDE.EXPORT_BAN || o.nation !== src) continue;
        if (o.good != null && o.good !== gid) continue;
        if (o.state == null || o.state === sid) return 'export_ban';
      }
    }
  }
  const closed = world.legs?.closed;
  if (closed && legs) for (const l of legs) if (closed[l]) return 'closed_leg';
  return null;
}

/** guaranteeOf(world, tables, dstState, good) -> nation index guaranteeing supply of good to dstState, or -1. */
export function guaranteeOf(world, tables, dstState, good) {
  const ov = world.trade?.overrides;
  if (!ov || !ov.length) return -1;
  const sid = stateId(tables, dstState), gid = goodId(tables, good);
  for (const o of ov) {
    if (o.kind === OVERRIDE.GUARANTEE && o.state === sid && o.good === gid) {
      const n = tables.nations.index.get(o.nation);
      return n === undefined ? -1 : n;
    }
  }
  return -1;
}

/**
 * levelLock(world, dir, n, g) -> { locked, until, undoUntil } for the cooldown (Victoria 3 TARIFF_LEVEL_COOLDOWN): the first
 * LEVEL_GRACE_WEEKS after the cycle began any change is free (undo); then the level is locked until LEVEL_COOLDOWN_WEEKS after
 * it began. undoUntil is the last week a change is still free (null once the grace is over or if never changed).
 */
export function levelLock(world, dir, n, g) {
  const wk = (dir === 'import' ? world.nations.tariffImpWk : world.nations.tariffExpWk)?.[n * world.dims.nGoods + g] ?? NEVER_CHANGED;
  const age = world.week - wk;
  if (wk <= NEVER_CHANGED || age >= LEVEL_COOLDOWN_WEEKS) return { locked: false, until: null, undoUntil: null };
  if (age <= LEVEL_GRACE_WEEKS) return { locked: false, until: wk + LEVEL_COOLDOWN_WEEKS, undoUntil: wk + LEVEL_GRACE_WEEKS };
  return { locked: true, until: wk + LEVEL_COOLDOWN_WEEKS, undoUntil: null };
}

/**
 * setLevel(world, dir, n, g, level) -> null, or a reject code ('bad_level' | 'bad_dir' | 'law' | 'level_locked'). The one rule for the
 * player and the AI. Setting the level already in force is accepted and starts no cooldown.
 */
export function setLevel(world, dir, n, g, level) {
  if (dir !== 'import' && dir !== 'export') return 'bad_dir';
  if (!Number.isInteger(level) || level < -3 || level > 3) return 'bad_level';
  const nat = world.nations, i = n * world.dims.nGoods + g;
  const lv = dir === 'import' ? nat.tariffImp : nat.tariffExp, wk = dir === 'import' ? nat.tariffImpWk : nat.tariffExpWk;
  if (legalLevel(LAW_CAPS[lawOf(world, n)], dir, level) !== level) return 'law';
  if (lv[i] === level) return null;
  const lock = levelLock(world, dir, n, g);
  if (lock.locked) return 'level_locked';
  if (lock.undoUntil === null) wk[i] = world.week;   // a change after the grace or the lock starts a new cycle; inside the grace the cycle stays
  lv[i] = level;
  return null;
}

/**
 * migrateTariffExceptions(world, tables) -> number moved. Saves from before per-good levels hold exceptions
 * protect / subsidise: protect -> import level +2 (High Tariffs), subsidise -> export level -1 (Low Subventions); embargoes stay.
 * The level arrays of a save without them are already at the new-game defaults by fillMissing.
 */
export function migrateTariffExceptions(world, tables) {
  const list = world.trade?.exceptions;
  if (!list || !list.some((e) => e.kind === 'protect' || e.kind === 'subsidise')) return 0;
  const nat = world.nations, nG = world.dims.nGoods;
  let moved = 0;
  const keep = [];
  for (const e of list) {
    if (e.kind !== 'protect' && e.kind !== 'subsidise') { keep.push(e); continue; }
    const n = tables.nations.index.get(e.nation), g = tables.goods.index.get(e.good);
    if (n === undefined || g === undefined) continue;
    if (e.kind === 'protect') nat.tariffImp[n * nG + g] = 2; else nat.tariffExp[n * nG + g] = -1;
    moved++;
  }
  world.trade.exceptions = keep;
  return moved;
}

/**
 * Command handlers (added to core/commands COMMANDS at integration; they set orders, never move money).
 *   setTariff     { level: 0|1|2 }                       (the Trade Policy law step; Phase 5 moves it behind the law campaign)
 *   setTariffLevel { good, dir: 'import'|'export', level: -3..3 }   (per good; cooldown; rejects 'level_locked' / 'bad_level')
 *   tariffException { good, kind: 'embargo' | null }     (null removes)
 *   override      { kind: OVERRIDE, target?, good?, state?, leg?, weeks = 26 } | { cancel: index }
 * The scenario tool maps its `embargo` / `export_ban` shocks onto `override`.
 */
function reject(ctx, cmd, code) { ctx.alert({ kind: 'command-rejected', command: cmd.kind, code }); }

function cmdNation(ctx, cmd) {
  const n = ctx.tables.nations.index.get(cmd.nation);
  if (n === undefined) { reject(ctx, cmd, 'unknown_nation'); return -1; }
  return n;
}

/** syncClosedLegs(world, tables): legs.closed = 1 exactly for legs named by a live CLOSE_LEG override. */
export function syncClosedLegs(world, tables) {
  const closed = world.legs?.closed;
  if (!closed) return;
  closed.fill(0);
  for (const o of world.trade.overrides) {
    if (o.kind !== OVERRIDE.CLOSE_LEG) continue;
    const l = tables.legs?.index?.get(o.leg);
    if (l !== undefined && l < closed.length) closed[l] = 1;
  }
}

export const COMMANDS = Object.freeze({
  /** debug_free_freight { on } (debug, Freight screen): every route ships with no freight cost and no capacity limit
   *  (legs.freeFreight). For testing the price system; any nation may send it; it applies to the whole world. */
  debug_free_freight(ctx, cmd) {
    if (!ctx.world.trade) return reject(ctx, cmd, 'no_trade');
    ctx.world.trade.freeFreight = cmd.args?.on === true;
  },

  setTariff(ctx, cmd) {
    const n = cmdNation(ctx, cmd); if (n < 0) return;
    let level = cmd.args?.level;
    if (typeof level === 'string') level = TARIFF_LAW_IDS.indexOf(level);
    if (!Number.isInteger(level) || level < 0 || level >= TARIFF_LEVELS.length) return reject(ctx, cmd, 'bad_level');
    // night 3 (bible s.10: a law moves by campaign): with politics running, the player's tariff is the Tariff law; a
    // direct set skipped the campaign. AI nations campaign too (ai/treasury 'campaign'); only stage A (politics off)
    // and the unclaimed land (no Cabinet) still set it here.
    if (ctx.world.politics && n === ctx.world.setup?.player && level !== ctx.world.nations.tariffLevel[n]) return reject(ctx, cmd, 'law');
    applyTradeLaw(ctx.world, n, level);
  },

  tariffException(ctx, cmd) {
    const n = cmdNation(ctx, cmd); if (n < 0) return;
    const { world, tables } = ctx;
    const { good, kind = null } = cmd.args ?? {};
    if (!tables.goods.index.has(good)) return reject(ctx, cmd, 'unknown_good');
    if (kind !== null && !Object.values(EXCEPTION).includes(kind)) return reject(ctx, cmd, 'bad_kind');
    const nid = tables.nations.rows[n].id;
    const rest = world.trade.exceptions.filter((e) => !(e.nation === nid && e.good === good));
    if (kind !== null) rest.push({ nation: nid, good, kind });
    world.trade.exceptions = rest;
  },

  setTariffLevel(ctx, cmd) {
    const n = cmdNation(ctx, cmd); if (n < 0) return;
    const { good, dir, level } = cmd.args ?? {};
    const g = ctx.tables.goods.index.get(good);
    if (g === undefined) return reject(ctx, cmd, 'unknown_good');
    const code = setLevel(ctx.world, dir, n, g, level);
    if (code) reject(ctx, cmd, code);
  },

  override(ctx, cmd) {
    const n = cmdNation(ctx, cmd); if (n < 0) return;
    const { world, tables } = ctx;
    const nid = tables.nations.rows[n].id;
    const a = cmd.args ?? {};
    const list = world.trade.overrides;
    if (a.cancel !== undefined) {
      const i = a.cancel;
      if (!Number.isInteger(i) || i < 0 || i >= list.length || list[i].nation !== nid) return reject(ctx, cmd, 'bad_cancel');
      list.splice(i, 1);
      syncClosedLegs(world, tables);
      return;
    }
    const weeks = a.weeks ?? OVERRIDE_WEEKS;
    if (!Number.isInteger(weeks) || weeks < 1 || weeks > OVERRIDE_WEEKS) return reject(ctx, cmd, 'bad_weeks');
    const good = a.good ?? null, state = a.state ?? null;
    if (good !== null && !tables.goods.index.has(good)) return reject(ctx, cmd, 'unknown_good');
    let o;
    switch (a.kind) {
      case OVERRIDE.EMBARGO: {
        const t = tables.nations.index.get(a.target);
        if (t === undefined || t === n) return reject(ctx, cmd, 'bad_target');
        if (embargoBarred(world, n, t)) return reject(ctx, cmd, 'bloc_members');   // Market unification: members of one Power Bloc may not embargo each other
        o = { kind: a.kind, nation: nid, target: a.target, good };
        break;
      }
      case OVERRIDE.EXPORT_BAN: {
        if (state !== null) {
          const s = tables.states.index.get(state);
          if (s === undefined) return reject(ctx, cmd, 'unknown_state');
          if (world.states.nation[s] !== n) return reject(ctx, cmd, 'not_own_state');
        }
        o = { kind: a.kind, nation: nid, good, state };
        break;
      }
      case OVERRIDE.GUARANTEE: {
        const s = tables.states.index.get(state);
        if (s === undefined) return reject(ctx, cmd, 'unknown_state');
        if (world.states.nation[s] !== n) return reject(ctx, cmd, 'not_own_state');
        if (good === null) return reject(ctx, cmd, 'unknown_good');
        o = { kind: a.kind, nation: nid, good, state };
        break;
      }
      case OVERRIDE.CLOSE_LEG: {
        const l = tables.legs?.index?.get(a.leg);
        if (l === undefined) return reject(ctx, cmd, 'unknown_leg');
        const row = tables.legs.rows[l];
        const owns = (sid) => { const s = tables.states.index.get(sid); return s !== undefined && world.states.nation[s] === n; };
        if (!owns(row.from) && !owns(row.to)) return reject(ctx, cmd, 'not_own_leg');
        o = { kind: a.kind, nation: nid, leg: a.leg };
        break;
      }
      default: return reject(ctx, cmd, 'bad_kind');
    }
    o.from = world.week; o.until = world.week + weeks;
    const same = (x) => x.kind === o.kind && x.nation === o.nation && (x.target ?? null) === (o.target ?? null)
      && (x.good ?? null) === (o.good ?? null) && (x.state ?? null) === (o.state ?? null) && (x.leg ?? null) === (o.leg ?? null);
    world.trade.overrides = list.filter((x) => !same(x));   // re-issuing renews it
    world.trade.overrides.push(o);
    if (o.kind === OVERRIDE.CLOSE_LEG) syncClosedLegs(world, tables);
  },
});

/** expireOverrides(ctx): drop overrides with until <= week (alert 'override-expired'); alert 'override-expiring'
 *  when until - week === 2. */
export function expireOverrides(ctx) {
  const { world, tables } = ctx;
  const list = world.trade?.overrides;
  if (!list || !list.length) return;
  const keep = [];
  let legGone = false;
  for (const o of list) {
    const left = o.until - world.week;
    if (left <= 0) {
      ctx.alert({ kind: 'override-expired', nation: o.nation, override: o.kind, good: o.good ?? null });
      if (o.kind === OVERRIDE.CLOSE_LEG) legGone = true;
      continue;
    }
    if (left === 2) ctx.alert({ kind: 'override-expiring', nation: o.nation, override: o.kind, good: o.good ?? null });
    keep.push(o);
  }
  if (keep.length !== list.length) {
    world.trade.overrides = keep;
    if (legGone) syncClosedLegs(world, tables);
  }
}
