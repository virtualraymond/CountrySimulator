// Power Bloc desk (design/unrest-diplomacy.md "Power Blocs are V3's Trade League"): an AI nation uses the player's commands and the player's checks
// and scores (politics/blocs.js), monthly. In order: a member leaves when allowed and its invite-accept score for its own bloc has fallen under 0;
// a nation that can form a bloc forms one; a leader invites every nation whose invite would be accepted (largest leverage advantage first); a nation
// outside any bloc asks the best leader whose answer would be yes and whose invite it would itself accept (score 10 or more). A leader with a free pick or a
// mandate buys the principle group of the highest V3 ai_weight (politics/blocs.js bestPrinciple). A leader with Advanced research demands its Education System
// law of one member with No Schools a month whose enactment chance is 20% or more (politics/imposition.js). The nation the player plays is invited and asked too: the invite
// or request reaches it as a card (politics/blocs.js BLOC_INVITE / BLOC_ASK), and an AI leader's ask to the player's bloc needs only the asker's own accept score.
// Every act records a reason (cabinet desk).

import { BLOC, IMPOSE, NLG, L as LAW } from '../politics/consts.js';
import { decentralized } from '../politics/diplomacy.js';
import { blocOf, blocLed, checkForm, checkInvite, checkAsk, checkLeave, inviteScore, askScore, advantage, bestPrinciple, swapPick } from '../politics/blocs.js';
import * as people from '../people.js';
import { checkImpose, chance as imposeChance } from '../politics/imposition.js';
import { aiReason } from './reasons.js';
import { issue, nid } from './util.js';

/** cost(ctx, n) -> work units of one run. */
export const cost = (ctx) => (ctx.world.diplo?.blocs && ctx.world.politics ? 1 + ctx.world.dims.nNations : 0);

/** run(ctx, n) -> work units used. */
export function run(ctx, n) {
  const { world, tables } = ctx, D = world.diplo, ai = world.ai, nN = world.dims.nNations;
  if (!D?.blocs || !world.politics || decentralized(tables, n)) return 0;
  let units = 1;
  const mine = blocOf(D, n);
  if (mine && mine.leader !== n) {
    const s = inviteScore(world, tables, mine.leader, n);
    if (s && s.score < 0 && !checkLeave(ctx, n) && issue(ctx, n, 'leaveBloc', {})) {
      aiReason(ctx, n, 'cabinet', 'bloc_leave', { target: { type: 'nation', id: nid(tables, mine.leader) }, amount: s.score,
        because: [{ factor: 'leverage', value: s.parts.leverage }, { factor: 'bloc_cohesion', value: s.parts.bloc }, { factor: 'own_cohesion', value: s.parts.own }] });
    }
    return units;
  }
  if (!mine && !checkForm(ctx, n)) {
    if (issue(ctx, n, 'formBloc', {})) aiReason(ctx, n, 'cabinet', 'bloc_form', { amount: 1, because: [{ factor: 'cooldown_weeks', value: BLOC.FORMATION_WEEKS }] });
    return units;
  }
  const led = blocLed(D, n);
  if (led) {
    const swap = led.mandates > 0 ? swapPick(ctx, n) : null;   // same checks as the player's swap (checkChange)
    if (swap && issue(ctx, n, 'changePrinciple', { group: swap.group, into: swap.into })) {
      aiReason(ctx, n, 'cabinet', 'bloc_principle_swap', { amount: swap.weight, because: [{ factor: 'ai_weight', value: swap.weight }, { factor: 'ai_weight_held', value: swap.held }] });
    } else if (led.free > 0 || led.mandates > 0) {
      const pick = bestPrinciple(ctx, n);
      if (pick && issue(ctx, n, 'adoptPrinciple', { group: pick.group })) {
        aiReason(ctx, n, 'cabinet', 'bloc_principle', { amount: pick.weight, because: [{ factor: 'ai_weight', value: pick.weight }, { factor: 'mandates', value: led.mandates }] });
      }
    }
    const list = [];
    for (let t = 0; t < nN; t++) {
      units++;
      if (!(ai.isAI[t] || people.isHuman(world, t)) || checkInvite(ctx, n, t)) continue;
      const s = inviteScore(world, tables, n, t);
      if (s.score >= BLOC.ACCEPT) list.push({ t, s, adv: advantage(world, tables, n, t) });
    }
    // law imposition (V3 laws/01_education_system ai_impose_chance +10 when the member has No Schools; NAI IMPOSE_LAW_MIN_ENACTMENT_CHANCE 0.2)
    for (const t of led.members) {
      if (t === n || world.politics.law[t * NLG + LAW.EDUCATION] !== 0 || checkImpose(ctx, n, t)) continue;
      const step = world.politics.law[n * NLG + LAW.EDUCATION], ch = imposeChance(world, tables, t, LAW.EDUCATION, step);
      if (ch < IMPOSE.AI_MIN_CHANCE) continue;
      if (issue(ctx, n, 'imposeLaw', { target: nid(tables, t) })) {
        aiReason(ctx, n, 'cabinet', 'bloc_impose_law', { target: { type: 'nation', id: nid(tables, t) }, amount: ch,
          because: [{ factor: 'no_schools', value: 1 }, { factor: 'enactment_chance', value: ch }] });
        break;
      }
    }
    list.sort((a, b) => b.adv - a.adv || a.t - b.t);
    for (const { t, s, adv } of list) {
      if (issue(ctx, n, 'inviteToBloc', { target: nid(tables, t) })) {
        aiReason(ctx, n, 'cabinet', 'bloc_invite', { target: { type: 'nation', id: nid(tables, t) }, amount: s.score,
          because: [{ factor: 'leverage_advantage', value: adv }, { factor: 'accept_score', value: s.score }] });
      }
    }
    return units;
  }
  if (!mine) {
    let best = null;
    for (let L = 0; L < nN; L++) {
      units++;
      if (L === n || !(ai.isAI[L] || people.isHuman(world, L)) || !blocLed(D, L) || checkAsk(ctx, n, L)) continue;
      const a = askScore(world, tables, L, n), i = inviteScore(world, tables, L, n);
      if ((a.score >= BLOC.ACCEPT || people.isHuman(world, L)) && i.score >= BLOC.ACCEPT && (!best || i.score > best.i.score)) best = { L, a, i };
    }
    if (best && issue(ctx, n, 'askToJoin', { leader: nid(tables, best.L) })) {
      aiReason(ctx, n, 'cabinet', 'bloc_ask', { target: { type: 'nation', id: nid(tables, best.L) }, amount: best.i.score,
        because: [{ factor: 'own_accept_score', value: best.i.score }, { factor: 'leader_accept_score', value: best.a.score }] });
    }
  }
  return units;
}
