// Law imposition in a Power Bloc, as Victoria 3 (design/unrest-diplomacy.md "Power Blocs are V3's Trade League"; numbers: consts.js IMPOSE).
// V3 laws/01_education_system can_impose: is_in_same_power_bloc and modifier:country_can_impose_same_lawgroup_education_system_in_power_bloc_bool (the
// Advanced research principle's leader_modifier, every level) and has_law = scope:law: the bloc's leader demands its own Education System law of a member.
// on_impose_law: the target gets impose_law_cooldown (365 days) and the popup law_imposition_events.1: enact now (+10% Success, agreeable_to_imposition;
// a law being enacted is cancelled first), defer (default), or refuse (relations -30, cohesion -5). Enact or defer opens je_law_imposition: while it runs
// the target can't be sent another demand; before it enacts, the target can start no law (foreign_legislative_interference); once it has started the
// imposed law it can't cancel an enactment (foreign_legislative_interference_enactment). Its buttons: implement (cancel any other enactment, start this one)
// or refuse (cancel it if running, relations -50, cohesion -10). The law in force: relations +20. The leader losing the right (has_law_imposition_rights):
// the entry ends and the imposed enactment is cancelled. V3 decaying +10 on success. Political lobbies and AI attitudes have no system here (Raymond,
// 19 Dec 2026: left out). AI leaders demand only of members with No Schools (ai_impose_chance +10) whose enactment chance is 20% or more.
//
// State (world.diplo, saved): impose [{ leader, target, lg, step, start, stage: 'ask' | 'open', enacted: 0 | 1 }], imposeCool [{ nation, until }].

import { L, NLG, IMPOSE, clamp } from './consts.js';
import { blocOf } from './blocs.js';
import { fx } from './principles.js';
import { lawOpen, retryWeek, delayRetry, lawInfo } from './laws.js';
import { odds, newCampaign } from './campaigns.js';
import { registerEvent, openCard } from '../events/cards.js';
import * as people from '../people.js';

const EDU = L.EDUCATION;
const nid = (tables, n) => tables.nations.rows[n]?.id ?? n;
const lists = (D) => { D.impose ??= []; D.imposeCool ??= []; return D; };

/** imposeOf(world, t) -> the demand on nation t (asked or open), or null. */
export const imposeOf = (world, t) => (world.diplo?.impose ?? []).find((x) => x.target === t) ?? null;

/** coolUntil(world, t) -> the week until which t can't be sent a demand (impose_law_cooldown), or -1. */
export const coolUntil = (world, t) => (world.diplo?.imposeCool ?? []).find((x) => x.nation === t)?.until ?? -1;

/** chance(world, tables, n, lg, step) -> V3 enactment_chance_for_law: the chance a checkpoint moves the law on (pass + advance), before any enactment modifier. */
export function chance(world, tables, n, lg, step) {
  const o = odds(world, tables, n, lg, step, null);
  return o.pass + o.adv;
}

/** rights(ctx, Ld, t, step) -> null or why Ld may not demand law step of t (V3 can_impose / has_law_imposition_rights). */
export function rights(ctx, Ld, t, step) {
  const { world } = ctx, D = world.diplo;
  if (Ld === t) return 'self';
  const b = D?.blocs ? blocOf(D, t) : null;
  if (!b || b.leader !== Ld || D.union?.[t] !== Ld) return 'not_leader';              // is_in_same_power_bloc (an active bloc) and leads it
  if (!(fx(world, Ld, 'imposeEdu') > 0)) return 'principle';                         // leader_modifier of Advanced research
  if (world.politics.law[Ld * NLG + EDU] !== step) return 'leader_law';               // has_law = scope:law
  return null;
}

/** checkImpose(ctx, Ld, t) -> null or why Ld may not demand its Education System law of t now: self, not_leader, principle, same_law, pending, cooldown, gate. */
export function checkImpose(ctx, Ld, t) {
  const { world } = ctx, P = world.politics, step = P.law[Ld * NLG + EDU];
  const r = rights(ctx, Ld, t, step);
  if (r) return r;
  if (P.law[t * NLG + EDU] === step) return 'same_law';
  if (imposeOf(world, t)) return 'pending';                                          // je_law_imposition: impose_law_cooldown while it runs
  if (coolUntil(world, t) > world.week) return 'cooldown';
  if (!lawOpen(ctx, people, t, EDU, step).ok) return 'gate';
  return null;
}

/** interference(world, n) -> 'start' (no law may be started), 'cancel' (no enactment may be cancelled) or null (foreign_legislative_interference(_enactment)). */
export function interference(world, n) {
  const x = imposeOf(world, n);
  if (!x || x.stage !== 'open') return null;
  return x.enacted ? 'cancel' : 'start';
}

