// Trade desk (specs/P7-ai.md s.7, P7a part). Weekly watch: food export bans and supply guarantees (P2 `override`);
// 13-week review: per-good import / export levels (`setTariffLevel`: protect = import level up, subsidise = export subvention;
// design/markets-trade.md "Tariffs and subventions per good"), K best goods scored (difficulty K).
// Counters ai.tw.* (nation x good, Int16) and ai.gw.* (per state) are updated by the watch every week.
// P7b (wave 2): embargo (relations), truce, protection aimed at a hegemon or at the player's leading exports.

import { OVERRIDE, defaultLevel, levelAt, levelLock, lawCap, tariffPart, subventionPart } from '../trade/tariffs.js';
import { buildWeight } from './personality.js';
import { reviewScore, protectGainCost, subsidyGainCost, warCost } from './score.js';
import * as people from '../people.js';
import { DIPLO } from '../politics/consts.js';
import { decentralized } from '../politics/diplomacy.js';
import { embargoBarred } from '../politics/principles.js';
import { aiReason } from './reasons.js';
import { issue, nid, foodGoods, stapleGood, serviceGoods, mainGood, capitalState } from './util.js';

export const BAN_MIN = 4;             // weeks at the ceiling before a ban: max(4, lag)
export const BAN_WEEKS = 26;          // ban length asked (P2 expiry is 26 too)
export const LIFT_BELOW = 8;          // weeks with every own state under 1.3 x base before the ban is lifted
export const LIFT_MULT = 1.3;
export const BAN_COOL = 13;           // no new ban for 13 weeks after one ends
export const FILL_LOW = 0.9;          // guarantee when food fill < 0.9 for `lag` weeks
export const FILL_OK_WEEKS = 8;       // cancel when fill >= 1 for 8 weeks
export const GUARANTEES_MAX = 2;
export const LOSS_WEEKS = 13;         // protect: a chain building type losing money 13+ weeks
export const FLOOR_WEEKS = 8;         // subsidise: home price at the floor 8+ weeks
export const SUBSIDY_CAP = 0.05;      // export subsidies <= 5% of S
export const BAR_ADD = 1.2, BAR_KEEP = 1.0;
const CAP16 = 32000;
const inc = (a, i, on) => { a[i] = on ? Math.min(CAP16, a[i] + 1) : 0; };

/**
 * cancelIndex(ctx, i) -> the index to send in override { cancel } so it still names the same record when the commands
 * run at stage 0 next week, after the cancels other nations (or this one) issued earlier this week.
 */
function cancelIndex(ctx, i) {
  const done = (ctx.scratch.aiCancels ??= []);
  let shift = 0;
  for (const j of done) if (j < i) shift++;
  done.push(i);
  return i - shift;
}
const cancelQueued = (ctx, i) => (ctx.scratch.aiCancels ?? []).includes(i);

