// The Power Bloc part of the Diplomacy snapshot (worker/detail.js agreements): the player's bloc, every bloc, the player's leverage over each nation with the
// generation lines, each nation's invite-accept score and each leader's join-request score, and why each act is open or not. Read-only (core/politics/blocs.js).

import { BLOC } from '../core/politics/consts.js';
import { decentralized } from '../core/politics/diplomacy.js';
import { blocOf, blocLed, isActive, blocGdp, blocRank, cohesionLevel, cohesionTarget, mandateRate, genParts, leverageState, advantage,
  inviteScore, askScore, checkForm, checkInvite, checkAsk, checkLeave, isMajor, resistance } from '../core/politics/blocs.js';

const round = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : 0);

/** blocsView(world, tables, me) -> { me: { bloc, form, leave }, list, of, leverage, invite, ask, levels }. */
export function blocsView(w, t, me) {
  const D = w.diplo, nN = w.dims.nNations, ctx = { world: w, tables: t };
  const idOf = (n) => t.nations.rows[n]?.id ?? n;
  const st = leverageState(w, t);
  const view = (b) => {
    const tg = cohesionTarget(w, t, b), rate = mandateRate(w, t, b), lv = cohesionLevel(b.cohesion);
    return { leader: idOf(b.leader), members: b.members.map(idOf), active: isActive(b), cohesion: round(b.cohesion), target: round(Math.max(0, Math.min(100, tg.value))),
      targetParts: Object.fromEntries(Object.entries(tg.parts).map(([k, v]) => [k, round(v)])), level: lv[0], levelLeverage: lv[1], levelMandate: lv[2],
      mandates: b.mandates, progress: round(b.mandateProgress), need: BLOC.MANDATE.NEED, maxMandates: BLOC.MANDATE.MAX,
      rate: { weekly: round(rate.weekly), raw: round(rate.raw), mult: round(rate.mult), rank: rate.rank, major: rate.major, minor: rate.minor },
      rank: blocRank(w, b), gdp: round(blocGdp(w, b)), formed: b.formed, joined: Object.fromEntries(Object.entries(b.joined).map(([n, wk]) => [idOf(Number(n)), wk])) };
  };
  const mine = blocOf(D, me), led = blocLed(D, me);
  const of = {}, leverage = {}, invite = {}, ask = {};
  for (let n = 0; n < nN; n++) {
    if (decentralized(t, n)) continue;
    const b = blocOf(D, n);
    of[idOf(n)] = b ? idOf(b.leader) : null;
  }
  for (let n = 0; n < nN; n++) {
    if (n === me || decentralized(t, n)) continue;
    const nid = idOf(n);
    if (led) {
      const bi = D.blocs.indexOf(led), g = genParts(w, t, led, n), s = inviteScore(w, t, me, n);
      leverage[nid] = { value: round(D.leverage[me * nN + n]), target: round(st.target(bi, n)), advantage: round(advantage(w, t, me, n, st)), own: round(st.own[n]), resistance: round(resistance(w, n)),
        gen: g ? { base: g.base, member: g.member, dep: round(g.dep), depValue: round(g.depValue), border: g.border, agreement: g.agreement, mult: round(g.mult), total: round(g.total) } : null };
      invite[nid] = { reason: checkInvite(ctx, me, n), score: round(s.score), parts: Object.fromEntries(Object.entries(s.parts).map(([k, v]) => [k, round(v)])), accept: BLOC.ACCEPT };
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
  return { me: { bloc: mine ? view(mine) : null, leads: !!led, form: mine ? null : checkForm(ctx, me), major: isMajor(w, t, me), leave, cooldown: BLOC.FORMATION_WEEKS, inviteAt: BLOC.INVITE_ADVANTAGE },
    list: D.blocs.map(view), of, leverage, invite, ask };
}
