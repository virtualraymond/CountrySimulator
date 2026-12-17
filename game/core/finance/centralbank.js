// The central bank: bank rate, lender of last resort, lending limit, building-loan limit (Phase 3, package D).
// Contract: core/finance/CONTRACTS.md s.2 (stage 6.2). Spec: money.md s.10 (role decided: fewer bank failures,
// smaller panics; tools gated by techs), capital.md s.3.4 (building-loan limit). Test-model form: model3.py banks().
// Tooltips and records never claim milder slumps. Every tool needs the Central bank law in force (nations.banking
// === BANKING.CENTRAL, which itself needs T-29 and Chartered banks first).

import { BANKING, RATIOS, OWNERS_SHARE } from './banks.js';
import * as currency from './currency.js';
import { unemployment as joblessShare } from '../people.js';

/** Tech gates (tech_tree.md owns ids). */
export const GATE = Object.freeze({
  BANK_RATE: 'T-29',        // Bank of issue: Central bank step, Paper money step, bank rate
  CLEARING: 'T-34',         // Clearing houses: contagion halved
  LOLR: 'T-38',             // Last-resort lending
  BONDS_ABROAD: 'T-39',     // banks may buy foreign government bonds
  LEND_ABROAD: 'T-43',      // banks may lend in foreign states
  LIMITS: 'T-44',           // Bank inspection: lending limit and building-loan limit
  BIMETALLIC: 'T-46',       // Mint assaying: Bimetallic step
});

/** Central bank constants (money s.10; test-model values). Rates yearly. */
export const CB = Object.freeze({
  RATE_MIN: 0.02, RATE_MAX: 0.10, RATE_STEP: 0.005, RATE_EVERY: 4, // at most 0.5 point every 4 weeks
  RATE_START: 0.04,
  AI_UP: 0.005, AI_DOWN: 0.0025, AI_DRIFT: 0.02,   // AI rule per move (test model monthly policy step)
  LOLR_START: 0.20,         // reserve at start: 20% of the banks' metal
  LOLR_CONF: 30,            // lends in a Panic or run (conf < 30)
  LOLR_COVER: 1.2,          // until the reserve is 1.2 x the requirement
  LOLR_REPAY: 0.05, LOLR_REPAY_CONF: 40, // repaid 5% a month once conf > 40
  LIMIT_MIN: 0.75, LIMIT_MAX: 1.75, LIMIT_STEP: 0.03, // capital ratio factor, AI +-0.03 a month
  SHARE_START: 0.30, SHARE_PLAYER: Object.freeze([0.15, 0.80]), SHARE_AI: Object.freeze([0.20, 0.55]),
  SHARE_STEP: 0.01, SHARE_DRIFT: 0.05,
  HOT_GROWTH: 0.10, HOT_UNEMP: 0.06, COLD_UNEMP: 0.08, COLD_CONF: 30,
});

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

// ---------------------------------------------------------------- pure helpers (DONE)

/** stepRate(rate, target) -> next rate: moves at most 0.5 point toward target, clamped 2-10%. DONE. */
export function stepRate(rate, target) {
  const t = clamp(target, CB.RATE_MIN, CB.RATE_MAX);
  return clamp(rate + clamp(t - rate, -CB.RATE_STEP, CB.RATE_STEP), CB.RATE_MIN, CB.RATE_MAX);
}

/**
 * climate({ lendGrowth, unemployment, conf }) -> 'hot' | 'cold' | 'normal'. DONE (money s.10 AI rules).
 * hot: lending growth > 10%/yr and unemployment < 6%; cold: unemployment > 8% or conf < 30.
 * Phase 3 has no unemployment (labour is Phase 4): callers pass null and only conf / growth count; weekly passes the
 * jobless share once world.labour runs (AUDIT-fiscal BUG 7).
 */
