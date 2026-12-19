// Currencies, monetary standards, exchange rates, bullion, cross-border metal (Phase 3, package E).
// Contract: core/finance/CONTRACTS.md s.2 (stage 6.1), s.4.3. Spec: money.md s.1 (standards), s.2 (gold supply),
// s.3 (exchange rates), s.11 (cross-border lending); overseas.md s.5 (world gold timeline, owned there), s.6 (silver).
// nations.par (gold per currency unit) was fixed in Phase 2; from Phase 3 it moves here, once a week, and nowhere else.
// Gold and silver are created only by mine() (Aurelith mines, MINT) and worldOutput() (the timeline, into purses).

import { HOLDER } from '../money.js';
import { bankOp, newLoan, OP, BORROWER, loanRate, bankRateOf } from './banks.js';
import { hasTech } from './centralbank.js';
import { STANDARD } from './consts.js';

/** Monetary standard law steps (laws ids monetary_standard.*), stored per nation in nations.standard. */
export { STANDARD };   // finance/consts.js
export const STANDARD_LAW_IDS = Object.freeze(['monetary_standard.silver', 'monetary_standard.bimetallic',
  'monetary_standard.gold_standard', 'monetary_standard.paper_money']);
export const METAL = Object.freeze({ GOLD: 0, SILVER: 1 });

/** Currency constants (money s.1, s.3; overseas.md s.5-6). */
export const FX = Object.freeze({
  LEGAL_RATIO: 15.5,        // bimetallic legal ratio and the 1836 gold:silver price
  FLOAT_STEP: 1 / 26,       // paper: 1/26 of the gap a week ...
  FLOAT_STEP_PANIC: 1 / 8,  // ... 1/8 in a Panic
  NOTE_COVER: 3,            // gold standard: notes at most ~3 x gold reserve (shape tune in build)
  BACK_TO_GOLD: 1 / 3,      // going back to gold needs reserves >= 1/3 of notes
  DRAIN_ALERT: 0.10, DRAIN_WEEKS: 13, // gold defence alert: > 10% of reserves lost in a quarter
  FLOAT_RECORD: 0.02,       // 'float' reason when par moved 2%+ since the last record
});

/**
 * World gold timeline (overseas.md s.5.2; PROVISIONAL values, owned there). Rates a year by era; the rush and new-field
 * starts are drawn in windows at game start (stream 'finance'), hidden until they happen.
 */
export const BULLION = Object.freeze({
  ERA_IDS: Object.freeze(['scarce', 'rushes', 'plateau', 'famine', 'new_fields']),
  RATE: Object.freeze([0.022, 0.043, 0.028, 0.010, 0.038]),
  RUSH_WINDOW: Object.freeze([1845, 1852]),       // Far Prairies rush (Great rushes era starts)
  ISLES_WINDOW: Object.freeze([1849, 1856]),      // Southern Isles rush (inside the era; regional split only)
  NEW_FIELDS_WINDOW: Object.freeze([1890, 1898]),
  RUSH_YEARS: 19, PLATEAU_YEARS: 6,               // era lengths after the drawn rush start (1848-66, 1867-72)
  AURELITH_STOCK_SHARE: 0.15,                     // Aurelith money gold = 15% of the world stock at start (PROVISIONAL)
  REGION_SHARE: Object.freeze({ far_prairies: 0.45, southern_isles: 0.20, old_realms: 0.25, jade_coast: 0.10 }),
  SILVER_RATE_EARLY: 0.015, SILVER_RATE_LATE: 0.03, SILVER_SWITCH: 1870,
  OLD_REALMS_GOLD_WINDOW: Object.freeze([1870, 1875]),
  RATIO_K: 1.2,                                   // target ratio = 15.5 x (1 + 1.2 x share of coin demand left silver)
});

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

// ---------------------------------------------------------------- pure helpers (DONE)

/**
 * eraOf(year, plan) -> era index 0..4. DONE. plan = { rushStart, newFields } (drawn years):
 * scarce < rushStart <= rushes < rushStart + 19 <= plateau < + 6 <= famine < newFields <= new_fields.
 */
export function eraOf(year, plan) {
  if (year < plan.rushStart) return 0;
  if (year < plan.rushStart + BULLION.RUSH_YEARS) return 1;
  if (year < plan.rushStart + BULLION.RUSH_YEARS + BULLION.PLATEAU_YEARS) return 2;
  if (year < plan.newFields) return 3;
  return 4;
}

/** worldGoldWeek(stock, year, plan) -> world gold added this week = stock x era rate / 52. DONE. */
export const worldGoldWeek = (stock, year, plan) => stock * BULLION.RATE[eraOf(year, plan)] / 52;

