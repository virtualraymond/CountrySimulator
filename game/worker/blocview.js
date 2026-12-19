// The Power Bloc part of the Diplomacy snapshot (worker/detail.js agreements): the player's bloc, every bloc, the player's leverage over each nation with the
// generation lines, each nation's invite-accept score and each leader's join-request score, and why each act is open or not. Read-only (core/politics/blocs.js).

import { BLOC, PRINCIPLES, IMPOSE, NLG, L as LAW } from '../core/politics/consts.js';
import { GROUP_IDS, levelOf, blockOf, effectText, blocFxLines, principleLine } from '../core/politics/principles.js';
import { decentralized } from '../core/politics/diplomacy.js';
import { imposeOf, checkImpose, canEnact, interference, chance as imposeChance } from '../core/politics/imposition.js';
import { lawInfo } from '../core/politics/laws.js';
import { blocOf, blocLed, isActive, blocGdp, blocRank, cohesionLevel, cohesionTarget, mandateRate, genParts, leverageState, advantage,
  inviteScore, askScore, checkForm, checkInvite, checkAsk, checkLeave, isMajor, resistance, checkAdopt, adoptCost, principleWeight, checkChange } from '../core/politics/blocs.js';

import { rankView, investRight, rightLine } from '../core/politics/rank.js';

const round = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : 0);

/** blocsView(world, tables, me) -> { me: { bloc, form, leave }, list, of, leverage, invite, ask, impose (the leader's Education System demand per member), imposed (a demand on me), levels }. */
export function blocsView(w, t, me) {
  const D = w.diplo, nN = w.dims.nNations, ctx = { world: w, tables: t };
  const idOf = (n) => t.nations.rows[n]?.id ?? n;
  const st = leverageState(w, t);
  const view = (b) => {
    const tg = cohesionTarget(w, t, b), rate = mandateRate(w, t, b), lv = cohesionLevel(b.cohesion);
    return { leader: idOf(b.leader), members: b.members.map(idOf), active: isActive(b), cohesion: round(b.cohesion), target: round(Math.max(0, Math.min(100, tg.value))),
      targetParts: Object.fromEntries(Object.entries(tg.parts).map(([k, v]) => [k, round(v)])), level: lv[0], levelLeverage: lv[1], levelMandate: lv[2],
      mandates: b.mandates, progress: round(b.mandateProgress), need: BLOC.MANDATE.NEED, maxMandates: BLOC.MANDATE.MAX,
      rate: { weekly: round(rate.weekly), raw: round(rate.raw), mult: round(rate.mult), rank: rate.rank, great: rate.great, major: rate.major, minor: rate.minor },
      principles: { ...(b.principles ?? {}) }, free: b.free ?? 0, principleWeek: b.principleWeek ?? null,
      rank: blocRank(w, b), gdp: round(blocGdp(w, b)), formed: b.formed, joined: Object.fromEntries(Object.entries(b.joined).map(([n, wk]) => [idOf(Number(n)), wk])) };
  };
  const mine = blocOf(D, me), led = blocLed(D, me);
  const of = {}, leverage = {}, invite = {}, ask = {}, ranks = {}, impose = {};
  for (let n = 0; n < nN; n++) {
    if (decentralized(t, n)) continue;
    const b = blocOf(D, n);
    of[idOf(n)] = b ? idOf(b.leader) : null;
    const rv = rankView(w, t, n);   // country rank (rank.js) and, for the player's owners, the right to build there (Foreign investment 3)
    ranks[idOf(n)] = { name: rv.name, lines: rv.lines, invest: n !== me && investRight(w, t, me, n) ? rightLine(w, t, me, n) : null };
  }
  for (let n = 0; n < nN; n++) {
    if (n === me || decentralized(t, n)) continue;
    const nid = idOf(n);
    if (led) {
      const bi = D.blocs.indexOf(led), g = genParts(w, t, led, n), s = inviteScore(w, t, me, n);
      leverage[nid] = { value: round(D.leverage[me * nN + n]), target: round(st.target(bi, n)), advantage: round(advantage(w, t, me, n, st)), own: round(st.own[n]), resistance: round(resistance(w, n)),
        gen: g ? { base: g.base, member: g.member, dep: round(g.dep), depValue: round(g.depValue), depLines: blocFxLines(led, 'depMult').map((l) => principleLine(l, 'depMult')), border: g.border, agreement: g.agreement, mult: round(g.mult), total: round(g.total) } : null };
      invite[nid] = { reason: checkInvite(ctx, me, n), score: round(s.score), parts: Object.fromEntries(Object.entries(s.parts).map(([k, v]) => [k, round(v)])), accept: BLOC.ACCEPT };
      if (led.members.includes(n)) impose[nid] = imposeOffer(w, t, me, n);
    }
    const b = blocLed(D, n);
    if (b) {
      const s = askScore(w, t, n, me), i = inviteScore(w, t, n, me);
      ask[nid] = { reason: checkAsk(ctx, me, n), score: round(s.score), parts: Object.fromEntries(Object.entries(s.parts).map(([k, v]) => [k, round(v)])),
        advantage: round(advantage(w, t, n, me, st)), leverage: round(D.leverage[n * nN + me]), mine: round(i.score), accept: BLOC.ACCEPT };
    }
  }
  const leave = mine ? { reason: checkLeave(ctx, me), advantage: mine.leader === me ? null : round(advantage(w, t, mine.leader, me, st)), limit: BLOC.LEAVE_ADVANTAGE, weeks: BLOC.LEAVE_WEEKS,
    joined: mine.joined[me] ?? null } : null;
  return { principles: principlesView(w, ctx, me, led), me: { bloc: mine ? view(mine) : null, leads: !!led, form: mine ? null : checkForm(ctx, me), major: isMajor(w, t, me), leave, cooldown: BLOC.FORMATION_WEEKS, inviteAt: BLOC.INVITE_ADVANTAGE },
    list: D.blocs.map(view), of, ranks, leverage, invite, ask, impose, imposed: imposeView(w, t, me) };
}