export function climate({ lendGrowth, unemployment = null, conf }) {
  const un = unemployment ?? 0.05;
  if (lendGrowth > CB.HOT_GROWTH && un < CB.HOT_UNEMP) return 'hot';
  if (un > CB.COLD_UNEMP || conf < CB.COLD_CONF) return 'cold';
  return 'normal';
}

/** aiRateTarget(rate, base, climate) -> next AI target: hot +0.5 point, cold -0.25, else 2% of the way to base. DONE. */
export function aiRateTarget(rate, base, clim) {
  if (clim === 'hot') return rate + CB.AI_UP;
  if (clim === 'cold') return rate - CB.AI_DOWN;
  return rate + CB.AI_DRIFT * (base - rate);
}

/** stepLimitFactor(f, climate) -> AI factor: hot +0.03, cold -0.03, else back toward 1 by 0.03. DONE. */
export function stepLimitFactor(f, clim) {
  const d = clim === 'hot' ? CB.LIMIT_STEP : clim === 'cold' ? -CB.LIMIT_STEP : clamp(1 - f, -CB.LIMIT_STEP, CB.LIMIT_STEP);
  return clamp(f + d, CB.LIMIT_MIN, CB.LIMIT_MAX);
}

/** stepOwnersShare(s, climate, ai = true) -> hot +1 point to 55%, cold -1 to 20%, else 5% of the way back to 30%. DONE. */
export function stepOwnersShare(s, clim, ai = true) {
  const [lo, hi] = ai ? CB.SHARE_AI : CB.SHARE_PLAYER;
  if (clim === 'hot') return Math.min(CB.SHARE_AI[1], s + CB.SHARE_STEP);
  if (clim === 'cold') return Math.max(CB.SHARE_AI[0], s - CB.SHARE_STEP);
  return clamp(s + CB.SHARE_DRIFT * (CB.SHARE_START - s), lo, hi);
}

/**
 * lolrNeed({ reserves, deposits, reserveRatio, capital }) -> metal value to lend now. DONE (money s.10).
 * Only to a solvent bank (capital > 0): 1.2 x required reserve - reserves, at least 0.
 */
export function lolrNeed({ reserves, deposits, reserveRatio, capital }) {
  if (!(capital > 0) || !reserveRatio) return 0;
  return Math.max(0, CB.LOLR_COVER * reserveRatio * deposits - reserves);
}

/** continentRate(rates) -> mean of the central bank rates in force, or 5% when none. DONE (money s.4). */
export function continentRate(rates) {
  if (!rates.length) return 0.05;
  let t = 0;
  for (const r of rates) t += r;
  return t / rates.length;
}

// ---------------------------------------------------------------- world state and stage functions

/** hasTech(world, tables, n, id) -> nation n knows tech id (nations.tech; false when no techs table). */
export function hasTech(world, tables, n, id) {
  const t = tables.techs?.index?.get(id);
  if (t === undefined || !world.nations.tech) return false;
  return world.nations.tech[n * tables.techs.rows.length + t] === 1;
}

/** isOn(world, n) -> the Central bank law is in force. */
export const isOn = (world, n) => world.nations.banking?.[n] === BANKING.CENTRAL;

/** tools(world, tables, n) -> { rate, lolr, limit, buildingLimit } booleans (law in force and the techs). */
export function tools(world, tables, n) {
  const on = isOn(world, n);
  const lim = on && hasTech(world, tables, n, GATE.LIMITS);
  return { rate: on, lolr: on && hasTech(world, tables, n, GATE.LOLR), limit: lim, buildingLimit: lim };
}

/**
 * Manual-setting bits in central.manual (contract addition, s.6): a player command holds that value, the AI desk
 * leaves it alone. Crisis cards (central.card, contract addition): the card chosen in the current Panic; banks.weekly
 * reads CARD.BAILOUT when it calls fail(); cleared when the Panic ends.
 */
