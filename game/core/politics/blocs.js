// Power Blocs = Victoria 3's Trade League (design/unrest-diplomacy.md "Power Blocs are V3's Trade League"). V3 files: common/defines
// NPowerBlocs, script_values/01_power_bloc_values.txt (power_bloc_leverage_gain, power_bloc_mandate_progress_by_rank),
// power_bloc_identities/00_power_bloc_identities.txt (identity_trade_league: can_leave, cohesion), cohesion_levels,
// diplomatic_actions/26_join_power_bloc.txt and 28_invite_to_power_bloc.txt, scripted_triggers country_can_form_power_bloc.
//
// State (world.diplo): blocs [{ leader, members (leader included), cohesion, mandateProgress, mandates, formed, joined: { nation: week } }],
// leverage Float64Array(nN x nN) (leverage[leader x nN + target], 0-1,000), blocCooldown (week of a nation's last formation), declined
// [{ leader, target, week }], and union Int8Array: each nation's ACTIVE (2+ members) bloc leader or -1, which the tariff hook
// (diplomacy.agreementFactor / unionLevel) reads: members trade tariff-free, outsiders face the leader's tariff.
// Decentralized nations (unorganised territory) never form, join, are invited or hold leverage. Runs at the month end (monthEnd(ctx, w)):
// V3's weekly leverage and cohesion drift and mandate progress are applied w weeks at a time.

import { BLOC, PRINCIPLES, NLG, L as LAW, LEVERAGE_LAW, clamp } from './consts.js';
import { decentralized, borders, bookYear, mutualTrade, gdpGold } from './diplomacy.js';
import { blocFx, levelOf, totalLevels, heldGroups, GROUP_IDS } from './principles.js';
import { registerEvent, openCard } from '../events/cards.js';
import * as people from '../people.js';
import { capitalState } from './campaigns.js';
import { goodShortage } from '../market/shortage.js';
import { sharesView } from '../finance/shares.js';
import { rankOf, GREAT, MAJOR, MINOR } from './rank.js';

const nid = (tables, n) => tables.nations.rows[n]?.id ?? n;

// ---------------------------------------------------------------- lookups

/** blocOf(D, n) -> the bloc n belongs to (leader or member), or null. */
export const blocOf = (D, n) => D.blocs.find((b) => b.members.includes(n)) ?? null;
/** blocLed(D, n) -> the bloc n leads, or null. */
export const blocLed = (D, n) => D.blocs.find((b) => b.leader === n) ?? null;
/** isActive(bloc) -> 2+ members: a customs union with a leader bonus and mandate progress. */
export const isActive = (bloc) => !!bloc && bloc.members.length >= BLOC.MIN_MEMBERS;

/** syncUnion(D): D.union = each member's active bloc leader, else -1. */
export function syncUnion(D) {
  D.union.fill(-1);
  for (const b of D.blocs) if (isActive(b)) for (const m of b.members) D.union[m] = b.leader;
}

export const gdpOf = (world, n) => gdpGold(world, n);   // in gold, as the trade book

/** realNations(world, tables) -> the non-decentralized nations. */
export function realNations(world, tables) {
  const out = [];
  for (let n = 0; n < world.dims.nNations; n++) if (!decentralized(tables, n)) out.push(n);
  return out;
}

/** avgGdp(world, tables) -> the mean GDP of the non-decentralized nations. */
export function avgGdp(world, tables) {
  const r = realNations(world, tables);
  return r.length ? r.reduce((t, n) => t + gdpOf(world, n), 0) / r.length : 0;
}

/** isMajor(world, tables, n) -> a Great or Major Power (politics/rank.js): V3 country_can_form_power_bloc lets only these lead a bloc. */
export const isMajor = (world, tables, n) => !decentralized(tables, n) && rankOf(world, tables, n) >= MAJOR;

/** blocGdp(world, bloc) -> the members' total GDP. */
export const blocGdp = (world, bloc) => bloc.members.reduce((t, m) => t + gdpOf(world, m), 0);

/** blocRank(world, bloc) -> 1 + the active blocs with a larger total member GDP. */
export function blocRank(world, bloc) {
  const g = blocGdp(world, bloc);
  return 1 + world.diplo.blocs.filter((b) => b !== bloc && isActive(b) && blocGdp(world, b) > g).length;
}

/** cohesionLevel(c) -> [threshold, leverage generation mult, mandate progress mult] of V3's cohesion level. */
export function cohesionLevel(c) {
  let r = BLOC.COHESION_LEVELS[0];
  for (const l of BLOC.COHESION_LEVELS) if (c >= l[0]) r = l;
  return r;
}

/** population(world, n) -> people living in n's states. */
export function population(world, n) {
  let p = 0;
  for (let s = 0; s < world.dims.nStates; s++) if (world.states.nation[s] === n) p += world.households.pop[s];
  return p;
}

// ---------------------------------------------------------------- dependence (power_bloc_leverage_gain "dep")