/** watch(ctx, n, dials) -> work units (1). Counters for every good; bans for food goods; guarantees for the staple. */
export function watch(ctx, n, d) {
  const { world, tables } = ctx, ai = world.ai, tw = ai.tw;
  const nG = world.dims.nGoods, nS = world.dims.nStates, id = nid(tables, n);
  const M = world.markets, rows = tables.goods.rows, nation = world.states.nation;
  const food = foodGoods(tables, world), svc = serviceGoods(tables);
  // losing chain buildings this week, by main good
  const losing = new Uint8Array(nG);
  for (const b of world.buildings) {
    if (nation[b.state] !== n || !(b.acct?.profit < 0)) continue;
    if (buildWeight(d.arch, b.type) <= 1) continue;
    const g = mainGood(tables, b);
    if (g >= 0) losing[g] = 1;
  }
  const ov = world.trade?.overrides ?? [];
  for (let g = 0; g < nG; g++) {
    if (svc[g]) continue;
    const base = rows[g].basePrice ?? 1;
    let ceil = false, below = true, floor = false;
    for (let s = 0; s < nS; s++) {
      if (nation[s] !== n) continue;
      const i = s * nG + g;
      if (M.band[i] === 1) ceil = true;
      if (M.band[i] === -1) floor = true;
      if (M.price[i] >= LIFT_MULT * base) below = false;
    }
    const k = n * nG + g;
    inc(tw.ceil, k, ceil); inc(tw.below, k, below); inc(tw.floor, k, floor); inc(tw.loss, k, losing[g] === 1);
    if (!food[g]) continue;

    const gid = rows[g].id;
    const bi = ov.findIndex((o) => o.kind === OVERRIDE.EXPORT_BAN && o.nation === id && o.good === gid && (o.state ?? null) === null);
    if (bi >= 0) {
      tw.banWeeks[k] = Math.min(CAP16, tw.banWeeks[k] + 1);
      if ((tw.below[k] >= LIFT_BELOW || tw.banWeeks[k] >= BAN_WEEKS) && !cancelQueued(ctx, bi)
        && issue(ctx, n, 'override', { cancel: cancelIndex(ctx, bi) })) {
        aiReason(ctx, n, 'trade', 'lift_ban', { target: { type: 'good', id: gid }, because: [{ factor: 'weeks_below', value: tw.below[k] },
          { factor: 'ban_weeks', value: tw.banWeeks[k] }] });
        tw.banWeeks[k] = 0; tw.banCool[k] = BAN_COOL;
      }
      continue;
    }
    if (tw.banWeeks[k] > 0) { tw.banWeeks[k] = 0; tw.banCool[k] = BAN_COOL; }    // expired (P2, 26 weeks)
    else if (tw.banCool[k] > 0) tw.banCool[k] -= 1;
    if (tw.banCool[k] === 0 && tw.ceil[k] >= Math.max(BAN_MIN, d.lag)
      && issue(ctx, n, 'override', { kind: OVERRIDE.EXPORT_BAN, good: gid, weeks: BAN_WEEKS })) {
      aiReason(ctx, n, 'trade', 'export_ban', { target: { type: 'good', id: gid }, because: [{ factor: 'weeks_at_ceiling', value: tw.ceil[k] },
        { factor: 'lag', value: d.lag }] });
    }
  }

  // Guarantee supply of the staple: capital state, then the state with most unrest (P5), fill < 0.9 for lag weeks.
  const g0 = stapleGood(tables, world);
  if (g0 < 0) return 1;
  const gid0 = rows[g0].id;
  for (let s = 0; s < nS; s++) {
    if (nation[s] !== n) continue;
    const f = M.hhFill[s * nG + g0];
    inc(ai.gw.low, s, f < FILL_LOW); inc(ai.gw.ok, s, f >= 1 - 1e-9);
  }
  const cand = [capitalState(world, tables, n)];
  const unrest = world.politics?.unrest;
  if (unrest) {
    let best = -1, u = -Infinity;
    for (let s = 0; s < nS; s++) if (nation[s] === n && unrest[s] > u) { u = unrest[s]; best = s; }
    if (best >= 0 && best !== cand[0]) cand.push(best);
  }
  let count = ov.reduce((c, o) => c + (o.kind === OVERRIDE.GUARANTEE && o.nation === id ? 1 : 0), 0);
  for (const s of cand) {
    if (s < 0) continue;
    const sid = tables.states.rows[s].id;
    const gi = ov.findIndex((o) => o.kind === OVERRIDE.GUARANTEE && o.nation === id && o.state === sid && o.good === gid0);
    if (gi >= 0) {
      if (ai.gw.ok[s] >= FILL_OK_WEEKS && !cancelQueued(ctx, gi) && issue(ctx, n, 'override', { cancel: cancelIndex(ctx, gi) })) {
        aiReason(ctx, n, 'trade', 'guarantee', { target: { type: 'state', id: sid }, amount: 0, because: [{ factor: 'weeks_fed', value: ai.gw.ok[s] }] });
      }
    } else if (count < GUARANTEES_MAX && ai.gw.low[s] >= d.lag
      && issue(ctx, n, 'override', { kind: OVERRIDE.GUARANTEE, state: sid, good: gid0, weeks: BAN_WEEKS })) {
      count++;
      aiReason(ctx, n, 'trade', 'guarantee', { target: { type: 'state', id: sid }, amount: 1, because: [{ factor: 'food_fill', value: M.hhFill[s * nG + g0] },
        { factor: 'weeks_low', value: ai.gw.low[s] }] });
    }
  }
  return 1;
}