/** silverRate(year) -> world silver growth a year: 1.5% to 1870, then 3%. DONE (overseas.md s.6). */
export const silverRate = (year) => (year < BULLION.SILVER_SWITCH ? BULLION.SILVER_RATE_EARLY : BULLION.SILVER_RATE_LATE);

/** targetRatio(leftSilverShare) -> gold:silver ratio target = 15.5 x (1 + 1.2 x share). DONE (overseas.md s.6). */
export const targetRatio = (leftSilverShare) => FX.LEGAL_RATIO * (1 + BULLION.RATIO_K * clamp(leftSilverShare, 0, 1));

/**
 * parOf(standard, metalPar, silverPrice, currentPar) -> gold per currency unit. DONE (money s.3).
 * GOLD: metalPar (gold per unit); SILVER: metalPar (silver per unit) x silverPrice (gold per silver);
 * BIMETALLIC: metalPar (gold per unit) while the legal ratio holds (the cheaper metal is shipped: currency.shipMetal);
 * PAPER: currentPar (floats; floatStep moves it).
 */
export function parOf(standard, metalPar, silverPrice, currentPar) {
  if (standard === STANDARD.SILVER) return metalPar * silverPrice;
  if (standard === STANDARD.PAPER) return currentPar;
  return metalPar;
}

/** floatStep(par, target, panic) -> par + (target - par) x (panic ? 1/8 : 1/26). DONE (money s.3). */
export const floatStep = (par, target, panic) => par + (target - par) * (panic ? FX.FLOAT_STEP_PANIC : FX.FLOAT_STEP);

/** drainAlert(reserveNow, reserve13WeeksAgo) -> true when more than 10% was lost. DONE (gold defence). */
export const drainAlert = (now, before) => before > 0 && (before - now) / before > FX.DRAIN_ALERT;

// ---------------------------------------------------------------- world state and stage functions

/**
 * Coin demand weights for the silver ratio (overseas.md s.6; PROVISIONAL, tune in build). Shares of world coin
 * demand: the Old Realms (silver until its drawn switch year) and Aurelith as a whole (split over its nations by start
 * money). Calibrated so "the Old Realms plus half of Aurelith on gold" gives 0.6 + 0.18 = 0.78 -> ratio ~30 : 1.
 * SILVER_DEMAND: share of a nation's coin demand that is silver, by STANDARD (bimetallic half).
 */
export const COIN = Object.freeze({
  OLD_REALMS: 0.6, AURELITH: 0.36,
  OLD_REALMS_YEARS: 20,      // the Old Realms leave silver over 20 years from their drawn year (history: 1871-93)
  SILVER_DEMAND: Object.freeze([1, 0.5, 0, 0]),
  RATIO_STEP: 1 / 26,        // silver price moves 1/26 of the gap to 1 / targetRatio a week (PROVISIONAL)
  OWED_REPAY: 1 / 13,        // metal owed overseas (short vault) repaid 1/13 a week from the vault (PROVISIONAL)
  RING: 13,                  // gold-drain look-back (weeks)
});

const GOLD_NATION = -1;      // tariffs.GOLD: the overseas side (par 1, gold)
const EPS = 1e-12;

/** standardOf(value) -> STANDARD index from a law id, a table name ('Gold standard', 'Silver', ...) or an index. */
export function standardOf(v, fallback = STANDARD.GOLD) {
  if (typeof v === 'number' && v >= 0 && v <= 3) return v | 0;
  if (typeof v !== 'string') return fallback;
  const i = STANDARD_LAW_IDS.indexOf(v);
  if (i >= 0) return i;
  const t = v.toLowerCase();
  if (t.startsWith('silver')) return STANDARD.SILVER;
  if (t.startsWith('bimetal')) return STANDARD.BIMETALLIC;
  if (t.startsWith('gold')) return STANDARD.GOLD;
  if (t.startsWith('paper')) return STANDARD.PAPER;
  return fallback;
}

const yearOf = (ctx) => ctx.date?.year ?? ((ctx.world.startYear ?? 1836) + Math.floor(ctx.world.week / 52));

/** metalValue(world, n, par, sp) -> vault metal of n's banks in n's currency at the given par and silver price. */
function metalValue(world, n, par, sp) {
  const B = world.banks;
  return (B.gold[n] + B.silver[n] * sp) / par;
}