const depCache = new WeakMap();
/** resetBlocCache(world): forget the week's dependence matrix (tests that change the book or the shares inside a week). */
export const resetBlocCache = (world) => depCache.delete(world);

/**
 * depMatrix(world, tables) -> { dep Float64Array nN x nN (dep[t x nN + L]), owned, imports } : t's dependence on L = min(5, 5 x (the share of t's
 * private buildings' book that L's owners hold + t's import share from L, the 12-month book)); owned / imports are the two shares.
 */
export function depMatrix(world, tables) {
  const hit = depCache.get(world);
  if (hit && hit.week === world.week) return hit;
  const nN = world.dims.nNations, nG = world.dims.nGoods;
  const held = new Float64Array(nN * nN), tot = new Float64Array(nN);
  for (const bd of world.buildings) {
    if (bd.closed) continue;
    const t = world.states.nation[bd.state];
    if (!(t >= 0)) continue;
    for (const s of sharesView(world, bd)) {
      if (s.kind === 'state') continue;
      tot[t] += s.book;
      if (s.kind === 'owners' && s.nation >= 0 && s.nation < nN && s.nation !== t) held[t * nN + s.nation] += s.book;
    }
  }
  const owned = new Float64Array(nN * nN), imports = new Float64Array(nN * nN), dep = new Float64Array(nN * nN);
  for (let t = 0; t < nN; t++) {
    let all = 0;
    const from = new Float64Array(nN);
    for (let m = 0; m < nN; m++) {
      if (m === t) continue;
      let v = 0;
      for (let g = 0; g < nG; g++) v += bookYear(world, t, m, g);
      from[m] = v; all += v;
    }
    for (let L = 0; L < nN; L++) {
      if (L === t) continue;
      owned[t * nN + L] = tot[t] > 0 ? held[t * nN + L] / tot[t] : 0;
      imports[t * nN + L] = all > 0 ? from[L] / all : 0;
      dep[t * nN + L] = Math.min(BLOC.GEN.DEP_MAX, BLOC.GEN.DEP_MAX * (owned[t * nN + L] + imports[t * nN + L]));
    }
  }
  const r = { week: world.week, dep, owned, imports };
  depCache.set(world, r);
  return r;
}

// ---------------------------------------------------------------- leverage (power_bloc_leverage_gain)

/**
 * genParts(world, tables, bloc, t) -> the bloc's leverage generation over nation t: { base, member, dep, border, agreement, depValue, mult, total }
 * = (100 + 300 if t is a member + 200 x dep + 150 if t borders the leader + 300 if t has a trade agreement with the leader) x the cohesion
 * level's mult. null for the leader itself or an unorganised nation.
 */
export function genParts(world, tables, bloc, t) {
  const D = world.diplo, nN = world.dims.nNations, L = bloc.leader, G = BLOC.GEN;
  if (t === L || decentralized(tables, t) || decentralized(tables, L)) return null;
  const depValue = depMatrix(world, tables).dep[t * nN + L];
  // Foreign investment (V3 power_bloc_leverage_gain: the dependence term multiply = 1.5 with the group)
  const base = G.BASE, member = bloc.members.includes(t) ? G.MEMBER : 0, dep = G.DEP * depValue * (1 + blocFx(bloc, 'depMult'));
  const border = borders(tables, world)[t * nN + L] ? G.BORDER : 0, agreement = D.agree[t * nN + L] >= 1 ? G.AGREEMENT : 0;
  const mult = 1 + cohesionLevel(bloc.cohesion)[1];
  return { base, member, dep, border, agreement, depValue, mult, total: (base + member + dep + border + agreement) * mult };
}

/** resistance(world, t) -> the nation's own leverage resistance: (25 + 25 a million people, population counted to 100 million)
 *  x (1 + its laws' country_leverage_resistance_mult). */
// households.pop counts thousands of people (research.js multiplies it by 1,000), V3's divisor counts people
export const resistance = (world, t) => (BLOC.RES_BASE + BLOC.RES_PER_MILLION * Math.min(BLOC.RES_MAX_MILLIONS, population(world, t) * 1000 / 1e6))
  * Math.max(0, 1 + resistanceLaws(world, t));
/** resistanceLaws(world, t) -> the sum of the nation's laws' leverage resistance multipliers (consts LEVERAGE_LAW). */
export function resistanceLaws(world, t) {
  const law = world.politics?.law;
  let m = 0;
  if (law) for (const [g, steps] of Object.entries(LEVERAGE_LAW)) m += steps[law[t * NLG + LAW[g.toUpperCase()]]] ?? 0;
  return m;
}

/**
 * leverageState(world, tables) -> { gen[bloc index][t] (parts or null), sum[t] (all blocs' generation), res[t], own[t] (t's own share of 1,000), target(bi, t) }.
 */
