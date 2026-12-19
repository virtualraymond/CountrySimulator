// Events engine (P6-paths spec s.8, events.md s.1 rules 1-7). Step 6 of runProgress, weekly.
//   1-2. timers due, answered and overdue cards: core/events/cards.js runCards (R9 store, owned here).
//   3.   triggers, events in table order (test model: registry order), units in index order:
//        hold = when ? hold + 1 : 0. Fire iff hold === H (once per run-up) and week − last >= cooldown and no open
//        situation of the event on the unit. Fire: last = week; situation -> stage 1; a card (cards.openCard, which
//        alerts 'event-card', applies the 6-a-year cap and the non-human default); reason 'event' / 'fire'.
//   4.   open situations: endHold = end ? endHold + 1 : 0; endHold >= endWeeks -> stage 0, reason 'event' / 'end'.
// No randomness. events.goldRing (13 weeks of vault gold per nation) feeds M07's gold-drain test.

import { runCards, openCard, defaultChoice, eventHandler } from '../events/cards.js';
import { drainAlert } from '../finance/currency.js';
import { REGISTRY, DEFAULT_COOLDOWN } from './triggers.js';
import { nUnits } from './init.js';
import { eventsOff } from '../stages/politics.js';

const RING = 13;
const HOLD_MAX = 32767;
const nid = (ctx, n) => ctx.tables.nations.rows[n]?.id ?? n;

/** goldRing(world): drain[n] = vault gold fell > 10% against 13 weeks ago (P3 gold-drain test); then store this week. */
export function goldRing(world) {
  const E = world.events, B = world.banks;
  if (!E?.goldRing || !B?.gold) return;
  const nN = world.dims.nNations;
  E.drain ??= new Uint8Array(nN);
  const slot = world.week % RING;
  for (let n = 0; n < nN; n++) {
    const i = n * RING + slot, before = E.goldRing[i], now = B.gold[n];
    E.drain[n] = drainAlert(now, before) ? 1 : 0;
    E.goldRing[i] = now;
  }
}

/** fire(ctx, id, ev, e, u): step 3 fire of event id (row e) on unit u. */
// R10 (seam-1): with P7, a nation is AI-run unless it is world.setup.player (a scenario's ai.nations list wins).
const aiRuns = (world, n) => !!world.ai && (Array.isArray(world.ai.override?.nations) ? world.ai.isAI[n] === 1 : n !== world.setup?.player);

function fire(ctx, id, ev, e, u, nU) {
  const { world } = ctx, E = world.events, k = e * nU + u;
  const n = ev.scope === 'state' ? world.states.nation[u] : u;
  if (n < 0) return;
  if (world.politics && eventsOff(world.politics)) return;   // debug_political_events off: no event fires, in any nation
  E.last[k] = world.week;
  if (ev.kind === 'situation') E.stage[k] = 1;
  ctx.reason({ kind: 'event', actor: { type: 'nation', id: nid(ctx, n) }, act: 'fire', target: { type: 'event', id },
    amount: u, because: ev.because ? ev.because(ctx, u) : [] });
  const avail = ev.choices.filter((c) => !c.needs || c.needs(ctx, n));
  if (ev.gazetteAlone && avail.length <= 1) {        // one choice only (M06 before P5): the Gazette, not counted in the cap
    const card = { id: -1, event: id, kind: ev.kind, unit: u, nation: n, week: world.week, due: world.week, stage: 1, choice: -1 };
    const c = defaultChoice(ctx, card);
    if (c != null) eventHandler(id).apply(ctx, card, c);
    ctx.alert({ kind: 'gazette', event: id, nation: nid(ctx, n) });
    ctx.reason({ kind: 'event', actor: { type: 'nation', id: nid(ctx, n) }, act: 'auto', target: { type: 'event', id },
      amount: -1, because: [{ factor: 'choice', value: c }] });
    return;
  }
  if (ev.humanOnly && aiRuns(world, n)) return;   // R10 (seam-1): P7 answers AI nations' crisis cards itself
  openCard(ctx, { event: id, nation: n, unit: u, kind: ev.kind, stage: 1 });
}

/**
 * run(ctx, { fire: true }): steps 1-4. fire false (a game-ending week: losses before events) runs the card store
 * only and leaves holds as they are.
 */
export function run(ctx, { fire: doFire = true } = {}) {
  const { world } = ctx, E = world.events;
  runCards(ctx);                                     // steps 1, 2 (and the cap's calendar year)
  goldRing(world);
  if (!doFire || !E.ids) return;
  const nU = nUnits(world), nS = world.dims.nStates, nN = world.dims.nNations;
  for (let e = 0; e < E.ids.length; e++) {
    const id = E.ids[e], ev = REGISTRY[id];
    if (!ev) continue;                               // no registry entry: never fires (batch 2+)
    const H = Math.max(1, ev.hold ?? 1), cd = ev.cooldown ?? DEFAULT_COOLDOWN[ev.scope];
    const units = ev.scope === 'state' ? nS : nN;
    for (let u = 0; u < units; u++) {
      const k = e * nU + u;
      E.hold[k] = ev.when(ctx, u) ? Math.min(HOLD_MAX, E.hold[k] + 1) : 0;
      if (E.hold[k] === H && world.week - E.last[k] >= cd && E.stage[k] === 0) fire(ctx, id, ev, e, u, nU);
    }
  }
  // step 4: open situations (end test held endWeeks -> closed)
  for (let e = 0; e < E.ids.length; e++) {
    const id = E.ids[e], ev = REGISTRY[id];
    if (!ev || ev.kind !== 'situation') continue;
    const units = ev.scope === 'state' ? nS : nN;
    for (let u = 0; u < units; u++) {
      const k = e * nU + u;
      if (E.stage[k] === 0) continue;
      E.endHold[k] = ev.end && ev.end(ctx, u) ? Math.min(HOLD_MAX, E.endHold[k] + 1) : 0;
      if (E.endHold[k] >= (ev.endWeeks ?? 1)) {
        E.stage[k] = 0; E.endHold[k] = 0;
        const n = ev.scope === 'state' ? world.states.nation[u] : u;
        ctx.reason({ kind: 'event', actor: { type: 'nation', id: nid(ctx, n) }, act: 'end', target: { type: 'event', id },
          amount: u, because: [{ factor: 'end_weeks', value: ev.endWeeks ?? 1 }] });
      }
    }
  }
}