/**
 * init(world, tables, rng): nations.standard / metalPar from nations rows (default gold, par 1 on test maps);
 * continent.bullion { plan (drawn from rng.stream('finance') in the windows), goldStock = Aurelith money gold /
 * 0.15, goldStock0 = the start's goldStock (the overseas purses' yardstick grows with goldStock ÷ goldStock0: owner
 * answer to REVIEW-MONEY-FLOW R2-Q2 (b), 16 Dec 2026; overseas.yardstick), silverStock, silverPrice = 1/15.5, era,
 * minedWeek, outputWeek }.
 * Also (contract s.6 additions, plain data): nations.goldMiner (row goldMiner: true -> 1, or a share);
 * bullion { timelineWeek, coinW, coinStart (silver ratio), owed (gold owed overseas by a short vault), parNoted
 * ('float' records), drainRing / drainOn ('gold-drain' alert) }.
 */
export function init(world, tables, rng) {
  const nat = world.nations, nN = world.dims.nNations, rows = tables.nations.rows;
  const sp0 = 1 / FX.LEGAL_RATIO;
  if (!nat.par) nat.par = new Float64Array(nN).fill(1);
  if (!nat.standard) nat.standard = new Int8Array(nN).fill(STANDARD.GOLD);
  if (!nat.metalPar) nat.metalPar = new Float64Array(nN);
  nat.goldMiner = new Float64Array(nN);
  for (let n = 0; n < nN; n++) {
    const r = rows[n];
    const st = standardOf(r.monetaryStandard, nat.standard[n]);
    nat.standard[n] = st;
    if (st === STANDARD.SILVER) {
      nat.metalPar[n] = typeof r.silverPar === 'number' && r.silverPar > 0 ? r.silverPar : nat.par[n] / sp0;
    } else {
      nat.metalPar[n] = typeof r.goldPar === 'number' && r.goldPar > 0 ? r.goldPar : nat.par[n];
    }
    nat.par[n] = parOf(st, nat.metalPar[n], sp0, nat.par[n]);
    const gm = r.goldMiner;
    nat.goldMiner[n] = gm === true ? 1 : (typeof gm === 'number' && gm > 0 ? gm : 0);
  }
  if (!world.flows.metalMade) world.flows.metalMade = new Float64Array(2);

  const fin = rng.stream('finance');
  const draw = (w) => w[0] + fin.int(w[1] - w[0] + 1);
  const plan = {
    rushStart: draw(BULLION.RUSH_WINDOW), islesStart: draw(BULLION.ISLES_WINDOW),
    newFields: draw(BULLION.NEW_FIELDS_WINDOW), oldRealmsGold: draw(BULLION.OLD_REALMS_GOLD_WINDOW),
  };

  const B = world.banks, C = world.central;
  let gold = 0, silver = 0, money = 0;
  const coinW = new Float64Array(nN), coinStart = new Float64Array(nN);
  for (let n = 0; n < nN; n++) {
    gold += B.gold[n] + B.hoardGold[n] + (C?.gold ? C.gold[n] : 0);
    silver += B.silver[n] + B.hoardSilver[n] + (C?.silver ? C.silver[n] : 0);
    coinW[n] = Math.max(0, (B.deposits[n] + B.hoard[n]) * nat.par[n]);
    money += coinW[n];
    coinStart[n] = COIN.SILVER_DEMAND[nat.standard[n]];
  }
  for (let n = 0; n < nN; n++) coinW[n] = money > 0 ? COIN.AURELITH * coinW[n] / money : COIN.AURELITH / nN;
  const goldStock = gold / BULLION.AURELITH_STOCK_SHARE;
  const silverStock = silver > 0 ? silver / BULLION.AURELITH_STOCK_SHARE : goldStock * FX.LEGAL_RATIO; // PROVISIONAL
  const year = world.startYear ?? 1836;
  const drainRing = new Float64Array(nN * COIN.RING);
  for (let n = 0; n < nN; n++) drainRing.fill(B.gold[n], n * COIN.RING, (n + 1) * COIN.RING);
  world.continent.bullion = {
    plan, goldStock, goldStock0: goldStock, silverStock, silverPrice: sp0, era: eraOf(year, plan), rate: null,
    minedWeek: 0, outputWeek: 0, timelineWeek: 0,
    coinW, coinStart, owed: new Float64Array(nN), parNoted: Float64Array.from(nat.par),
    drainRing, drainOn: new Uint8Array(nN),
  };
}

/**
 * leftSilverShare(world, year) -> share of world coin demand that has left silver since the start (overseas.md s.6):
 * the Old Realms leaving over OLD_REALMS_YEARS from its drawn switch year, plus each Aurelith nation's weight x the silver demand it gave up.
 */
export function leftSilverShare(world, year) {
  const bu = world.continent.bullion, std = world.nations.standard;
  let left = COIN.OLD_REALMS * clamp((year - bu.plan.oldRealmsGold + 1) / COIN.OLD_REALMS_YEARS, 0, 1);
  for (let n = 0; n < bu.coinW.length; n++) {
    left += bu.coinW[n] * Math.max(0, bu.coinStart[n] - COIN.SILVER_DEMAND[std[n]]);
  }
  return left;
}