/** reviewList(ctx, n, d) -> goods to review: own levels and embargoes first, then candidates by weeks held (desc), at most K. */
function reviewList(ctx, n, d) {
  const { world, tables } = ctx, tw = world.ai.tw, nG = world.dims.nGoods, id = nid(tables, n);
  const own = [];
  for (let g = 0; g < nG; g++) {
    const imp = levelAt(world, 'import', n, g), exp = levelAt(world, 'export', n, g);
    if (imp > 1 || imp < 0 || exp > 1 || exp < 0) own.push(g);
  }
  for (const e of world.trade?.exceptions ?? []) {
    const g = e.nation === id ? tables.goods.index.get(e.good) : undefined;
    if (g !== undefined && !own.includes(g)) own.push(g);
  }
  const cand = [];
  for (let g = 0; g < nG; g++) {
    if (own.includes(g)) continue;
    const k = n * nG + g;
    const w = Math.max(tw.loss[k] >= LOSS_WEEKS ? tw.loss[k] : 0, tw.floor[k] >= FLOOR_WEEKS ? tw.floor[k] : 0);
    if (w > 0) cand.push([g, w]);
  }
  cand.sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  return [...own, ...cand.map((c) => c[0])].slice(0, d.K);
}

/** reviewCost(ctx, n, dials) -> 1 per good reviewed (at least 1). */
export const reviewCost = (ctx, n, d) => Math.max(1, reviewList(ctx, n, d).length) + (ctx.world.diplo ? ctx.world.dims.nNations : 0) + 1 + 2 * PLAYER_TOP;

/** yearly own-currency value of good g bought from (dir 'in') or sold to (dir 'out') other nations (trade book). */
export function tradeYear(world, n, g, dir) {
  const b = world.trade?.book;
  if (!b) return 0;
  const nN = world.dims.nNations, nG = world.dims.nGoods, par = world.nations.par?.[n] || 1;
  let t = 0;
  for (let m = 0; m < nN; m++) {
    if (m === n) continue;
    t += dir === 'in' ? b.year[(n * nN + m) * nG + g] : b.year[(m * nN + n) * nG + g];
  }
  return t / par;
}

/** scores(ctx, n, g, d) -> { protect, protect3, subsidise, subsidise2 } review scores (s.7; null when the rule's condition fails).
 *  protect / protect3: raising the import level to High / Maximum Tariffs (the rate added over Low, under the law's cap);
 *  subsidise / subsidise2: export level to Low / High Subventions. A cap of 0 (Free Trade) gives null for tariffs. */
