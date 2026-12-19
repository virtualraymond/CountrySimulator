// Politics commands (specs/P5-politics.md s.12; R9 / R10: chooseCard, answerAgreement and setHuman are dropped:
// cards are answered with event_choose, the player is world.setup.player). Commands set orders only; payments they
// imply are queued and paid by the stage at the next month end. Reject -> alert 'command-rejected' with a code.

import * as people from '../people.js';
import { legitimacy } from './elections.js';
import { G, NG, NLG, L, SQ, REF, CAMPAIGN, DIPLO } from './consts.js';
import { lawInfo, lawGroupOf, stepOfId, retryWeek, delayRetry, campaignOpen, enact, addMemory, addUnrest } from './laws.js';
import { odds, newCampaign, cabinetVotes } from './campaigns.js';
import { composeOut } from './unrest.js';
import { movementById, setAction } from './movements.js';
import { checkForm, checkInvite, checkAsk, checkLeave, checkAdopt, formBloc, invite, askToJoin, leaveBloc, adoptPrinciple, checkChange, changePrinciple } from './blocs.js';
import { principleMethods } from '../research/automethods.js';
import { checkImpose, impose, imposeOf, answer as answerImpose, canEnact, interference } from './imposition.js';
import { checkPropose, answerProposal, cancelAgreement, retaliate, truce, KINDS, checkClaim, addClaim, checkEmbassy, openEmbassy, endEmbassy } from './diplomacy.js';

function reject(ctx, cmd, code) { ctx.alert({ kind: 'command-rejected', command: cmd.kind, code }); }
function nationOf(ctx, cmd) {
  const n = ctx.tables.nations.index.get(cmd.nation);
  if (n === undefined) { reject(ctx, cmd, 'unknown_nation'); return -1; }
  if (!ctx.world.politics) { reject(ctx, cmd, 'politics'); return -1; }
  return n;
}
/** lawArgs(ctx, cmd) -> { lg, step } or null (rejected 'unknown_law'). */
function lawArgs(ctx, cmd) {
  const info = lawInfo(ctx.tables), a = cmd.args ?? {};
  const lg = lawGroupOf(a.lawGroup ?? a.step);
  const step = lg >= 0 ? stepOfId(info, lg, a.step) : -1;
  if (lg < 0 || step < 0) { reject(ctx, cmd, 'unknown_law'); return null; }
  return { lg, step };
}
const groupOf = (id) => (typeof id === 'number' ? id : G.indexOf(id));

function movementAct(ctx, cmd, kind) {
  const n = nationOf(ctx, cmd); if (n < 0) return;
  const code = setAction(ctx, n, movementById(ctx.world, cmd.args?.movement), kind);
  if (code) reject(ctx, cmd, code);
}