/**
 * weekly(ctx): stage 6.1. worldOutput; mine; silver price toward targetRatio; par for every nation (parOf, paper
 * floatStep toward paperTarget); REVAL of vault metal and foreign claims to capital; alerts 'gold-drain';
 * reasons 'era', 'float'.
 * Order inside (contract note): the timeline's week is fixed first, then mine() (Aurelith's share), then worldOutput()
 * (the timeline minus what Aurelith mined this week), then metal owed overseas is repaid, then prices and par move.
 */
export function weekly(ctx) {
  const { world, tables } = ctx;
  const bu = world.continent.bullion, nat = world.nations, B = world.banks, nN = world.dims.nNations;
  const year = yearOf(ctx);
  bu.minedWeek = 0; bu.outputWeek = 0;

  const era = eraOf(year, bu.plan);
  if (era !== bu.era) {
    bu.era = era;
    ctx.reason({ kind: 'fx', actor: { type: 'continent' }, act: 'era', target: { type: 'era', id: BULLION.ERA_IDS[era] },
      amount: BULLION.RATE[era], because: [{ factor: 'gold_stock', value: bu.goldStock }] });
  }
  // bu.rate: a fixed yearly rate in place of the era table (scenario / test set-up; null = the timeline)
  bu.timelineWeek = bu.rate != null ? bu.goldStock * bu.rate / 52 : worldGoldWeek(bu.goldStock, year, bu.plan);
  mine(ctx);
  worldOutput(ctx);
  bu.silverStock += bu.silverStock * silverRate(year) / 52;
  repayOwed(ctx);

  // values at the old par and silver price (metal is fixed from here on, so REVAL is the price move alone)
  const sp0 = bu.silverPrice, par0 = Float64Array.from(nat.par);
  const v0 = new Float64Array(nN);
  for (let n = 0; n < nN; n++) v0[n] = metalValue(world, n, par0[n], sp0);

  const ratio = targetRatio(leftSilverShare(world, year));
  bu.silverPrice = sp0 + (1 / ratio - sp0) * COIN.RATIO_STEP;
  let moved = bu.silverPrice !== sp0;
  for (let n = 0; n < nN; n++) {
    const st = nat.standard[n];
    let p;
    if (st === STANDARD.PAPER) p = floatStep(nat.par[n], paperTarget(world, n), !!(B.panic && B.panic[n]));
    else p = parOf(st, nat.metalPar[n], bu.silverPrice, nat.par[n]);
    if (p > 0 && p !== nat.par[n]) { nat.par[n] = p; moved = true; }
    if (st === STANDARD.PAPER && Math.abs(nat.par[n] - bu.parNoted[n]) >= FX.FLOAT_RECORD * bu.parNoted[n]) {
      ctx.reason({ kind: 'fx', actor: { type: 'nation', id: tables.nations.rows[n].id }, act: 'float', amount: nat.par[n],
        because: [{ factor: 'par_change', value: nat.par[n] / bu.parNoted[n] - 1 }, { factor: 'target', value: paperTarget(world, n) }] });
      bu.parNoted[n] = nat.par[n];
    }
  }
  if (moved) revalue(ctx, par0, v0);
  goldDrain(ctx);
}

/**
 * revalue(ctx, par0, v0): REVAL. Coin in the hoards is re-tied to the new par (hoard x par = hoard metal: metal moves
 * between vault and hoard, PROVISIONAL), then per nation: capital += Δ(vault metal value) + Δ(foreign claims value).
 * Foreign claims: loans abroad (bank n, cur != n), interbank borrowings (borrower BANK n: a negative claim), gold owed
 * overseas, foreign bonds. banks.foreign / foreignBonds are revalued here (contract note: currency writes them for
 * REVAL only); capital moves through bankOp(REVAL).
 */