export function scores(ctx, n, g, d) {
  const { world, tables } = ctx, tw = world.ai.tw, nG = world.dims.nGoods, k = n * nG + g;
  const rev = world.nations.revenueYear?.[n] ?? 0;
  let protect = null, protect3 = null, subsidise = null, subsidise2 = null;
  const law = world.nations.tariffLevel?.[n] ?? 0, impT = lawCap(law, 'impT'), expS = lawCap(law, 'expS');
  if (tw.loss[k] >= LOSS_WEEKS && impT > 0) {
    let losses = 0;
    for (const b of world.buildings) {
      if (world.states.nation[b.state] !== n || !(b.acct?.profit < 0) || buildWeight(d.arch, b.type) <= 1) continue;
      if (mainGood(tables, b) === g) losses += -b.acct.profit * 52;
    }
    const imports = tradeYear(world, n, g, 'in'), low = tariffPart(Math.min(1, levelAt(world, 'import', n, g)), impT);
    protect = reviewScore({ ...protectGainCost({ t: tariffPart(2, impT) - low, imports, losses }), revenueYear: rev });
    protect3 = reviewScore({ ...protectGainCost({ t: tariffPart(3, impT) - low, imports, losses }), revenueYear: rev });
  }
  const S = world.ai.bandS[n];
  if (tw.floor[k] >= FLOOR_WEEKS && (world.nations.subsidyWeek?.[n] ?? 0) <= SUBSIDY_CAP * S && expS > 0) {
    const exports = tradeYear(world, n, g, 'out');
    subsidise = reviewScore({ ...subsidyGainCost({ rate: subventionPart(-1, expS), exports }), revenueYear: rev });
    subsidise2 = reviewScore({ ...subsidyGainCost({ rate: subventionPart(-2, expS), exports }), revenueYear: rev });
  }
  return { protect, protect3, subsidise, subsidise2 };
}

/** A raise to Maximum Tariffs / High Subventions needs the score to clear the add bar by this factor (no churn between steps). */
export const BAR_STEP = 2;

/** setTo(ctx, n, gid, dir, level, act, v, extra) -> true when the order was queued. Skipped while the level is locked. */
function setTo(ctx, n, g, dir, level, act, v, run) {
  const { world, tables } = ctx, gid = tables.goods.rows[g].id;
  if (levelAt(world, dir, n, g) === level || levelLock(world, dir, n, g).locked) return false;
  if (!issue(ctx, n, 'setTariffLevel', { good: gid, dir, level })) return false;
  run.added.add(gid);
  aiReason(ctx, n, 'trade', act, { target: { type: 'good', id: gid }, amount: v, because: [{ factor: 'score', value: v }, { factor: 'level', value: level }] });
  return true;
}

/** review(ctx, n, dials) -> work units (goods reviewed). Per good: the import level (Low -> High -> Maximum Tariffs) and the
 *  export level (Low -> High Subventions). A step up needs a score >= 1.2 (x2 for the second step), a level stays while it
 *  scores >= 1.0 and otherwise returns to the legal default. A locked level (cooldown) is left alone. */
export function review(ctx, n, d) {
  const { world, tables } = ctx;
  const list = reviewList(ctx, n, d);
  const impDefault = defaultLevel(world, n, 'import'), expDefault = defaultLevel(world, n, 'export');
  // Commands are queued, not applied, so the desk keeps the goods it queued this week; aims() must not queue the same one.
  const run = { added: new Set() };
  for (const g of list) {
    const gid = tables.goods.rows[g].id;
    if (world.ai.aimed.some((a) => a.n === n && a.good === gid)) continue;   // aimed (P7b aims): kept while its reason holds
    const sc = scores(ctx, n, g, d);
    const imp = levelAt(world, 'import', n, g), exp = levelAt(world, 'export', n, g);
    // import side: Low (default) <-> High <-> Maximum
    if (imp >= 2) {
      const keep3 = imp === 3 && (sc.protect3 ?? -Infinity) >= BAR_KEEP, keep2 = (sc.protect ?? -Infinity) >= BAR_KEEP;
      if (imp === 3 && !keep3) setTo(ctx, n, g, 'import', keep2 ? 2 : impDefault, 'drop', sc.protect3 ?? 0, run);
      else if (imp === 2 && !keep2) setTo(ctx, n, g, 'import', impDefault, 'drop', sc.protect ?? 0, run);
      else if (imp === 2 && (sc.protect3 ?? -Infinity) >= BAR_STEP * BAR_ADD) setTo(ctx, n, g, 'import', 3, 'protect', sc.protect3, run);
    } else if ((imp === 0 || imp === impDefault) && (sc.protect ?? -Infinity) >= BAR_ADD) {
      setTo(ctx, n, g, 'import', 2, 'protect', sc.protect, run);
    }
    // export side: Low Tariffs (default) <-> Low Subventions <-> High Subventions
    if (exp <= -1) {
      const keep2 = exp === -2 && (sc.subsidise2 ?? -Infinity) >= BAR_KEEP, keep1 = (sc.subsidise ?? -Infinity) >= BAR_KEEP;
      if (exp === -2 && !keep2) setTo(ctx, n, g, 'export', keep1 ? -1 : expDefault, 'drop', sc.subsidise2 ?? 0, run);
      else if (exp === -1 && !keep1) setTo(ctx, n, g, 'export', expDefault, 'drop', sc.subsidise ?? 0, run);
      else if (exp === -1 && (sc.subsidise2 ?? -Infinity) >= BAR_STEP * BAR_ADD) setTo(ctx, n, g, 'export', -2, 'subsidise', sc.subsidise2, run);
    } else if ((exp === 0 || exp === expDefault) && (sc.subsidise ?? -Infinity) >= BAR_ADD) {
      setTo(ctx, n, g, 'export', -1, 'subsidise', sc.subsidise, run);
    }
  }
  return Math.max(1, list.length) + diplo(ctx, n, d) + aims(ctx, n, d, run);
}