const enactingIt = (world, x) => { const c = world.politics.campaign[x.target]; return !!c && c.lg === x.lg && c.target === x.step; };
const locked = (ctx, x) => retryWeek(ctx.world, ctx.tables, x.target, x.lg, x.step) > ctx.world.week;
/** canEnact(ctx, x) -> null or why the target can't start the imposed law now: enacting (already), locked (LAW_ENACTMENT_COOLDOWN_DAYS), gate. */
export function canEnact(ctx, x) {
  if (enactingIt(ctx.world, x)) return 'enacting';
  if (locked(ctx, x)) return 'locked';
  if (!lawOpen(ctx, people, x.target, x.lg, x.step).ok) return 'gate';
  return null;
}

function bump(ctx, x, rel, coh, act) {
  const { world, tables } = ctx, D = world.diplo, nN = world.dims.nNations, a = x.target, b = x.leader;
  if (rel) D.rel[a * nN + b] = D.rel[b * nN + a] = clamp(D.rel[a * nN + b] + rel, -100, 100);
  const bloc = coh ? D.blocs.find((k) => k.leader === b) : null;
  if (bloc) bloc.cohesion = clamp(bloc.cohesion + coh, 0, 100);
  const law = lawInfo(tables).ids[lawInfo(tables).rowOf[x.lg][x.step]];
  ctx.reason({ kind: 'diplo', actor: { type: 'nation', id: nid(tables, a) }, act, target: { type: 'nation', id: nid(tables, b) }, amount: rel,
    because: [{ factor: 'law', value: law }, { factor: 'relations', value: rel }, { factor: 'cohesion', value: coh }] });
  const ids = { target: nid(tables, a), leader: nid(tables, b), law, lawName: tables.laws?.rows?.[tables.laws.index?.get(law)]?.name ?? law, rel, coh };
  ctx.alert({ kind: 'bloc', nation: ids.target, with: ids.leader, act, ...ids });
  ctx.alert({ kind: 'bloc', nation: ids.leader, with: ids.target, act, ...ids });
}

const drop = (world, x) => { world.diplo.impose = world.diplo.impose.filter((y) => y !== x); };

/** startImposed(ctx, x): implement: cancel any other enactment (a checkpoint passed locks it, as cancelCampaign), start the law with agreeable_to_imposition. */
function startImposed(ctx, x) {
  const { world } = ctx, P = world.politics, c = P.campaign[x.target];
  if (c) { if (c.checks > 0) delayRetry(ctx, x.target, c); P.campaign[x.target] = null; }
  const nc = newCampaign(world, x.target, x.lg, x.step);
  nc.imposed = true;
  nc.mods.push({ name: 'agreeable_to_imposition', success: IMPOSE.SUCCESS });
  x.stage = 'open'; x.enacted = 1;
}

/** answer(ctx, x, choice): the target's answer. Popup ('ask'): enact | enact_cancel | defer | refuse. Open entry: enact | refuse. */
export function answer(ctx, x, choice) {
  const { world } = ctx, D = lists(world.diplo);
  if (!D.impose.includes(x)) return;
  const ask = x.stage === 'ask';
  if (ask && choice !== 'refuse') D.imposeCool = D.imposeCool.filter((k) => k.nation !== x.target);   // the entry replaces the cooldown while it runs
  if (choice === 'enact' || choice === 'enact_cancel') { startImposed(ctx, x); bump(ctx, x, 0, 0, 'impose_enact'); return; }
  if (choice === 'defer') { x.stage = 'open'; x.enacted = 0; bump(ctx, x, 0, 0, 'impose_defer'); return; }
  if (choice === 'refuse') {
    if (!ask && enactingIt(world, x)) world.politics.campaign[x.target] = null;
    drop(world, x);
    bump(ctx, x, ask ? IMPOSE.REFUSE_REL : IMPOSE.LATER_REL, ask ? IMPOSE.REFUSE_COH : IMPOSE.LATER_COH, 'impose_refused');
  }
}

/** askOptions(ctx, x) -> { enact, enact_cancel, defer, refuse }: which popup options are open (V3 option triggers). */
export function askOptions(ctx, x) {
  const busy = !!ctx.world.politics.campaign[x.target], ok = !canEnact(ctx, x);
  return { enact: ok && !busy, enact_cancel: ok && busy, defer: true, refuse: true };
}

const steps = (v, list) => list.reduce((t, s) => t + (v > s ? 1 : 0), 0);