function revalue(ctx, par0, v0) {
  const world = ctx.world, nat = world.nations, B = world.banks, bu = world.continent.bullion, nN = world.dims.nNations;
  const par = nat.par, sp = bu.silverPrice;
  const short = new Float64Array(nN);
  for (let n = 0; n < nN; n++) short[n] = retieHoard(world, n);
  const dF = new Float64Array(nN), dFB = new Float64Array(nN);
  const dfx = (c, m) => par[c] / par[m] - par0[c] / par0[m];
  const loans = world.credit?.loans ?? [];
  for (const L of loans) {
    const amt = L.principal + (L.arrears || 0);
    if (!(amt !== 0)) continue;
    if (L.bank >= 0 && L.cur !== L.bank) dF[L.bank] += amt * dfx(L.cur, L.bank);
    if (L.kind === 'interbank' && L.bId >= 0 && L.cur !== L.bId) dF[L.bId] -= amt * dfx(L.cur, L.bId);
  }
  for (const b of world.credit?.bonds ?? []) {
    if (b.holderType === 'foreign' && b.holder !== b.issuer && b.face > 0) dFB[b.holder] += b.face * dfx(b.issuer, b.holder);
  }
  for (let n = 0; n < nN; n++) {
    dF[n] -= bu.owed[n] * (1 / par[n] - 1 / par0[n]);
    const dm = metalValue(world, n, par[n], sp) - v0[n];
    if (dF[n] !== 0) B.foreign[n] += dF[n];
    if (dFB[n] !== 0) B.foreignBonds[n] += dFB[n];
    const d = dm + dF[n] + dFB[n];
    if (d !== 0) bankOp(ctx, n, OP.REVAL, HOLDER.NONE, n, d);
  }
  // A vault too short of metal to re-tie its hoard: the rest comes from overseas as gold owed (as shipMetal for a short
  // vault paying overseas; repayOwed pays it back), a negative foreign claim and a loss to the bank. Booked after the
  // loop above, at the new par, so the owed revaluation there does not touch it.
  const o = world.continent.overseas;
  for (let n = 0; n < nN; n++) {
    const need = short[n];
    if (!(need > 0)) continue;
    let tot = 0;
    for (let r = 0; r < o.purse.length; r++) tot += Math.max(0, o.purse[r]);
    for (let r = 0; r < o.purse.length; r++) o.purse[r] -= tot > 0 ? need * Math.max(0, o.purse[r]) / tot : need / o.purse.length;
    B.hoardGold[n] += need;
    bu.owed[n] += need;
    B.foreign[n] -= need / par[n];
    bankOp(ctx, n, OP.REVAL, HOLDER.NONE, n, -need / par[n]);
  }
}

/**
 * Coin is metal: move the standard metal between vault and hoard so hoard x par = hoardGold + hoardSilver x price.
 * -> the gold value the vault could not supply (0 when it could); revalue books it as gold owed overseas.
 */
function retieHoard(world, n) {
  const B = world.banks, sp = world.continent.bullion.silverPrice;
  const gap = B.hoard[n] * world.nations.par[n] - (B.hoardGold[n] + B.hoardSilver[n] * sp); // gold value
  if (Math.abs(gap) < EPS) return 0;
  const silverFirst = world.nations.standard[n] === STANDARD.SILVER;
  if (gap > 0) {             // the hoard needs more metal: from the vault (never below 0)
    let need = gap;
    for (const m of silverFirst ? [METAL.SILVER, METAL.GOLD] : [METAL.GOLD, METAL.SILVER]) {
      const k = m === METAL.GOLD ? 'gold' : 'silver', h = m === METAL.GOLD ? 'hoardGold' : 'hoardSilver';
      const val = m === METAL.GOLD ? 1 : sp, take = Math.min(need, B[k][n] * val);
      if (take > 0) { B[k][n] -= take / val; B[h][n] += take / val; need -= take; }
    }
    return world.continent.overseas && need > EPS ? need : 0;
  } else {                   // too much metal in the hoard: back to the vault
    let give = -gap;
    for (const m of silverFirst ? [METAL.SILVER, METAL.GOLD] : [METAL.GOLD, METAL.SILVER]) {
      const k = m === METAL.GOLD ? 'gold' : 'silver', h = m === METAL.GOLD ? 'hoardGold' : 'hoardSilver';
      const val = m === METAL.GOLD ? 1 : sp, take = Math.min(give, B[h][n] * val);
      if (take > 0) { B[h][n] -= take / val; B[k][n] += take / val; give -= take; }
    }
  }
  return 0;
}

/** Gold defence alert (money s.3): a gold-standard vault that lost > 10% in 13 weeks; alert on entry only. */
function goldDrain(ctx) {
  const world = ctx.world, B = world.banks, bu = world.continent.bullion, nN = world.dims.nNations;
  const slot = world.week % COIN.RING;
  for (let n = 0; n < nN; n++) {
    const i = n * COIN.RING + slot, before = bu.drainRing[i], now = B.gold[n];
    bu.drainRing[i] = now;
    const on = world.nations.standard[n] === STANDARD.GOLD && drainAlert(now, before) ? 1 : 0;
    if (on && !bu.drainOn[n]) {
      ctx.alert({ kind: 'gold-drain', nation: ctx.tables.nations.rows[n].id, lost: (before - now) / before });
    }
    bu.drainOn[n] = on;
  }
}