// ---------------------------------------------------------------- P7b: embargo, truce, hegemon, the player (s.7, tbl-ai 3.3 / 3.6)

export const EMBARGO_REL = -40, EMBARGO_LIFT = -30, EMBARGO_WEEKS = 26, EMBARGO_RENEW = 13;
export const TRUCE_ROUNDS = 2, TRUCE_COST = 0.005, AIMED_MAX = 2, PLAYER_SHARE = 0.40, PLAYER_TOP = 3, REACTORS = 3;

const bookYear = (world, imp, exp, g) => world.trade?.book?.year?.[(imp * world.dims.nNations + exp) * world.dims.nGoods + g] ?? 0;
const famineIn = (world, n) => {
  for (let s = 0; s < world.dims.nStates; s++) if (world.states.nation[s] === n && people.famine(world, s)) return true;
  return false;
};

/**
 * diplo(ctx, n, d) -> units (review, P7b). Embargo: relations < -40 and no famine in either nation (an embargo would
 * stop food into it) -> override embargo { target, 26 weeks }, renewed while it holds; cancelled when relations > -30
 * or a famine starts; only embargoes the AI placed itself (ai.embargoes) are renewed or lifted. Truce: a tariff war with n of 2+ rounds whose yearly cost (war points on n's exports to and
 * imports from the other side) passes 0.5% of n's yearly output -> truce { with }, when the other side would accept
 * (a human, or relations >= -40). Retaliation itself stays P5-politics' monthly rule for AI nations (aiWarMoves:
 * relations < 0, one good a round, every 13 weeks), so this desk issues no retaliate command (no double rounds).
 */