export function leverageState(world, tables) {
  const D = world.diplo, nN = world.dims.nNations;
  const gen = D.blocs.map((b) => Array.from({ length: nN }, (_, t) => genParts(world, tables, b, t)));
  const sum = new Float64Array(nN), res = new Float64Array(nN), own = new Float64Array(nN);
  for (let t = 0; t < nN; t++) {
    if (decentralized(tables, t)) continue;
    for (const g of gen) sum[t] += g[t]?.total ?? 0;
    res[t] = resistance(world, t);
    own[t] = BLOC.MAX_LEVERAGE * res[t] / (res[t] + sum[t]);
  }
  return { gen, sum, res, own, target: (bi, t) => (gen[bi][t] ? BLOC.MAX_LEVERAGE * gen[bi][t].total / (res[t] + sum[t]) : 0) };
}

/** advantage(world, tables, L, t, st?) -> leader L's leverage over t minus the largest of t's own share and any other bloc's leverage over t. */
export function advantage(world, tables, L, t, st = leverageState(world, tables)) {
  const D = world.diplo, nN = world.dims.nNations;
  let top = st.own[t];
  for (const b of D.blocs) if (b.leader !== L) top = Math.max(top, D.leverage[b.leader * nN + t]);
  return D.leverage[L * nN + t] - top;
}

// ---------------------------------------------------------------- cohesion (identity_trade_league cohesion)

/**
 * cohesionTarget(world, tables, bloc, extra = -1) -> { value, parts: { base, short, top, gdp, relations, dependence, members, nShort, nTop, share, worstRel, worstDep } };
 * extra: a nation counted as a member too (a prediction for an invite). value is not clamped here (cohesionTargetValue clamps 0..100).
 */
export function cohesionTarget(world, tables, bloc, extra = -1) {
  const D = world.diplo, nN = world.dims.nNations, nG = world.dims.nGoods, C = BLOC.COH, L = bloc.leader;
  const members = extra >= 0 && !bloc.members.includes(extra) ? [...bloc.members, extra] : bloc.members;
  let nShort = 0;
  const cap = capitalState(world, tables, L);
  if (cap >= 0) for (let g = 0; g < nG; g++) if (goodShortage(world, tables, cap, g)) nShort++;
  const made = new Float64Array(nN * nG);
  for (let s = 0; s < world.dims.nStates; s++) {
    const n = world.states.nation[s];
    if (n >= 0) for (let g = 0; g < nG; g++) made[n * nG + g] += world.flows.made[s * nG + g];
  }
  let nTop = 0;
  for (let g = 0; g < nG; g++) {
    let top = -1, v = 0;
    for (let n = 0; n < nN; n++) if (!decentralized(tables, n) && made[n * nG + g] > v) { v = made[n * nG + g]; top = n; }
    if (top >= 0 && members.includes(top)) nTop++;
  }
  const real = realNations(world, tables), total = real.reduce((t, n) => t + gdpOf(world, n), 0);
  const share = total > 0 ? members.reduce((t, m) => t + gdpOf(world, m), 0) / total : 0;
  const others = members.filter((m) => m !== L);
  const worstRel = others.length ? Math.min(0, ...others.map((m) => D.rel[m * nN + L])) : 0;
  const dep = depMatrix(world, tables).dep, worstDep = others.length ? Math.min(...others.map((m) => dep[m * nN + L])) : C.DEP_MIN;
  const parts = { base: C.BASE, short: C.SHORT * nShort, top: C.TOP_GOOD * nTop, gdp: C.GDP_SHARE * share, relations: worstRel,
    dependence: C.DEP_SCALE * (worstDep - C.DEP_MIN) / C.DEP_DIV, members: C.MEMBER * members.length, nShort, nTop, share, worstRel, worstDep };
  return { value: parts.base + parts.short + parts.top + parts.gdp + parts.relations + parts.dependence + parts.members, parts };
}
const cohesionTargetValue = (world, tables, bloc, extra = -1) => clamp(cohesionTarget(world, tables, bloc, extra).value, 0, 100);

// ---------------------------------------------------------------- checks (the player's and the AI's, the same functions)

const leaderOnly = (D, n) => blocLed(D, n);

/** checkForm(ctx, n) -> null or why n may not form a bloc: decentralized, in_bloc, minor, cooldown. */
export function checkForm(ctx, n) {
  const { world, tables } = ctx, D = world.diplo;
  if (decentralized(tables, n)) return 'decentralized';
  if (blocOf(D, n)) return 'in_bloc';
  if (!isMajor(world, tables, n)) return 'minor';
  if (world.week - D.blocCooldown[n] < BLOC.FORMATION_WEEKS) return 'cooldown';
  return null;
}

const declinedRecently = (world, L, t) => world.diplo.declined.some((d) => d.leader === L && d.target === t && world.week - d.week < BLOC.DECLINE_WEEKS);

/** checkInvite(ctx, L, t) -> null or why L may not invite t: self, decentralized, not_leader, member, gdp (t is not smaller), leverage (advantage under 200), declined. */
export function checkInvite(ctx, L, t) {
  const { world, tables } = ctx, D = world.diplo, bloc = leaderOnly(D, L);
  if (L === t) return 'self';
  if (decentralized(tables, L) || decentralized(tables, t)) return 'decentralized';
  if (!bloc) return 'not_leader';
  if (bloc.members.includes(t)) return 'member';
  if (!(gdpOf(world, L) > gdpOf(world, t))) return 'gdp';
  if (advantage(world, tables, L, t) < BLOC.INVITE_ADVANTAGE) return 'leverage';
  if (declinedRecently(world, L, t)) return 'declined';
  return null;
}