/**
 * worldOutput(ctx) -> gold into the purses: the timeline's gold this week (worldGoldWeek - Aurelith's mined gold this week,
 * at least 0) x purseShare into the overseas purses by region share (test maps: equal shares); goldStock += total;
 * flows.metalMade[GOLD] += what the purses got.
 * Region shares: BULLION.REGION_SHARE when every region id is in it (normalised), else equal. No purses: no output.
 */
export function worldOutput(ctx) {
  const { world, tables } = ctx;
  const bu = world.continent.bullion, o = world.continent.overseas;
  if (!o || !o.purse.length) return 0;
  const total = Math.max(0, bu.timelineWeek - bu.minedWeek);
  if (!(total > 0)) return 0;
  // The purses are the regions' trading gold, a sliver of the overseas stock (2 years of trade against ~85% of the world's
  // gold): they take the regions' new gold in that proportion, so the mines alone grow a purse as fast as its yardstick
  // (goldStock ÷ goldStock0) and move no bids, as R2-Q2 (b) meant. All of it into the purses grew them 2-15x in two years
  // with no trade (19 Dec 2026). The rest stays in the world stock outside the game's books.
  const toPurses = total * purseShare(o, bu);
  const shares = regionShares(tables, o.purse.length);
  for (let r = 0; r < o.purse.length; r++) o.purse[r] += toPurses * shares[r];
  bu.goldStock += total;
  bu.outputWeek += total;
  world.flows.metalMade[METAL.GOLD] += toPurses;
  return toPurses;
}

/** purseShare(o, bu) -> the purses' share of the overseas gold stock at the start: Σ normalPurse ÷ (goldStock0 x (1 - Aurelith's share)), at most 1; 1 without normal purses (test maps). */
export function purseShare(o, bu) {
  let sum = 0;
  for (let r = 0; r < (o.normalPurse?.length ?? 0); r++) sum += o.normalPurse[r];
  const away = (bu.goldStock0 ?? bu.goldStock) * (1 - BULLION.AURELITH_STOCK_SHARE);
  return sum > 0 && away > 0 ? Math.min(1, sum / away) : 1;
}

function regionShares(tables, nR) {
  const rows = tables.overseas_regions?.rows ?? [];
  const out = new Float64Array(nR);
  let sum = 0, known = rows.length === nR;
  for (let r = 0; r < nR && known; r++) {
    const s = BULLION.REGION_SHARE[rows[r].id];
    if (s === undefined) known = false; else { out[r] = s; sum += s; }
  }
  if (known && sum > 0) for (let r = 0; r < nR; r++) out[r] /= sum;
  else out.fill(1 / nR);
  return out;
}

/**
 * mintMetal(ctx, n, metal, qty, holderType, holderId) -> value paid (n's currency). The mint buys qty of metal at its
 * value (gold 1, silver at silverPrice; ÷ par): vault metal += qty, MINT to the seller (deposits += value);
 * flows.metalMade, minedWeek (gold) and the world stocks grow. Used by mine() and the scenario 'gold' shock.
 */
export function mintMetal(ctx, n, metal, qty, holderType, holderId) {
  if (!(qty > 0)) return 0;
  const world = ctx.world, bu = world.continent.bullion, B = world.banks;
  const v = qty * (metal === METAL.GOLD ? 1 : bu.silverPrice) / world.nations.par[n];
  if (metal === METAL.GOLD) { B.gold[n] += qty; bu.minedWeek += qty; bu.goldStock += qty; }
  else { B.silver[n] += qty; bu.silverStock += qty; }
  world.flows.metalMade[metal] += qty;
  bankOp(ctx, n, OP.MINT, holderType, holderId, v);
  return v;
}

/**
 * mintMoney(ctx, n, value, holderType, holderId) -> value: minting without metal (Raymond, 19 Dec 2026): MINT to the
 * holder (deposits += value) and the banks hold it as base money like coin (banks.issued, as subsistence income), so
 * vault metal, goldStock and minedWeek are untouched and the world's gold follows its timeline. The treasury's mint.
 */
export function mintMoney(ctx, n, value, holderType, holderId) {
  if (!(value > 0)) return 0;
  const B = ctx.world.banks;
  bankOp(ctx, n, OP.MINT, holderType, holderId, value);
  if (!B.issued || B.issued.length !== ctx.world.dims.nNations) B.issued = new Float64Array(ctx.world.dims.nNations);
  B.issued[n] += value;
  return value;
}

/**
 * mine(ctx): Aurelith gold and silver. Full tables: the mint buys the week's gold / silver output in each state
 * at the metal's par value (MINT to the selling building: vault metal +=, deposits +=). Test maps: nations with
 * goldMiner mine a fixed share of the timeline's week (PROVISIONAL), MINT to OWNERS[n]. flows.metalMade +=.
 * Test maps: qty = goldMiner x AURELITH_STOCK_SHARE x the timeline's week (goldMiner 1 = Aurelith's whole ~15% share).
 * Full tables (no goldMiner row): the mint takes every building's unsold gold / silver (held stock; goods booked as
 * used at the cell); one unit of the good = its basePrice in gold value at the 1836 price (silver: x 15.5 metal units).
 */