export const MANUAL = Object.freeze({ RATE: 1, LIMIT: 2, SHARE: 4 });
export const CARD = Object.freeze({ NONE: 0, LEND: 1, BAILOUT: 2, FAIL: 3, SUSPEND_GOLD: 4 });
const CARD_IDS = Object.freeze(['none', 'lend', 'bailout', 'fail', 'suspend_gold']);
const RING = 13;            // month-end loan book ring (lending growth over 12 months)

const nid = (ctx, n) => ctx.tables.nations?.rows?.[n]?.id ?? n;
const monthNo = (date) => date.year * 12 + date.month;

/** vaultValue(world, n) -> vault gold + silver valued in n's currency (same formula as banks.reservesValue). */
function vaultValue(world, n) {
  const b = world.banks, par = world.nations.par?.[n] || 1;
  const sp = world.continent?.bullion?.silverPrice ?? 1 / 15.5;
  return ((b.gold?.[n] ?? 0) + (b.silver?.[n] ?? 0) * sp) / par;
}

/** lendGrowth(world, n) -> growth of the home loan book over the last 12 month ends (0 until there is history). */
export function lendGrowth(world, n) {
  const c = world.central;
  if (!c?.loansRing) return 0;
  const head = c.ringHead;                         // slot written at the last month end
  const now = c.loansRing[n * RING + head];
  const then = c.loansRing[n * RING + ((head + 1) % RING)];
  return then > 0 ? now / then - 1 : 0;
}

/** init(world, tables): world.central (contract s.6); LOLR metal taken from the vaults where the law is in force. */
export function init(world, tables) {
  const nN = world.dims.nNations;
  const c = world.central = {
    on: new Uint8Array(nN),
    rate: new Float64Array(nN).fill(CB.RATE_START),
    rateTarget: new Float64Array(nN).fill(CB.RATE_START),
    gold: new Float64Array(nN),
    silver: new Float64Array(nN),
    lent: new Float64Array(nN),
    limitFactor: new Float64Array(nN).fill(1),
    ownersShare: new Float64Array(nN).fill(CB.SHARE_START),
    rateMovedWeek: new Int32Array(nN).fill(-1),
    manual: new Uint8Array(nN),     // MANUAL bits (contract addition)
    card: new Int8Array(nN),        // CARD in the current Panic (contract addition)
    loansRing: new Float64Array(nN * RING), // month-end banks.loans (contract addition: lending growth)
    ringHead: 0,
  };
  const b = world.banks;
  for (let n = 0; n < nN; n++) {
    const loans = b?.loans?.[n] ?? 0;
    for (let k = 0; k < RING; k++) c.loansRing[n * RING + k] = loans;
    if (!isOn(world, n)) continue;
    c.on[n] = 1;
    if (!b) continue;
    // 20% of the vault's metal to the central bank. The banks keep a claim on it (a negative cbDebt, like notes of
    // the central bank in the vault), so the bank-balance identity holds without touching capital.
    const par = world.nations.par?.[n] || 1, sp = world.continent?.bullion?.silverPrice ?? 1 / 15.5;
    const g = CB.LOLR_START * b.gold[n], s = CB.LOLR_START * (b.silver?.[n] ?? 0);
    b.gold[n] -= g; c.gold[n] += g;
    if (s > 0) { b.silver[n] -= s; c.silver[n] += s; }
    b.cbDebt[n] -= (g + s * sp) / par;
  }
  world.continent.rate = continentRate(ratesInForce(world));
}

function ratesInForce(world) {
  const c = world.central, out = [];
  for (let n = 0; n < c.on.length; n++) if (c.on[n]) out.push(c.rate[n]);
  return out;
}

/**
 * lolrMove(ctx, n, value) -> currency value lent (> 0) or repaid (< 0). Metal moves central <-> vault (gold first,
 * then silver at the silver price); cbDebt and central.lent move by the same currency value. Not a bank op (no
 * deposits change): the central bank writes its own fields, vault metal and cbDebt (contract s.3 table).
 */