/** checkAsk(ctx, t, L) -> null or why t may not ask to join L's bloc: self, decentralized, not_leader, member, gdp (t is not smaller), leverage. */
export function checkAsk(ctx, t, L) {
  const { world, tables } = ctx, D = world.diplo, bloc = leaderOnly(D, L);
  if (L === t) return 'self';
  if (decentralized(tables, L) || decentralized(tables, t)) return 'decentralized';
  if (!bloc) return 'not_leader';
  if (bloc.members.includes(t)) return 'member';
  if (!(gdpOf(world, L) > gdpOf(world, t))) return 'gdp';
  if (advantage(world, tables, L, t) < BLOC.INVITE_ADVANTAGE) return 'leverage';
  return null;
}

/** checkLeave(ctx, n) -> null or why n may not leave: not_member, leverage (the leader's advantage is over 30), cooldown (joined under 6 months ago). The leader may always leave (the bloc disbands). */
export function checkLeave(ctx, n) {
  const { world, tables } = ctx, D = world.diplo, bloc = blocOf(D, n);
  if (!bloc) return 'not_member';
  if (bloc.leader === n) return null;
  if (world.week - (bloc.joined[n] ?? -1e9) < BLOC.LEAVE_WEEKS) return 'cooldown';
  if (advantage(world, tables, bloc.leader, n) > BLOC.LEAVE_ADVANTAGE) return 'leverage';
  return null;
}

// ---------------------------------------------------------------- acceptance scores

const cohesionMult = (c, a, b, d) => (c < 20 ? a : c < 40 ? b : d);

/**
 * inviteScore(world, tables, L, t) -> { score, parts: { base, leverage, own, bloc } }: nation t's answer to L's invite (diplomatic_actions/28 accept_score).
 * leverage = clamp(0.5 x advantage (+200 for a current member, which may fall to -200), 0, 200); own = minus t's own bloc's cohesion term
 * ((c - 50) x 2 under 20, x 1.5 under 40, else x 1); bloc = L's bloc's cohesion term ((c - 50) x 4 under 20, x 2 under 40, else x 1, doubled for a member).
 * Accept at BLOC.ACCEPT (10) or more.
 */
export function inviteScore(world, tables, L, t) {
  const D = world.diplo, bloc = blocLed(D, L);
  if (!bloc) return null;
  const member = bloc.members.includes(t);
  const adv = advantage(world, tables, L, t) + (member ? BLOC.INVITE_ADVANTAGE : 0);
  const leverage = clamp(0.5 * adv, member ? -200 : 0, 200);
  const mine = blocOf(D, t);
  const own = mine ? -(mine.cohesion - 50) * cohesionMult(mine.cohesion, 2, 1.5, 1) : 0;
  const c = bloc.cohesion;
  const blocTerm = (c - 50) * cohesionMult(c, 4, 2, 1) * (member ? 2 : 1);
  return { score: BLOC.INVITE_BASE + leverage + own + blocTerm, parts: { base: BLOC.INVITE_BASE, leverage, own, bloc: blocTerm }, advantage: adv - (member ? BLOC.INVITE_ADVANTAGE : 0) };
}

/**
 * askScore(world, tables, L, t) -> { score, parts: { base, leverage, cohesion, trade, relations, dependence } }: leader L's answer to t's join request
 * (diplomatic_actions/26 accept_score, Trade League branch of ai_accept_join_request_score). cohesion = the predicted loss of cohesion with t in
 * (x2, x5 under 20, x2 under 40), at most 0; trade = 50,000 x weekly mutual trade / the smaller GDP (floor 30,000), at most 50; relations 50 amicable /
 * 100 friendly; dependence = t's dependence on L: over 1 +25 each (at most 50), under 1 -50 x the gap (at least -50). Accept at 10 or more.
 */
export function askScore(world, tables, L, t) {
  const D = world.diplo, nN = world.dims.nNations, bloc = blocLed(D, L);
  if (!bloc) return null;
  const adv = advantage(world, tables, L, t);
  const leverage = clamp(0.5 * adv, 0, 200);
  const c = bloc.cohesion, predicted = cohesionTargetValue(world, tables, bloc, t);
  const cohesion = Math.min(0, (predicted - c) * 2 * (c <= 20 ? 5 : c <= 40 ? 2 : 1));
  const minG = Math.max(30000, Math.min(gdpOf(world, L), gdpOf(world, t)));
  const trade = Math.min(50, 50000 * (mutualTrade(world, L, t) / 52) / minG);
  const rel = D.rel[L * nN + t];
  const relations = rel >= BLOC.REL_FRIENDLY ? 100 : rel >= BLOC.REL_AMICABLE ? 50 : 0;
  const dv = depMatrix(world, tables).dep[t * nN + L];
  const dependence = dv > 1 ? Math.min(50, 25 * (dv - 1)) : dv < 1 ? Math.max(-50, 50 * (dv - 1)) : 0;
  return { score: BLOC.INVITE_BASE + leverage + cohesion + trade + relations + dependence, parts: { base: BLOC.INVITE_BASE, leverage, cohesion, trade, relations, dependence }, advantage: adv };
}