/** aiAsk(ctx, x) -> { choice, weights }: an AI target's answer to the popup by V3's ai_chance (relations stand in for nothing: they are V3's own trigger). */
export function aiAsk(ctx, x, r = ctx.rng.stream('politics')) {
  const { world, tables } = ctx, P = world.politics, nN = world.dims.nNations, t = x.target, o = askOptions(ctx, x);
  const ch = chance(world, tables, t, x.lg, x.step), c = P.campaign[t];
  const cur = c && typeof c.lg === 'number' ? chance(world, tables, t, c.lg, c.target) : 0;
  const rel = world.diplo.rel[x.leader * nN + t];
  const low = ch < 0.1;
  const w = {
    enact: o.enact ? 10 + 10 * steps(ch, IMPOSE.STEPS) : 0,
    enact_cancel: o.enact_cancel ? Math.max(0, 10 + 10 * steps(ch, IMPOSE.STEPS) - 10 * steps(cur, IMPOSE.STEPS)) : 0,
    defer: Math.max(0, 10 - (c ? 0 : 5)),
    refuse: 1 + (low && rel < IMPOSE.REL_NEUTRAL ? 10 : 0) + (low && rel <= IMPOSE.REL_POOR ? 20 : 0) + (low && rel <= IMPOSE.REL_COLD ? 50 : 0),
  };
  const sum = w.enact + w.enact_cancel + w.defer + w.refuse;
  let roll = r.next() * sum;
  for (const k of ['enact', 'enact_cancel', 'defer', 'refuse']) { roll -= w[k]; if (roll < 0) return { choice: k, weights: w, chance: ch }; }
  return { choice: 'defer', weights: w, chance: ch };
}

/** aiButtons(ctx, x) -> { implement, refuse } percent chances of the entry's buttons for an AI target this month (V3 scripted button ai_chance). */
export function aiButtons(ctx, x) {
  const { world, tables } = ctx, ch = chance(world, tables, x.target, x.lg, x.step), age = world.week - x.start, on = enactingIt(world, x);
  const implement = canEnact(ctx, x) ? 0 : 10 * IMPOSE.BUTTON_STEPS.reduce((t, s, i) => t + (ch > s ? i + 1 : 0), 0);
  const refuse = -25 + (on ? 0 : 15) + 10 * steps(age, IMPOSE.AGE_WEEKS);
  return { implement, refuse, chance: ch };
}

/** impose(ctx, Ld, t): Ld demands its Education System law of t (checkImpose passed): on_impose_law; the player answers on a card, an AI nation at once. */
export function impose(ctx, Ld, t) {
  const { world } = ctx, D = lists(world.diplo), step = world.politics.law[Ld * NLG + EDU];
  D.imposeCool = D.imposeCool.filter((k) => k.nation !== t);
  D.imposeCool.push({ nation: t, until: world.week + IMPOSE.COOLDOWN });
  const x = { leader: Ld, target: t, lg: EDU, step, start: world.week, stage: 'ask', enacted: 0 };
  D.impose.push(x);
  bump(ctx, x, 0, 0, 'impose_demand');
  if (people.isHuman(world, t)) { openCard(ctx, { event: 'BLOC_IMPOSE', nation: t, unit: { from: Ld }, kind: 'diplo' }); return x; }
  const a = aiAsk(ctx, x);
  answer(ctx, x, a.choice);
  return x;
}

/** runImpositions(ctx): month end, after the campaigns: a law in force ends the entry (relations +20); a lost right ends it and cancels the imposed
 *  enactment; an AI target presses the entry's buttons by their V3 chances. */
export function runImpositions(ctx) {
  const { world } = ctx, D = world.diplo;
  if (!D?.impose?.length) return;
  const r = ctx.rng.stream('politics');
  for (const x of [...D.impose]) {
    if (world.politics.law[x.target * NLG + x.lg] === x.step) {
      if (world.politics.impositionUntil) world.politics.impositionUntil[x.target]=world.week+260;
      drop(world, x);
      bump(ctx, x, IMPOSE.DONE_REL, 0, 'impose_done');
      continue;
    }
    if (rights(ctx, x.leader, x.target, x.step)) {
      if (enactingIt(world, x)) world.politics.campaign[x.target] = null;
      drop(world, x); bump(ctx, x, 0, 0, 'impose_ended'); continue;
    }
    if (x.stage !== 'open' || people.isHuman(world, x.target)) continue;
    const b = aiButtons(ctx, x);
    if (b.implement > 0 && r.next() * 100 < b.implement) answer(ctx, x, 'enact');
    else if (b.refuse > 0 && r.next() * 100 < b.refuse) answer(ctx, x, 'refuse');
  }
}

// The player's popup (law_imposition_events.1). Defer is first: V3's default_option, taken when the card lapses.
registerEvent('BLOC_IMPOSE', {
  choices: [{ id: 'defer' }, { id: 'enact', needs: (ctx, n) => { const x = imposeOf(ctx.world, n); return !!x && askOptions(ctx, x).enact; } },
    { id: 'enact_cancel', needs: (ctx, n) => { const x = imposeOf(ctx.world, n); return !!x && askOptions(ctx, x).enact_cancel; } }, { id: 'refuse' }],
  apply(ctx, card, ch) {
    const x = imposeOf(ctx.world, card.nation);
    if (x && x.stage === 'ask' && x.leader === card.unit.from) answer(ctx, x, ch);
  },
  stale: (ctx, card) => { const x = imposeOf(ctx.world, card.nation); return !x || x.stage !== 'ask'; },
});