/**
 * principlesView(w, ctx, me, led) -> the nine economic groups with each level's effects (the V3 numbers in consts.js PRINCIPLES), the effects V3 has that this game has no system
 * for (and why), and for the player's bloc what is held and why each buy is open or not: { max, cost, cooldown, groups: [{ id, name, v3, level, adopt: { code, cost }, levels: [{ level, effects, none }] }] }.
 */
function principlesView(w, ctx, me, led) {
  const E = PRINCIPLES.EFFECTS;
  const groups = GROUP_IDS.map((id) => {
    const g = PRINCIPLES.GROUPS[id];
    return { id, name: g.name, v3: g.v3, level: led ? levelOf(led, id) : 0, weight: led ? Math.round(principleWeight(w, me, led, id)) : null,
      adopt: led ? { code: checkAdopt(ctx, me, id), cost: adoptCost(led, id) } : null,
      // a held group: remove it, or swap it for an unheld group at level 1 (V3: a mandate; not within 13 weeks of its pick)
      change: led && levelOf(led, id) > 0 ? { remove: checkChange(ctx, me, id, null), weeksLeft: Math.max(0, PRINCIPLES.COOLDOWN_WEEKS - (w.week - (led.groupWeek?.[id] ?? -1e9))),
        into: GROUP_IDS.filter((x) => levelOf(led, x) === 0).map((x) => ({ id: x, name: PRINCIPLES.GROUPS[x].name, code: checkChange(ctx, me, id, x) })) } : null,
      levels: g.levels.map((_, i) => ({ level: i + 1,
        effects: Object.entries(blockOf(id, i + 1)).map(([key, value]) => ({ key, label: E[key].label, v3: E[key].v3, value, text: effectText(key, value) })),
        none: g.none.filter((x) => x[0] === i + 1).map((x) => ({ v3: x[1], why: x[2] })) })) };
  });
  return { max: PRINCIPLES.MAX, cost: PRINCIPLES.COST, cooldown: PRINCIPLES.COOLDOWN_WEEKS, top: PRINCIPLES.TOP, mandates: led?.mandates ?? 0, free: led?.free ?? 0,
    weeksLeft: led ? Math.max(0, PRINCIPLES.COOLDOWN_WEEKS - (w.week - (led.principleWeek ?? -1e9))) : 0, groups };
}