import { reform } from './elections.js';
export const COMMANDS = {
  reform_government(ctx,cmd) {
    const n = nationOf(ctx,cmd);
    if (n>=0 && cmd.args?.mask && !cmd.args.confirmed && legitimacy(ctx.world.politics,n,cmd.args.mask)<25)
      return reject(ctx,cmd,'confirm_illegitimate');
    if (n >= 0 && !reform(ctx,n,cmd.args?.mask)) reject(ctx,cmd,'invalid_coalition');
  },
  /** debug_political_events { off } (debug, Politics screen; Raymond, 18 Dec 2026): off = no political events, defiant
   *  actions or revolutions in any nation (stages/politics.js), no money events (progress/events.js), no harvest cards
   *  and no tariff-war card. Turning them off also ends the strikes and event
   *  modifiers running now (every P.mods entry comes from events or revolution) and applies that at once. */
  debug_political_events(ctx, cmd) {
    const P = ctx.world.politics;
    if (!P) return reject(ctx, cmd, 'no_politics');
    P.eventsOff = cmd.args?.off === true ? 1 : 0;
    if (P.eventsOff) {
      P.strikes = []; P.mods = [];
      composeOut(ctx.world, ctx.tables);
    }
  },

  /** press_claim { state }: a claim on a neighbour's state, judged at the next month end (Phase 10, diplomacy.runClaims). */
  press_claim(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const a = cmd.args ?? {}, s = typeof a.state === 'number' ? a.state : ctx.tables.states.index.get(a.state);
    const code = checkClaim(ctx, n, s ?? -1);
    if (code) return reject(ctx, cmd, code);
    addClaim(ctx, n, s);
  },

  /** movement_bolster / movement_suppress { movement } and movement_cancel_action { movement }: Authority-paid action on a political
   *  movement (movements.js setAction; refusals: not_found, busy, free_speech, authority). Player and AI use these same handlers. */
  movement_bolster(ctx, cmd) { movementAct(ctx, cmd, 'bolster'); },
  movement_suppress(ctx, cmd) { movementAct(ctx, cmd, 'suppress'); },
  movement_cancel_action(ctx, cmd) { movementAct(ctx, cmd, 'cancel'); },

  /** startCampaign { lawGroup, step }: any eligible alternative in the group. */
  startCampaign(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const la = lawArgs(ctx, cmd); if (!la) return;
    const { world, tables } = ctx, P = world.politics, { lg, step } = la, i = n * NLG + lg, cur = P.law[i];
    if (P.campaign[n]) return reject(ctx, cmd, 'busy');
    if (interference(world, n) === 'start') return reject(ctx, cmd, 'foreign_interference');   // V3 foreign_legislative_interference
    if (retryWeek(world, tables, n, lg, step) > world.week) return reject(ctx, cmd, 'locked');
    if (step === cur) return reject(ctx, cmd, 'already_active');
    const eligibility=campaignOpen(ctx,people,n,lg,step);
    if (!eligibility.ok) return reject(ctx,cmd,eligibility.code==='movement_required' ? eligibility.code : 'gate');
    const c = newCampaign(world, n, lg, step);
    const o = odds(world, tables, n, lg, step, c);
    ctx.reason({ kind: 'law', actor: { type: 'nation', id: cmd.nation }, act: 'campaign',
      target: { type: 'law', id: lawInfo(tables).ids[lawInfo(tables).rowOf[lg][step]] }, amount: o.W,
      because: [{ factor: 'support', value: o.S }, { factor: 'pass', value: o.pass }, { factor: 'stall', value: o.stall }, { factor: 'win', value: o.win }] });
  },

  /** cancelCampaign {}: spent money is gone; after a checkpoint the proposal is locked CAMPAIGN.COOLDOWN weeks (V3). */
  cancelCampaign(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const P = ctx.world.politics, c = P.campaign[n];
    if (!c) return reject(ctx, cmd, 'none');
    if (interference(ctx.world, n) === 'cancel') return reject(ctx, cmd, 'foreign_interference');   // V3 foreign_legislative_interference_enactment
    if (c.checks > 0) delayRetry(ctx, n, c);
    P.campaign[n] = null;
  },

  /** concede { group, lawGroup, step }: once per campaign; that group's opposition x 0.5; a promise for 520 weeks. */
  concede(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const { world, tables } = ctx, P = world.politics, c = P.campaign[n];
    if (!c) return reject(ctx, cmd, 'no_campaign');
    if (c.conceded.length) return reject(ctx, cmd, 'used');
    const g = groupOf(cmd.args?.group);
    const st = cabinetVotes(world, tables, n, c.lg, c.target);
    if (g < 0 || !(st[g] < 0)) return reject(ctx, cmd, 'not_opponent');
    const la = lawArgs(ctx, cmd); if (!la) return;
    c.conceded.push(g);
    P.promises.push({ nation: n, group: g, lg: la.lg, step: la.step, made: world.week, by: world.week + CAMPAIGN.PROMISE_WEEKS });
    if (g === SQ) P.boycott[n] = 0;
  },

  /** patronage { group }: queued 10 x c (TREASURY -> OWNERS); opponent's weight 0; Reform -2 for 104; Free press: unrest +2. */
  patronage(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const { world, tables } = ctx, P = world.politics, c = P.campaign[n], week = world.week;
    if (!c) return reject(ctx, cmd, 'no_campaign');
    const g = groupOf(cmd.args?.group);
    const st = cabinetVotes(world, tables, n, c.lg, c.target);
    if (g < 0 || !(st[g] < 0)) return reject(ctx, cmd, 'not_opponent');
    c.patron.push(g);
    const cost = CAMPAIGN.COST * P.weekOutput[n] * P.campaignCostMult[n];
    P.queue.push({ kind: 'patron', nation: n, amount: CAMPAIGN.PATRON_MULT * cost, weeks: 1 });
    addMemory(P, n, REF, CAMPAIGN.PATRON_REF, CAMPAIGN.PATRON_WEEKS, week, 'patronage');
    if (P.law[n * NLG + L.PRESS] === 2) {
      for (let s = 0; s < world.dims.nStates; s++) if (world.states.nation[s] === n) addUnrest(P, s, CAMPAIGN.PATRON_UNREST);
    }
  },

  /** decree { lawGroup, step }: only from an L03 C / L07 C card, which apply their step themselves (R9). */
  decree(ctx, cmd) { reject(ctx, cmd, 'no_card'); },

  /** proposeAgreement { to, kind }: treaty | pact | guarantee | alliance. */
  proposeAgreement(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const m = ctx.tables.nations.index.get(cmd.args?.to), kind = cmd.args?.kind;
    if (m === undefined || m === n || !KINDS.includes(kind)) return reject(ctx, cmd, 'bad_args');
    const code = checkPropose(ctx, n, m, kind);
    if (code) return reject(ctx, cmd, code);
    answerProposal(ctx, n, m, kind);
  },

  /** formBloc: found a Trade League (Power Bloc, V3 power_bloc_identities). Rejects: decentralized, in_bloc, minor (GDP not above the average), cooldown (24 months). */
  formBloc(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const code = checkForm(ctx, n);
    if (code) return reject(ctx, cmd, code);
    formBloc(ctx, n);
  },

  /** inviteToBloc { target }: the leader invites a nation; it answers at once by inviteScore. Rejects: see checkInvite. */
  inviteToBloc(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const t = ctx.tables.nations.index.get(cmd.args?.target);
    if (t === undefined) return reject(ctx, cmd, 'bad_args');
    const code = checkInvite(ctx, n, t);
    if (code) return reject(ctx, cmd, code);
    invite(ctx, n, t);
  },

  /** imposeLaw { target }: the bloc's leader demands its Education System law of a member (V3 can_impose; politics/imposition.js). Rejects: see checkImpose. */
  imposeLaw(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const t = ctx.tables.nations.index.get(cmd.args?.target);
    if (t === undefined) return reject(ctx, cmd, 'bad_args');
    const code = checkImpose(ctx, n, t);
    if (code) return reject(ctx, cmd, code);
    impose(ctx, n, t);
  },

  /** imposeAnswer { choice: 'enact' | 'refuse' }: the open demand's buttons (V3 button_implement_law_imposition / button_refuse_law_imposition). */
  imposeAnswer(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const x = imposeOf(ctx.world, n), ch = cmd.args?.choice;
    if (!x || x.stage !== 'open') return reject(ctx, cmd, 'none');
    if (ch !== 'enact' && ch !== 'refuse') return reject(ctx, cmd, 'bad_args');
    if (ch === 'enact') { const why = canEnact(ctx, x); if (why) return reject(ctx, cmd, why); }
    answerImpose(ctx, x, ch);
  },

  /** askToJoin { leader }: ask a bloc leader for a place; it answers at once by askScore. Rejects: see checkAsk. */
  askToJoin(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const L = ctx.tables.nations.index.get(cmd.args?.leader);
    if (L === undefined) return reject(ctx, cmd, 'bad_args');
    const code = checkAsk(ctx, n, L);
    if (code) return reject(ctx, cmd, code);
    askToJoin(ctx, n, L);
  },

  /** adoptPrinciple { group }: the bloc's leader buys the group's next level with a mandate (V3 principles; the free formation pick costs none). Rejects: see checkAdopt. */
  adoptPrinciple(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const group = cmd.args?.group;
    if (typeof group !== 'string') return reject(ctx, cmd, 'bad_args');
    const code = checkAdopt(ctx, n, group);
    if (code) return reject(ctx, cmd, code);
    adoptPrinciple(ctx, n, group);
    principleMethods(ctx);   // a principle method (Transport 3 trains, Food standardization 3 canning) takes its place now; month ends catch leaving and disbanding
  },

  /** changePrinciple { group, into? }: the bloc's leader removes a held group, or swaps it for `into` at level 1, for a mandate (V3). Rejects: see checkChange. */
  changePrinciple(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const group = cmd.args?.group, into = cmd.args?.into ?? null;
    if (typeof group !== 'string' || (into !== null && typeof into !== 'string')) return reject(ctx, cmd, 'bad_args');
    const code = checkChange(ctx, n, group, into);
    if (code) return reject(ctx, cmd, code);
    changePrinciple(ctx, n, group, into);
    principleMethods(ctx);
  },

  /** leaveBloc: leave the Power Bloc (the leader leaving disbands it). Rejects: not_member, cooldown (joined under 6 months ago), leverage (the leader's advantage over you is over 30). */
  leaveBloc(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const code = checkLeave(ctx, n);
    if (code) return reject(ctx, cmd, code);
    leaveBloc(ctx, n);
  },

  /** improveRelations { to }: V3 Improve relations, a one-sided embassy a -> to (core/politics/diplomacy.js runEmbassies). Rejects:
   *  self, decentralized, exists, relations (already 50+), goodwill (cap reached), war (tariff war), embargo. */
  improveRelations(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const m = ctx.tables.nations.index.get(cmd.args?.to);
    if (m === undefined) return reject(ctx, cmd, 'bad_args');
    const code = checkEmbassy(ctx, n, m);
    if (code) return reject(ctx, cmd, code);
    openEmbassy(ctx, n, m);
  },

  /** recallEmbassy { to }: ends the embassy; the goodwill earned stays. */
  recallEmbassy(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const m = ctx.tables.nations.index.get(cmd.args?.to);
    if (m === undefined || m === n) return reject(ctx, cmd, 'bad_args');
    if (!ctx.world.diplo.embassy[n * ctx.world.dims.nNations + m]) return reject(ctx, cmd, 'none');
    endEmbassy(ctx, n, m, 'recalled');
  },

  /** cancelAgreement { to, kind }: either side. */
  cancelAgreement(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const { world } = ctx, D = world.diplo, nN = world.dims.nNations;
    const m = ctx.tables.nations.index.get(cmd.args?.to), kind = cmd.args?.kind;
    if (m === undefined || m === n || !KINDS.includes(kind)) return reject(ctx, cmd, 'bad_args');
    const i = n * nN + m;
    const has = kind === 'guarantee' ? D.ally[i] === 1 || D.ally[m * nN + n] === 1 : kind === 'alliance' ? D.ally[i] === 2
      : D.agree[i] === ['treaty', 'pact'].indexOf(kind) + 1;
    if (!has) return reject(ctx, cmd, 'none');
    if (kind === 'guarantee' && D.ally[i] !== 1) cancelAgreement(ctx, m, n, kind);
    else cancelAgreement(ctx, n, m, kind);
  },

  /** retaliate { with, good? } during a tariff war. */
  retaliate(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const m = ctx.tables.nations.index.get(cmd.args?.with);
    const war = m !== undefined && ctx.world.diplo.wars.some((w) => (w.a === n && w.b === m) || (w.a === m && w.b === n));
    if (!war) return reject(ctx, cmd, 'no_war');
    const g = cmd.args?.good != null ? ctx.tables.goods.index.get(cmd.args.good) ?? -1 : -1;
    retaliate(ctx, n, m, g);
  },

  /** truce { with }: accepted by an AI nation when relations >= -40 (a human partner: accepted as issued). */
  truce(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const { world } = ctx, m = ctx.tables.nations.index.get(cmd.args?.with);
    const war = m !== undefined && world.diplo.wars.some((w) => (w.a === n && w.b === m) || (w.a === m && w.b === n));
    if (!war) return reject(ctx, cmd, 'no_war');
    if (!people.isHuman(world, m) && world.diplo.rel[n * world.dims.nNations + m] < DIPLO.TRUCE_REL) return reject(ctx, cmd, 'relations');
    truce(ctx, n, m);
  },

  /** set_law { lawGroup, step } (scenario / debug): enacts at once, no campaign, no lock. */
  set_law(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const la = lawArgs(ctx, cmd); if (!la) return;
    enact(ctx, n, la.lg, la.step, 'set');
  },
};