export function diplo(ctx, n, d) {
  const { world, tables } = ctx, D = world.diplo;
  if (!D) return 0;
  const nN = world.dims.nNations, id = nid(tables, n), w = world.week;
  const par = world.nations.par?.[n] || 1;
  const ov = world.trade?.overrides ?? [];
  let units = 0;
  const famN = famineIn(world, n);
  for (let m = 0; m < nN; m++) {
    if (m === n || decentralized(tables, m)) continue;           // V3 13_embargo: never against unorganised territory
    if (embargoBarred(world, n, m)) continue;                    // Market unification: never against a member of the same Power Bloc
    units++;
    const mid = nid(tables, m), rel = D.rel[n * nN + m];
    const ei = ov.findIndex((o) => o.kind === OVERRIDE.EMBARGO && o.nation === id && o.target === mid && (o.good ?? null) === null);
    const famine = famN || famineIn(world, m);
    const mine = world.ai.embargoes.findIndex((x) => x.n === n && x.target === m);
    if (mine >= 0 && ei < 0) world.ai.embargoes.splice(mine, 1);                   // expired or lifted by someone else
    if (ei >= 0) {
      if (mine < 0) continue;                                                       // not the AI's (scenario / earlier player): left alone
      if ((rel > EMBARGO_LIFT || famine) && !cancelQueued(ctx, ei) && issue(ctx, n, 'override', { cancel: cancelIndex(ctx, ei) })) {
        world.ai.embargoes.splice(mine, 1);
        aiReason(ctx, n, 'trade', 'drop', { target: { type: 'nation', id: mid }, amount: rel,
          because: [{ factor: 'relations', value: rel }, { factor: 'famine', value: famine ? 1 : 0 }] });
      } else if (rel <= EMBARGO_LIFT && !famine && ov[ei].until - w <= EMBARGO_RENEW) {
        issue(ctx, n, 'override', { kind: OVERRIDE.EMBARGO, target: mid, weeks: EMBARGO_WEEKS });   // re-issuing renews it
      }
    } else if (rel < EMBARGO_REL && !famine && issue(ctx, n, 'override', { kind: OVERRIDE.EMBARGO, target: mid, weeks: EMBARGO_WEEKS })) {
      world.ai.embargoes.push({ n, target: m });
      aiReason(ctx, n, 'trade', 'embargo', { target: { type: 'nation', id: mid }, amount: rel,
        because: [{ factor: 'relations', value: rel }, { factor: 'bar', value: EMBARGO_REL }] });
    }
  }
  for (const war of D.wars) {
    if (war.a !== n && war.b !== n) continue;
    const m = war.a === n ? war.b : war.a;
    if (war.rounds < TRUCE_ROUNDS) continue;
    let hitExports = 0, hitImports = 0;
    for (const x of D.warPts) {
      if (x.importer === m && x.exporter === n) hitExports += bookYear(world, m, n, x.good);
      if (x.importer === n && x.exporter === m) hitImports += bookYear(world, n, m, x.good);
    }
    const cost = warCost({ hitExports: hitExports / par, hitImports: hitImports / par });
    const out = world.nations.outputYear?.[n] ?? 0;
    const accepts = people.isHuman(world, m) || D.rel[n * nN + m] >= DIPLO.TRUCE_REL;
    if (!(out > 0) || !(cost > TRUCE_COST * out) || !accepts) continue;
    if (issue(ctx, n, 'truce', { with: nid(tables, m) })) {
      aiReason(ctx, n, 'trade', 'truce', { target: { type: 'nation', id: nid(tables, m) }, amount: cost,
        because: [{ factor: 'war_cost', value: cost }, { factor: 'bar', value: TRUCE_COST * out }, { factor: 'rounds', value: war.rounds }] });
    }
  }
  return units;
}

/** topExports(world, from, to, k) -> goods of from's k largest yearly exports (to: a buyer, or -1 for all buyers). */
function topExports(world, from, to, k) {
  const nN = world.dims.nNations, nG = world.dims.nGoods, v = [];
  for (let g = 0; g < nG; g++) {
    let t = 0;
    for (let m = 0; m < nN; m++) if (m !== from && (to < 0 || m === to)) t += bookYear(world, m, from, g);
    if (t > 0) v.push([g, t]);
  }
  v.sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  return v.slice(0, k).map((x) => x[0]);
}

/** exportShare(world, p, g) -> p's share of all nation-to-nation exports of g (trade book, 12 months). */
export function exportShare(world, p, g) {
  const nN = world.dims.nNations;
  let mine = 0, all = 0;
  for (let i = 0; i < nN; i++) for (let e = 0; e < nN; e++) {
    if (i === e) continue;
    const v = bookYear(world, i, e, g);
    all += v;
    if (e === p) mine += v;
  }
  return all > 0 ? mine / all : 0;
}

/** reactors(world) -> the 3 largest AI economies (yearly output; ties lower index). */
function reactors(world) {
  const nN = world.dims.nNations, v = [];
  for (let m = 0; m < nN; m++) if (world.ai.isAI[m]) v.push([m, world.nations.outputYear?.[m] ?? 0]);
  v.sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  return v.slice(0, REACTORS).map((x) => x[0]);
}