export function mine(ctx) {
  const { world, tables } = ctx;
  const bu = world.continent.bullion, nat = world.nations, nN = world.dims.nNations;
  let anyMiner = false;
  for (let n = 0; n < nN; n++) {
    if (!(nat.goldMiner[n] > 0)) continue;
    anyMiner = true;
    mintMetal(ctx, n, METAL.GOLD, nat.goldMiner[n] * BULLION.AURELITH_STOCK_SHARE * bu.timelineWeek, HOLDER.OWNERS, n);
  }
  if (anyMiner || !tables.goods?.index) return;
  const nG = world.dims.nGoods;
  for (const [id, metal] of [['gold', METAL.GOLD], ['silver', METAL.SILVER]]) {
    const g = tables.goods.index.get(id);
    if (g === undefined) continue;
    const row = tables.goods.rows[g];
    const perUnit = (row.basePrice ?? 1) * (metal === METAL.GOLD ? 1 : FX.LEGAL_RATIO);
    for (let b = 0; b < world.buildings.length; b++) {
      const bd = world.buildings[b], q = bd.held?.[id] ?? 0;
      if (!(q > 0)) continue;
      const cell = bd.state * nG + g;
      bd.held[id] = 0;
      world.stocks.qty[cell] -= q;
      world.flows.used[cell] += q;
      mintMetal(ctx, world.states.nation[bd.state], metal, q * perUnit, HOLDER.BUILDING, b);
    }
  }
}

/**
 * paperTarget(world, n) -> target par for a Paper money nation (trade balance, inflation against partners, rate gap,
 * confidence). PROVISIONAL, tune in build: returns the current par until written.
 */
export function paperTarget(world, n) {
  return world.nations.par[n];
}

/** Order in which a payer's vault metals are shipped: its standard metal first (bimetallic: the dearer one, money s.1). */
function shipOrder(world, n) {
  const st = world.nations.standard[n];
  if (st === STANDARD.SILVER) return [METAL.SILVER, METAL.GOLD];
  if (st === STANDARD.BIMETALLIC && world.continent.bullion.silverPrice > 1 / FX.LEGAL_RATIO) return [METAL.SILVER, METAL.GOLD];
  return [METAL.GOLD, METAL.SILVER];
}

/**
 * shipMetal(ctx, fromNation, toNation, goldValue) -> metal shipped (gold value). Called by payAcross and by
 * cross-border loans (contract s.4.3). Payer's standard metal first (silver valued at silverPrice), then the other;
 * a shortfall becomes an interbank loan from toNation's banks (banks.newLoan kind 'interbank'). fromNation or
 * toNation GOLD (-1): the overseas purses (gold only).
 * The purse side is cash (gold) moved by payAcross itself: here an overseas payer only adds gold to the payee's vault,
 * and an overseas payee gets gold only (no silver; silver to the Jade Coast is not Phase 3). A vault short of gold
 * paying overseas: the unpaid gold is taken back from the purses (in proportion; or purse `region` when given) and
 * owed (bullion.owed[n], a negative foreign claim), repaid 1/13 a week from the vault (PROVISIONAL).
 */
export function shipMetal(ctx, fromNation, toNation, goldValue, region = -1) {
  if (!(goldValue > 0) || fromNation === toNation) return 0;
  const world = ctx.world, B = world.banks, bu = world.continent.bullion, sp = bu.silverPrice;
  if (fromNation === GOLD_NATION) { B.gold[toNation] += goldValue; return goldValue; }
  let need = goldValue;
  const order = toNation === GOLD_NATION ? [METAL.GOLD] : shipOrder(world, fromNation);
  for (const m of order) {
    if (!(need > EPS)) break;
    const k = m === METAL.GOLD ? 'gold' : 'silver', val = m === METAL.GOLD ? 1 : sp;
    const take = Math.min(need, Math.max(0, B[k][fromNation]) * val);
    if (!(take > 0)) continue;
    const q = take / val;
    B[k][fromNation] -= q;
    if (toNation !== GOLD_NATION) B[k][toNation] += q;
    need -= take;
  }
  if (need <= EPS) return goldValue;
  const par = world.nations.par;
  if (toNation === GOLD_NATION) {
    const o = world.continent.overseas;
    if (region >= 0) o.purse[region] -= need;
    else {
      let tot = 0;
      for (let r = 0; r < o.purse.length; r++) tot += Math.max(0, o.purse[r]);
      for (let r = 0; r < o.purse.length; r++) o.purse[r] -= tot > 0 ? need * Math.max(0, o.purse[r]) / tot : need / o.purse.length;
    }
    bu.owed[fromNation] += need;
    B.foreign[fromNation] -= need / par[fromNation];
  } else {
    const conf = B.conf ? B.conf[toNation] : 60;
    newLoan(ctx, { bank: toNation, kind: 'interbank', bType: BORROWER.BANK, bId: fromNation,
      principal: need / par[toNation], rate: loanRate(bankRateOf(world, toNation), conf, true) });
  }
  return goldValue - need;
}