function lolrMove(ctx, n, value) {
  const { world } = ctx, b = world.banks, c = world.central;
  const par = world.nations.par?.[n] || 1, sp = world.continent?.bullion?.silverPrice ?? 1 / 15.5;
  let want = Math.abs(value) * par;                 // gold value to move
  const from = value > 0 ? c : b, to = value > 0 ? b : c;
  const g = Math.min(want, Math.max(0, from.gold[n]));
  from.gold[n] -= g; to.gold[n] += g; want -= g;
  let sv = 0;
  if (want > 0 && sp > 0 && from.silver) {
    const sq = Math.min(want / sp, Math.max(0, from.silver[n]));
    from.silver[n] -= sq; to.silver[n] += sq; sv = sq * sp;
  }
  const moved = (g + sv) / par;
  const signed = value > 0 ? moved : -moved;
  b.cbDebt[n] += signed;
  c.lent[n] += signed;
  return signed;
}

/** lolrNow(ctx, n) -> lends lolrNeed to a solvent bank of n, capped by the reserve. Reason 'lolr'. */
function lolrNow(ctx, n) {
  const { world, tables } = ctx, b = world.banks, c = world.central;
  const banking = world.nations.banking[n];
  const need = lolrNeed({ reserves: vaultValue(world, n), deposits: b.deposits[n],
    reserveRatio: RATIOS[banking]?.reserve, capital: b.capital[n] });
  if (!(need > 0)) return 0;
  const lent = lolrMove(ctx, n, need);
  if (lent > 0) {
    ctx.reason({ kind: 'central', actor: { type: 'nation', id: nid(ctx, n) }, act: 'lolr', amount: lent,
      because: [{ factor: 'conf', value: b.conf[n] }, { factor: 'lend_growth', value: lendGrowth(world, n) },
        { factor: 'unemployment', value: world.labour ? joblessShare(world, n) : null }, { factor: 'card', value: CARD_IDS[c.card[n]] }] });
  }
  return lent;
}

/**
 * weekly(ctx): stage 6.2. week % 4 === 0: AI and player rate targets -> stepRate (reason 'rate' on change);
 * month end: limitFactor / ownersShare (AI rules; player values held; reasons on change); LOLR: banks of n in
 * Panic or conf < 30 and solvent get lolrNeed (metal central -> vault, cbDebt +=), repaid 5% a month once conf > 40;
 * continent.rate = continentRate(rates in force).
 */