// ---------------------------------------------------------------- acts

function note(ctx, kind, a, b, act, because = []) {
  const { tables } = ctx;
  ctx.alert({ kind: 'bloc', nation: nid(tables, a), with: b >= 0 ? nid(tables, b) : null, act });
  ctx.reason({ kind: 'diplo', actor: { type: 'nation', id: nid(tables, a) }, act, target: b >= 0 ? { type: 'nation', id: nid(tables, b) } : null, amount: 0, because });
}

/** formBloc(ctx, n): n founds a Trade League (checkForm passed): one member, inactive until a second joins; cohesion starts at its target. */
export function formBloc(ctx, n) {
  const { world, tables } = ctx, D = world.diplo;
  D.blocCooldown[n] = world.week;
  // principles { group: level }: V3 INITIAL_PRINCIPLE_LEVELS free level at formation (free), principleWeek: the week of the last pick (the 90-day cooldown)
  const bloc = { leader: n, members: [n], cohesion: 0, mandateProgress: 0, mandates: 0, formed: world.week, joined: { [n]: world.week },
    principles: {}, free: PRINCIPLES.INITIAL_LEVELS, principleWeek: -1e9 };
  bloc.cohesion = cohesionTargetValue(world, tables, bloc);
  D.blocs.push(bloc);
  syncUnion(D);
  note(ctx, 'bloc', n, -1, 'bloc_form', [{ factor: 'cohesion', value: bloc.cohesion }]);
  return bloc;
}

/** dropMember(ctx, n): n leaves its bloc; a leader leaving disbands it (every member goes, leverage over them is lost). */
function dropMember(ctx, n, act) {
  const { world, tables } = ctx, D = world.diplo, nN = world.dims.nNations, bloc = blocOf(D, n);
  if (!bloc) return;
  if (bloc.leader === n) {
    D.blocs = D.blocs.filter((b) => b !== bloc);
    for (let t = 0; t < nN; t++) D.leverage[n * nN + t] = 0;
    for (const m of bloc.members) if (m !== n) ctx.alert({ kind: 'bloc', nation: nid(tables, m), with: nid(tables, n), act: 'bloc_disband' });
  } else {
    bloc.members = bloc.members.filter((m) => m !== n);
    delete bloc.joined[n];
  }
  syncUnion(D);
  note(ctx, 'bloc', n, bloc.leader === n ? -1 : bloc.leader, act);
}

/** joinBloc(ctx, t, L, how): t joins L's bloc (and leaves any current one). */
export function joinBloc(ctx, t, L, how = 'join') {
  const { world } = ctx, D = world.diplo, bloc = blocLed(D, L);
  if (!bloc) return;
  const cur = blocOf(D, t);
  if (cur) dropMember(ctx, t, 'bloc_leave');
  bloc.members.push(t);
  bloc.joined[t] = world.week;
  syncUnion(D);
  note(ctx, 'bloc', t, L, how === 'invite' ? 'bloc_joined_invited' : 'bloc_joined');
}

/** leaveBloc(ctx, n): n leaves its bloc (checkLeave passed). */
export function leaveBloc(ctx, n) { dropMember(ctx, n, 'bloc_leave'); }

const decline = (ctx, a, b, rel, code) => {
  const { world } = ctx;
  world.diplo.memory.push({ a, b, value: rel, start: world.week, fade: BLOC.DECLINE_WEEKS, code });
};

/** declineInvite(ctx, L, t, score): t refuses L's invite: relations -50 both ways, no new invite for 2 years (V3 catalyst_declined_bloc_invite). */
function declineInvite(ctx, L, t, score) {
  const { world } = ctx;
  decline(ctx, L, t, BLOC.DECLINE_INVITE_REL, 'bloc_decline');
  world.diplo.declined.push({ leader: L, target: t, week: world.week });
  note(ctx, 'bloc', t, L, 'bloc_invite_declined', [{ factor: 'score', value: score }]);
}

/** declineAsk(ctx, t, L, score, penalty = true): L refuses t's request: relations -20 (not when it only lapsed) and L's leverage advantage over t is reset. */
function declineAsk(ctx, t, L, score, penalty = true) {
  const { world, tables } = ctx, D = world.diplo, nN = world.dims.nNations;
  if (penalty) decline(ctx, t, L, BLOC.DECLINE_JOIN_REL, 'bloc_ask_declined');
  D.leverage[L * nN + t] = Math.max(0, D.leverage[L * nN + t] - Math.max(0, advantage(world, tables, L, t)));
  note(ctx, 'bloc', L, t, 'bloc_ask_declined', [{ factor: 'score', value: score }]);
}