/** aimTargets(ctx, n, d) -> [{ at, why, goods }]: the hegemon's top exports to n; the player's leading exports (s.8). */
function aimTargets(ctx, n, d) {
  const { world } = ctx, D = world.diplo, out = [];
  if (D && D.hegemon >= 0 && D.hegemon !== n) out.push({ at: D.hegemon, why: 'hegemon', goods: topExports(world, D.hegemon, n, PLAYER_TOP) });
  const p = world.setup?.player ?? -1;
  if (d.reacts && p >= 0 && p !== n && reactors(world).includes(n)) {
    const goods = topExports(world, p, -1, PLAYER_TOP).filter((g) => exportShare(world, p, g) > PLAYER_SHARE && bookYear(world, n, p, g) > 0);
    out.push({ at: p, why: 'player', goods });
  }
  return out;
}

const homeMakes = (ctx, n, g) => ctx.world.buildings.some((b) => !b.closed && ctx.world.states.nation[b.state] === n && mainGood(ctx.tables, b) === g);

/**
 * aims(ctx, n, d) -> units (review, P7b; tbl-ai 3.6). Against a hegemon (P5 diplo.hegemon: 1.5x the next or 20% of
 * continent output): protect its top exports to n; reacting to the player (Standard / Hard; n among the 3 largest AI
 * economies): protect the player's top-3 exports whose share of continent exports passes 40% and that n buys from it.
 * Only goods n makes at home; at most 2 goods aimed at one nation; import level High Tariffs (+2). Kept while the
 * reason holds (the review's score rule does not drop them), dropped when it ends.
 */
export function aims(ctx, n, d, run = null) {
  const { world, tables } = ctx, ai = world.ai, id = nid(tables, n);
  const targets = aimTargets(ctx, n, d);
  let units = 1;
  // drop aimed exceptions whose reason ended
  for (const a of ai.aimed.filter((x) => x.n === n)) {
    const t = targets.find((x) => x.at === a.at && x.why === a.why);
    const g = tables.goods.index.get(a.good);
    if (t && t.goods.includes(g)) continue;
    ai.aimed = ai.aimed.filter((x) => x !== a);
    const ga = tables.goods.index.get(a.good);
    if (ga !== undefined && levelAt(world, 'import', n, ga) === 2 && !levelLock(world, 'import', n, ga).locked
      && issue(ctx, n, 'setTariffLevel', { good: a.good, dir: 'import', level: defaultLevel(world, n, 'import') })) {
      aiReason(ctx, n, 'trade', 'drop', { target: { type: 'good', id: a.good }, because: [{ factor: a.why, value: 0 }] });
    }
  }
  // run: the goods the review queued this week; without it, an empty set.
  const added = run ? run.added : new Set();
  for (const t of targets) {
    let count = ai.aimed.filter((x) => x.n === n && x.at === t.at).length;
    for (const g of t.goods) {
      units++;
      if (count >= AIMED_MAX) break;
      const gid = tables.goods.rows[g].id;
      if (added.has(gid) || ![0, 1].includes(levelAt(world, 'import', n, g)) || lawCap(world.nations.tariffLevel?.[n] ?? 0, 'impT') <= 0
        || levelLock(world, 'import', n, g).locked || !homeMakes(ctx, n, g)) continue;
      if (issue(ctx, n, 'setTariffLevel', { good: gid, dir: 'import', level: 2 })) {
        count++; added.add(gid);
        ai.aimed.push({ n, good: gid, at: t.at, why: t.why });
        aiReason(ctx, n, 'trade', 'protect', { target: { type: 'good', id: gid },
          because: [{ factor: t.why, value: 1 }, { factor: 'imports_from', value: bookYear(world, n, t.at, g) },
            { factor: 'export_share', value: exportShare(world, t.at, g) }] });
      }
    }
  }
  return units;
}