/** blocCardView(w, t, card) -> the score parts a BLOC_INVITE / BLOC_ASK card shows: { kind, from, score, parts, accept } (read-only, live). */
export function blocCardView(w, t, card) {
  const id = (n) => t.nations.rows[n]?.id ?? n;
  if (card.event === 'BLOC_IMPOSE') return imposeView(w, t, card.nation);
  if (card.event === 'BLOC_INVITE') {
    const L = card.unit.from, s = inviteScore(w, t, L, card.nation);
    return s ? { kind: 'invite', from: id(L), score: round(s.score), accept: BLOC.ACCEPT, advantage: round(s.advantage), parts: Object.fromEntries(Object.entries(s.parts).map(([k, v]) => [k, round(v)])) } : null;
  }
  if (card.event === 'BLOC_ASK') {
    const a = card.unit.from, s = askScore(w, t, card.nation, a), i = inviteScore(w, t, card.nation, a);
    return s ? { kind: 'ask', from: id(a), score: round(s.score), accept: BLOC.ACCEPT, advantage: round(s.advantage), mine: i ? round(i.score) : null,
      parts: Object.fromEntries(Object.entries(s.parts).map(([k, v]) => [k, round(v)])) } : null;
  }
  return null;
}

const lawName = (t, lg, step) => { const info = lawInfo(t), lid = info.ids[info.rowOf[lg][step]]; return { id: lid, name: t.laws.rows[t.laws.index.get(lid)]?.name ?? lid }; };

/** imposeOffer(w, t, L, n) -> the leader's Education System demand to member n: { reason (imposition.js checkImpose), law, lawName, cur, chance, principle lines }. */
export function imposeOffer(w, t, L, n) {
  const ctx = { world: w, tables: t }, P = w.politics, step = P.law[L * NLG + LAW.EDUCATION], lw = lawName(t, LAW.EDUCATION, step);
  return { reason: checkImpose(ctx, L, n), law: lw.id, lawName: lw.name, cur: lawName(t, LAW.EDUCATION, P.law[n * NLG + LAW.EDUCATION]).name,
    chance: round(imposeChance(w, t, n, LAW.EDUCATION, step)), aiMin: IMPOSE.AI_MIN_CHANCE, cooldown: IMPOSE.COOLDOWN,
    principle: blocFxLines(blocLed(w.diplo, L), 'imposeEdu').map((l) => principleLine(l, 'imposeEdu')) };
}

/** imposeView(w, t, n) -> the demand on nation n (V3 je_law_imposition) or null: { from, law, lawName, stage, enacted, start, enact (why not), chance, success,
 *  refuse: { rel, coh } at this stage, done (relations when in force), interference, principle lines }. */
export function imposeView(w, t, n) {
  const x = imposeOf(w, n);
  if (!x) return null;
  const ctx = { world: w, tables: t }, lw = lawName(t, x.lg, x.step), ask = x.stage === 'ask', c = w.politics.campaign[n];
  return { kind: 'impose', target: t.nations.rows[n]?.id ?? n, from: t.nations.rows[x.leader]?.id ?? x.leader, law: lw.id, lawName: lw.name, stage: x.stage, enacted: x.enacted, start: x.start,
    enact: canEnact(ctx, x), busy: !!c && !(c.lg === x.lg && c.target === x.step), chance: round(imposeChance(w, t, n, x.lg, x.step)), success: IMPOSE.SUCCESS,
    refuse: { rel: ask ? IMPOSE.REFUSE_REL : IMPOSE.LATER_REL, coh: ask ? IMPOSE.REFUSE_COH : IMPOSE.LATER_COH }, done: IMPOSE.DONE_REL, interference: interference(w, n),
    principle: blocFxLines(blocLed(w.diplo, x.leader), 'imposeEdu').map((l) => principleLine(l, 'imposeEdu')) };
}