const openBlocCard = (world, event, nation, from) => (world.events?.cards ?? []).some((c) => c.event === event && c.nation === nation && c.unit?.from === from);

/**
 * invite(ctx, L, t) -> true when t joined: an AI t answers at once by inviteScore (accept at 10); a decline costs relations -50 both ways and bars a new invite
 * for 2 years. The player's nation answers on a card (BLOC_INVITE: accept, decline; unanswered it lapses, no penalty, no new invite for 26 weeks), returns false.
 */
export function invite(ctx, L, t) {
  const { world, tables } = ctx;
  if (people.isHuman(world, t)) {
    if (!openBlocCard(world, 'BLOC_INVITE', t, L)) openCard(ctx, { event: 'BLOC_INVITE', nation: t, unit: { from: L }, kind: 'diplo' });
    return false;
  }
  const s = inviteScore(world, tables, L, t);
  if (s.score >= BLOC.ACCEPT) { joinBloc(ctx, t, L, 'invite'); return true; }
  declineInvite(ctx, L, t, s.score);
  return false;
}

/**
 * askToJoin(ctx, t, L) -> true when t joined: an AI leader L answers at once by askScore (accept at 10 or more); a decline costs relations -20 and resets L's
 * leverage advantage over t. A leader the player plays answers on a card (BLOC_ASK: accept, decline; unanswered it lapses: advantage reset, no relations cost), returns false.
 */
export function askToJoin(ctx, t, L) {
  const { world, tables } = ctx;
  if (people.isHuman(world, L)) {
    if (!openBlocCard(world, 'BLOC_ASK', L, t)) openCard(ctx, { event: 'BLOC_ASK', nation: L, unit: { from: t }, kind: 'diplo' });
    return false;
  }
  const s = askScore(world, tables, L, t);
  if (s.score >= BLOC.ACCEPT) { joinBloc(ctx, t, L, 'join'); return true; }
  declineAsk(ctx, t, L, s.score);
  return false;
}

const LAPSE_WEEKS = 26;   // an unanswered invite bars a new one for this long (a refusal bars it for BLOC.DECLINE_WEEKS)
registerEvent('BLOC_INVITE', {
  choices: [{ id: 'C' }, { id: 'A' }, { id: 'B' }],   // C (unanswered) is the default: the card lapses
  apply(ctx, card, ch) {
    const L = card.unit.from, t = card.nation, { world, tables } = ctx;
    if (checkInvite(ctx, L, t)) return;
    if (ch === 'A') joinBloc(ctx, t, L, 'invite');
    else if (ch === 'B') declineInvite(ctx, L, t, inviteScore(world, tables, L, t)?.score ?? 0);
    else world.diplo.declined.push({ leader: L, target: t, week: world.week - (BLOC.DECLINE_WEEKS - LAPSE_WEEKS) });
  },
  stale: (ctx, card) => !!checkInvite(ctx, card.unit.from, card.nation),
});
registerEvent('BLOC_ASK', {
  choices: [{ id: 'C' }, { id: 'A' }, { id: 'B' }],
  apply(ctx, card, ch) {
    const t = card.unit.from, L = card.nation, { world, tables } = ctx;
    if (checkAsk(ctx, t, L)) return;
    if (ch === 'A') joinBloc(ctx, t, L, 'join');
    else declineAsk(ctx, t, L, askScore(world, tables, L, t)?.score ?? 0, ch === 'B');
  },
  stale: (ctx, card) => !!checkAsk(ctx, card.unit.from, card.nation),
});

// ---------------------------------------------------------------- principles (V3 mandates buy principle groups)

/**
 * checkAdopt(ctx, n, group) -> null or why n may not buy the group's next level: not_leader, unknown, maxed (level 3 held), too_many (4 groups held),
 * cooldown (a NEW group within 13 weeks of the last pick), mandates (none left and no free formation pick), closed_borders (Freedom of movement under the
 * Closed immigration law; V3 possible = NOT law_closed_borders).
 */
export function checkAdopt(ctx, n, group) {
  const { world } = ctx, D = world.diplo, bloc = blocLed(D, n);
  if (!bloc) return 'not_leader';
  if (!PRINCIPLES.GROUPS[group]) return 'unknown';
  if (group === 'market_unification') return 'identity';   // V3 principle_group_market_unification blocking_identity: identity_trade_league
  const held = levelOf(bloc, group);
  if (held >= PRINCIPLES.TOP) return 'maxed';
  if (held === 0 && heldGroups(bloc).length >= PRINCIPLES.MAX) return 'too_many';
  if (held === 0 && (bloc.free ?? 0) <= 0 && world.week - (bloc.principleWeek ?? -1e9) < PRINCIPLES.COOLDOWN_WEEKS) return 'cooldown';
  if (group === 'freedom_of_movement' && world.politics?.law?.[n * NLG + LAW.IMMIGRATION] === 0) return 'closed_borders';
  if (!(held === 0 && (bloc.free ?? 0) > 0) && !(bloc.mandates > 0)) return 'mandates';
  return null;
}