/** repayOwed(ctx): gold owed overseas (short vault) is repaid 1/13 a week, as far as the vault's gold allows. */
function repayOwed(ctx) {
  const world = ctx.world, B = world.banks, bu = world.continent.bullion, o = world.continent.overseas;
  if (!o) return;
  for (let n = 0; n < bu.owed.length; n++) {
    if (!(bu.owed[n] > 0)) continue;
    const x = Math.min(bu.owed[n] * (bu.owed[n] < 1e-6 ? 1 : COIN.OWED_REPAY), Math.max(0, B.gold[n]));
    if (!(x > 0)) continue;
    B.gold[n] -= x;
    let tot = 0;
    for (let r = 0; r < o.normalPurse.length; r++) tot += o.normalPurse[r];
    for (let r = 0; r < o.purse.length; r++) o.purse[r] += tot > 0 ? x * o.normalPurse[r] / tot : x / o.purse.length;
    bu.owed[n] -= x;
    B.foreign[n] += x / world.nations.par[n];
  }
}

function reject(ctx, cmd, code) { ctx.alert({ kind: 'command-rejected', command: cmd.kind, code }); }
function nationOfCmd(ctx, cmd) {
  const n = typeof cmd.nation === 'number' ? cmd.nation : ctx.tables.nations.index.get(cmd.nation);
  if (n === undefined || n < 0 || n >= ctx.world.dims.nNations) { reject(ctx, cmd, 'unknown_nation'); return -1; }
  return n;
}

/**
 * switchStandard(world, n, st): sets the law and re-pegs at today's par (no jump in the exchange rate):
 * silver metalPar = par / silverPrice; gold / bimetallic metalPar = par; paper keeps metalPar (unused while it floats).
 */
export function switchStandard(world, n, st) {
  const nat = world.nations, sp = world.continent.bullion.silverPrice;
  if (st === STANDARD.SILVER) nat.metalPar[n] = nat.par[n] / sp;
  else if (st !== STANDARD.PAPER) nat.metalPar[n] = nat.par[n];
  nat.standard[n] = st;
  world.continent.bullion.parNoted[n] = nat.par[n];
}

/**
 * COMMANDS: setStandard { standard } (the law, set by politics in Phase 5; here for scenarios), suspendGold {}
 * (crisis card: gold -> paper at once). A gold find is a scenario shock / event booked through mine().
 * setStandard: Paper money needs T-29 (rejected 'tech'); leaving Paper for a metal needs vault + central bank metal
 * worth at least 1/3 of the notes (deposits + coin; rejected 'reserves'). suspendGold: only a gold nation ('not_gold').
 * Commands never move money: they set the law and the peg (switchStandard).
 */
export const COMMANDS = Object.freeze({
  setStandard(ctx, cmd) {
    const n = nationOfCmd(ctx, cmd); if (n < 0) return;
    const raw = cmd.args?.standard ?? cmd.standard;
    const st = standardOf(raw, -1);
    if (st < 0) return reject(ctx, cmd, 'unknown_standard');
    const world = ctx.world, nat = world.nations;
    if (st === nat.standard[n]) return;
    if (st === STANDARD.PAPER && !hasTech(world, ctx.tables, n, 'T-29')) return reject(ctx, cmd, 'tech');
    if (nat.standard[n] === STANDARD.PAPER) {
      const B = world.banks, C = world.central, sp = world.continent.bullion.silverPrice;
      const metal = B.gold[n] + B.silver[n] * sp + (C?.gold ? C.gold[n] + C.silver[n] * sp : 0);
      const notes = (B.deposits[n] + B.hoard[n]) * nat.par[n];
      if (metal < FX.BACK_TO_GOLD * notes) return reject(ctx, cmd, 'reserves');
    }
    switchStandard(world, n, st);
  },
  suspendGold(ctx, cmd) {
    const n = nationOfCmd(ctx, cmd); if (n < 0) return;
    if (ctx.world.nations.standard[n] !== STANDARD.GOLD) return reject(ctx, cmd, 'not_gold');
    switchStandard(ctx.world, n, STANDARD.PAPER);
  },
});