export function weekly(ctx) {
  const { world, tables, date } = ctx, c = world.central, b = world.banks;
  if (!c) return;
  const nN = world.dims.nNations, week = world.week;
  const rateWeek = week % CB.RATE_EVERY === 0;
  for (let n = 0; n < nN; n++) {
    const t = tools(world, tables, n);
    c.on[n] = t.rate ? 1 : 0;
    const conf = b?.conf?.[n] ?? 60;
    const growth = lendGrowth(world, n);
    // AUDIT-fiscal BUG 7 (money s.10): the climate reads the nation's jobless share once P4 labour runs (null before)
    const un = world.labour ? joblessShare(world, n) : null;
    const clim = climate({ lendGrowth: growth, unemployment: un, conf });
    // night 3: reason records carry because as a list of { factor, value } (CONTRACTS); the object form crashed the Gazette
    const because = [{ factor: 'lend_growth', value: growth }, { factor: 'unemployment', value: un }, { factor: 'conf', value: conf }];
    const actor = { type: 'nation', id: nid(ctx, n) };

    // Bank rate: moves at most 0.5 point every 4 weeks toward the player's or the AI desk's target.
    if (t.rate && rateWeek) {
      if (!(c.manual[n] & MANUAL.RATE)) c.rateTarget[n] = clamp(aiRateTarget(c.rate[n], CB.RATE_START, clim), CB.RATE_MIN, CB.RATE_MAX);
      const next = stepRate(c.rate[n], c.rateTarget[n]);
      if (Math.abs(next - c.rate[n]) > 1e-12) {
        c.rate[n] = next; c.rateMovedWeek[n] = week;
        ctx.reason({ kind: 'central', actor, act: 'rate', amount: next, because });
      }
    }

    // Lender of last resort (T-38): in a Panic or run, to solvent banks only.
    if (t.lolr && b) {
      const inTrouble = b.panic[n] === 1 || conf < CB.LOLR_CONF;
      if (inTrouble) lolrNow(ctx, n);
      else if (date.monthEnd && conf > CB.LOLR_REPAY_CONF && c.lent[n] > 0) {
        const due = c.lent[n] < 1e-9 ? c.lent[n] : CB.LOLR_REPAY * c.lent[n];
        const back = -lolrMove(ctx, n, -due);
        if (back > 0) ctx.reason({ kind: 'central', actor, act: 'lolr_repaid', amount: back, because });
      }
    }
    if (b && c.card[n] && b.panic[n] !== 1) c.card[n] = CARD.NONE;   // a card lasts for its Panic

    if (!date.monthEnd) continue;
    // Lending limit and building-loan limit (T-44): AI desk monthly; player values held.
    if (t.limit && !(c.manual[n] & MANUAL.LIMIT)) {
      const f = stepLimitFactor(c.limitFactor[n], clim);
      if (Math.abs(f - c.limitFactor[n]) > 1e-12) {
        c.limitFactor[n] = f;
        ctx.reason({ kind: 'central', actor, act: 'limit', amount: f, because });
      }
    }
    if (t.buildingLimit && !(c.manual[n] & MANUAL.SHARE)) {
      const s = stepOwnersShare(c.ownersShare[n], clim, true);
      // the drift back to 30% is continuous: record only a move of a tenth of a point or more
      if (Math.abs(s - c.ownersShare[n]) > 1e-12) {
        const old = c.ownersShare[n];
        c.ownersShare[n] = s;
        if (Math.abs(s - old) >= 0.001) ctx.reason({ kind: 'central', actor, act: 'owners_share', amount: s, because });
      }
    }
  }
  if (date.monthEnd && b) {                       // month-end loan book ring (after this month's growth was read)
    c.ringHead = (c.ringHead + 1) % RING;
    for (let n = 0; n < nN; n++) c.loansRing[n * RING + c.ringHead] = b.loans[n];
  }
  world.continent.rate = continentRate(ratesInForce(world));
}

/** capitalRatio(world, tables, n) -> banks.RATIOS[banking].capital x limitFactor (with T-44), else the law's ratio. */
export function capitalRatio(world, tables, n) {
  const base = RATIOS[world.nations.banking?.[n] ?? BANKING.CHARTERED]?.capital ?? null;
  if (base === null) return null;                 // No banking: no lending
  return world.central && tools(world, tables, n).limit ? base * world.central.limitFactor[n] : base;
}

/** ownersShare(world, tables, n) -> the owners' share of new projects: building-loan limit with T-44, else the law's. */
export function ownersShare(world, tables, n) {
  const law = world.nations.banking?.[n] ?? BANKING.CHARTERED;
  if (world.central && tools(world, tables, n).buildingLimit) return world.central.ownersShare[n];
  return OWNERS_SHARE[law];
}

// ---------------------------------------------------------------- commands

function reject(ctx, cmd, code) { ctx.alert({ kind: 'command-rejected', command: cmd.kind, code }); }
function cmdNation(ctx, cmd) {
  const n = ctx.tables.nations.index.get(cmd.nation);
  if (n === undefined) { reject(ctx, cmd, 'unknown_nation'); return -1; }
  if (!ctx.world.central) { reject(ctx, cmd, 'no_finance'); return -1; }
  return n;
}
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : NaN);

/**
 * COMMANDS: player / AI orders (contract s.9; stage 0, never move money themselves).
 * setBankRate { rate } (rate tool), setLendingLimit { factor } (T-44), setOwnersShare { share } (T-44, 15-80%),
 * crisisCard { card: 'lend' | 'bailout' | 'fail' | 'suspend_gold' } (in a Panic; availability per money s.10),
 * setForeignLimit { share }, capitalControls { on }.
 * A setting command holds the value (central.manual); { auto: true } hands it back to the AI desk.
 */