/** adoptCost(bloc, group) -> mandates the next level costs (0 for the free formation pick). */
export const adoptCost = (bloc, group) => (levelOf(bloc, group) === 0 && (bloc.free ?? 0) > 0 ? 0 : PRINCIPLES.COST);

/** adoptPrinciple(ctx, n, group): n's bloc buys the group's next level (checkAdopt passed): a mandate (or the free formation pick), the cooldown restarts. */
export function adoptPrinciple(ctx, n, group) {
  const { world } = ctx, bloc = blocLed(world.diplo, n);
  const cost = adoptCost(bloc, group), up = levelOf(bloc, group) > 0;
  if (cost > 0) bloc.mandates -= cost; else bloc.free -= 1;
  bloc.principles ??= {};
  bloc.principles[group] = levelOf(bloc, group) + 1;
  bloc.principleWeek = world.week;
  (bloc.groupWeek ??= {})[group] = world.week;   // V3: a picked or upgraded principle cannot be changed for PRINCIPLE_SELECTION_COOLDOWN_DAYS
  syncUnion(world.diplo);
  note(ctx, 'bloc', n, -1, up ? 'bloc_principle_upgraded' : 'bloc_principle_added', [{ factor: 'level', value: bloc.principles[group] }, { factor: 'mandates_spent', value: cost }]);
}

/**
 * checkChange(ctx, n, group, into) -> null or why n's bloc may not remove the held group (into null) or swap it for the group `into` at level 1. V3
 * (notification_power_bloc_principle_removed / _exchanged: a mandate each; PRINCIPLE_SELECTION_COOLDOWN_DAYS 90: a principle picked or upgraded cannot be changed
 * for 13 weeks): not_leader, unknown, not_held, held (into is held already), cooldown, identity, closed_borders (as checkAdopt for `into`), mandates.
 */
export function checkChange(ctx, n, group, into = null) {
  const { world } = ctx, bloc = blocLed(world.diplo, n);
  if (!bloc) return 'not_leader';
  if (!PRINCIPLES.GROUPS[group] || (into !== null && !PRINCIPLES.GROUPS[into])) return 'unknown';
  if (levelOf(bloc, group) === 0) return 'not_held';
  if (into !== null && levelOf(bloc, into) > 0) return 'held';
  if (world.week - (bloc.groupWeek?.[group] ?? -1e9) < PRINCIPLES.COOLDOWN_WEEKS) return 'cooldown';
  if (into === 'market_unification') return 'identity';
  if (into === 'freedom_of_movement' && world.politics?.law?.[n * NLG + LAW.IMMIGRATION] === 0) return 'closed_borders';
  if (!(bloc.mandates >= PRINCIPLES.COST)) return 'mandates';
  return null;
}

/** changePrinciple(ctx, n, group, into): checkChange passed: a mandate, the group goes; `into` (if given) comes in at level 1 and its cooldown starts. */
export function changePrinciple(ctx, n, group, into = null) {
  const { world } = ctx, bloc = blocLed(world.diplo, n), was = levelOf(bloc, group);
  bloc.mandates -= PRINCIPLES.COST;
  delete bloc.principles[group];
  if (bloc.groupWeek) delete bloc.groupWeek[group];
  if (into !== null) { bloc.principles[into] = 1; (bloc.groupWeek ??= {})[into] = world.week; bloc.principleWeek = world.week; }
  syncUnion(world.diplo);
  note(ctx, 'bloc', n, -1, into !== null ? 'bloc_principle_swapped' : 'bloc_principle_removed', [{ factor: 'level', value: was }, { factor: 'mandates_spent', value: PRINCIPLES.COST }]);
}

/**
 * swapPick(ctx, n) -> { group, into, weight, held } the AI leader's swap, or null: with all MAX groups held, a held level-1 group whose V3 ai_weight (as a new
 * pick) is under half the best group it may swap into goes for it (half: a group the ruling group merely stopped favouring stays; the 13-week cooldown stops flip-flops).
 */
export function swapPick(ctx, n) {
  const { world } = ctx, bloc = blocLed(world.diplo, n);
  if (!bloc || heldGroups(bloc).length < PRINCIPLES.MAX) return null;
  let best = null;
  for (const g of heldGroups(bloc)) {
    if (levelOf(bloc, g) !== 1) continue;
    const held = newWeight(world, n, bloc, g);
    for (const x of GROUP_IDS) {
      if (checkChange(ctx, n, g, x)) continue;
      const weight = newWeight(world, n, bloc, x);
      if (weight > 2 * held && (!best || weight - held > best.weight - best.held)) best = { group: g, into: x, weight, held };
    }
  }
  return best;
}

/**
 * principleWeight(world, n, bloc, group) -> V3 ai_weight of the group's next level: 1000 to upgrade a held group; else the base (100, or 200), + the add while a
 * group V3 names is in government (here the ruling group), the law add (free trade tariff for External trade; protectionist tariff or Planned economy for Internal trade),
 * x0.5 for the sibling trade group already held, x0.5 for Freedom of movement under passports and quotas. V3 strategy multipliers have no counterpart here.
 */
export function principleWeight(world, n, bloc, group) {
  return levelOf(bloc, group) > 0 ? PRINCIPLES.AI.UPGRADE : newWeight(world, n, bloc, group);
}

/** newWeight(world, n, bloc, group) -> V3 ai_weight of the group as a new pick (principleWeight without the upgrade weight). */
export function newWeight(world, n, bloc, group) {
  const A = PRINCIPLES.AI, a = A[group], P = world.politics;
  let w = a.base;
  if (a.gov && a.gov.includes(P?.ruling?.[n])) w += a.govAdd;
  if (a.lawAdd && ((a.tariffStep !== undefined && P?.law?.[n * NLG + LAW.TARIFF] === a.tariffStep) || (a.planned && P?.law?.[n * NLG + LAW.ECONOMIC_SYSTEM] === 3))) w += a.lawAdd;
  if (a.halfWith && levelOf(bloc, a.halfWith) > 0) w *= 0.5;
  if (a.halfIfImmigrationStep !== undefined && P?.law?.[n * NLG + LAW.IMMIGRATION] === a.halfIfImmigrationStep) w *= 0.5;
  return w;
}

/** bestPrinciple(ctx, n) -> { group, weight } the AI leader's pick (highest ai_weight among the groups checkAdopt allows; ties to the table's order), or null. */
export function bestPrinciple(ctx, n) {
  const { world } = ctx, bloc = blocLed(world.diplo, n);
  let best = null;
  for (const g of GROUP_IDS) {
    if (checkAdopt(ctx, n, g)) continue;
    const weight = principleWeight(world, n, bloc, g);
    if (!best || weight > best.weight) best = { group: g, weight };
  }
  return best;
}

// ---------------------------------------------------------------- month end (V3's weekly steps, w weeks)

/** mandateRate(world, tables, bloc) -> { weekly, rank, parts }: weekly mandate progress of an active bloc (power_bloc_mandate_progress_by_rank x the cohesion level's mult). */
export function mandateRate(world, tables, bloc) {
  const M = BLOC.MANDATE, rank = blocRank(world, bloc);
  let great = 0, major = 0, minor = 0;   // non-leader members by country rank (rank.js); Insignificant Powers add nothing
  for (const m of bloc.members) {
    if (m === bloc.leader) continue;
    const r = rankOf(world, tables, m);
    if (r === GREAT) great++; else if (r === MAJOR) major++; else if (r === MINOR) minor++;
  }
  const raw = Math.max(1, M.RANK_BASE - rank) + M.GREAT * great + M.MAJOR * major + M.MINOR * minor;
  const mult = 1 + cohesionLevel(bloc.cohesion)[2];
  return { weekly: isActive(bloc) ? raw * mult : 0, raw, mult, rank, great, major, minor };
}

/**
 * monthEnd(ctx, w): drop unorganised members and blocs; cohesion toward its target (at most 1 a week); leverage toward its target
 * (2% of the gap, at least 1, a week); mandate progress of active blocs; the customs union (D.union) follows.
 */
export function monthEnd(ctx, w) {
  const { world, tables } = ctx, D = world.diplo, nN = world.dims.nNations;
  if (!D.blocs) return;
  D.blocs = D.blocs.filter((b) => !decentralized(tables, b.leader));
  for (const b of D.blocs) { b.members = b.members.filter((m) => !decentralized(tables, m)); }
  for (let L = 0; L < nN; L++) if (!D.blocs.some((b) => b.leader === L)) for (let t = 0; t < nN; t++) D.leverage[L * nN + t] = 0;
  syncUnion(D);
  for (const b of D.blocs) {
    const gap = cohesionTargetValue(world, tables, b) - b.cohesion;
    b.cohesion = clamp(b.cohesion + clamp(gap, -w, w), 0, 100);
  }
  const st = leverageState(world, tables);
  D.blocs.forEach((b, bi) => {
    for (let t = 0; t < nN; t++) {
      const i = b.leader * nN + t, target = st.target(bi, t);
      let v = D.leverage[i];
      for (let k = 0; k < w; k++) {
        const gap = target - v, step = Math.max(BLOC.DRIFT_MIN, Math.abs(gap) * BLOC.DRIFT);
        v = Math.abs(gap) <= step ? target : v + Math.sign(gap) * step;
      }
      D.leverage[i] = t === b.leader ? 0 : v;
    }
    if (isActive(b) && b.mandates < BLOC.MANDATE.MAX) {
      b.mandateProgress += w * mandateRate(world, tables, b).weekly;
      while (b.mandateProgress >= BLOC.MANDATE.NEED && b.mandates < BLOC.MANDATE.MAX) { b.mandateProgress -= BLOC.MANDATE.NEED; b.mandates++; }
      if (b.mandates >= BLOC.MANDATE.MAX) b.mandateProgress = 0;
    }
  });
}