export const COMMANDS = Object.freeze({
  setBankRate(ctx, cmd) {
    const n = cmdNation(ctx, cmd); if (n < 0) return;
    const c = ctx.world.central;
    if (!tools(ctx.world, ctx.tables, n).rate) return reject(ctx, cmd, 'no_central_bank');
    if (cmd.args?.auto) { c.manual[n] &= ~MANUAL.RATE; return; }
    const r = num(cmd.args?.rate);
    if (!(r >= CB.RATE_MIN && r <= CB.RATE_MAX)) return reject(ctx, cmd, 'bad_rate');
    c.rateTarget[n] = r; c.manual[n] |= MANUAL.RATE;   // the rate itself still moves 0.5 point per 4 weeks
  },
  setLendingLimit(ctx, cmd) {
    const n = cmdNation(ctx, cmd); if (n < 0) return;
    const c = ctx.world.central;
    if (!tools(ctx.world, ctx.tables, n).limit) return reject(ctx, cmd, 'no_tool');
    if (cmd.args?.auto) { c.manual[n] &= ~MANUAL.LIMIT; return; }
    const f = num(cmd.args?.factor);
    if (!(f >= CB.LIMIT_MIN && f <= CB.LIMIT_MAX)) return reject(ctx, cmd, 'bad_factor');
    c.limitFactor[n] = f; c.manual[n] |= MANUAL.LIMIT;
  },
  setOwnersShare(ctx, cmd) {
    const n = cmdNation(ctx, cmd); if (n < 0) return;
    const c = ctx.world.central;
    if (!tools(ctx.world, ctx.tables, n).buildingLimit) return reject(ctx, cmd, 'no_tool');
    if (cmd.args?.auto) { c.manual[n] &= ~MANUAL.SHARE; return; }
    const s = num(cmd.args?.share);
    if (!(s >= CB.SHARE_PLAYER[0] && s <= CB.SHARE_PLAYER[1])) return reject(ctx, cmd, 'bad_share');
    c.ownersShare[n] = s; c.manual[n] |= MANUAL.SHARE;
  },
  crisisCard(ctx, cmd) {
    const n = cmdNation(ctx, cmd); if (n < 0) return;
    const { world, tables } = ctx;
    const card = CARD_IDS.indexOf(cmd.args?.card);
    if (card <= 0) return reject(ctx, cmd, 'bad_card');
    if (world.banks?.panic?.[n] !== 1) return reject(ctx, cmd, 'not_in_panic');
    if (card === CARD.LEND && !tools(world, tables, n).lolr) return reject(ctx, cmd, 'card_unavailable');
    if (card === CARD.BAILOUT && world.nations.banking[n] < BANKING.CHARTERED) return reject(ctx, cmd, 'card_unavailable');
    if (card === CARD.SUSPEND_GOLD && world.nations.standard?.[n] === 3) return reject(ctx, cmd, 'card_unavailable');
    if (world.central.card[n]) return reject(ctx, cmd, 'card_played');      // one card per Panic
    world.central.card[n] = card;
    // LEND: stage 6.2 lends the full need this week (the LOLR already lends every Panic week); commands move nothing.
    if (card === CARD.SUSPEND_GOLD) currency.COMMANDS.suspendGold(ctx, cmd);
  },
  setForeignLimit(ctx, cmd) {
    const n = cmdNation(ctx, cmd); if (n < 0) return;
    const s = num(cmd.args?.share);
    if (!(s >= 0 && s <= 0.4)) return reject(ctx, cmd, 'bad_share');      // money s.11: 0-40%
    ctx.world.credit.foreignLimit[n] = s;
  },
  capitalControls(ctx, cmd) {
    const n = cmdNation(ctx, cmd); if (n < 0) return;
    ctx.world.credit.controls[n] = cmd.args?.on === false ? 0 : 1;
  },
});
