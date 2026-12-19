// Event card store (specs/INDEX.md R9; P6-paths s.8 steps 1, 2 and 5). Written in wave 0, owned by P6-paths afterwards.
// One store for every package's cards: P5-budget's M09 crisis / default cards, P5-politics' law and agreement cards,
// P6-paths' events. Owners keep their triggers and effects; they open cards with openCard and register what each
// choice does with registerEvent at module import (functions are never saved: the saved card is plain data and the
// handler is found again by its event id after a load).
//
// world.events (saved; P6-paths adds hold / last / stage / endHold / goldRing of its own):
//   cards     [] { id, event, kind, unit, nation, week, due, stage, choice: -1 }  open cards, oldest first
//   nextId    next card id
//   cardsYear I16 nN   'event'-kind cards opened this calendar year per nation (6-a-year cap)
//   capYear   the calendar year cardsYear counts
//   timers    [] { week, nation, kind, args }  commands run at a later week (e.g. hand the bank rate back)
//
// Rules: a card is answered by the command event_choose {card, choice} (or {event, choice}) at stage 0 and applied at
// the next cards step (weekly, from the progress stage); unanswered at `due` (opened + 4 weeks) the default applies:
// the first choice whose `needs` holds (reason act 'default'). Nations that are not the human player get the default
// at once until P7 (world.ai) answers for them. The 7th+ 'event'-kind card of a nation in a calendar year is applied
// at once with the default and goes to the Gazette (alert 'gazette' instead of 'event-card'); 'situation' and other
// kinds are exempt. An apply only issues existing commands or calls ledgered functions; it never writes cash or stock.

// people.isHuman, inlined (no import cycle with core/state.js, which calls initCards)
const isHuman = (world, n) => n === world.setup?.player;

export const CARD_WEEKS = 4;          // a card waits 4 weeks for an answer
export const CARDS_YEAR_CAP = 6;      // event-kind cards a nation sees per calendar year

const REGISTRY = new Map();           // event id -> { choices: [{ id, needs?(ctx, n, card) }], apply(ctx, card, choiceId) }

/**
 * registerEvent(event, { choices, apply }): choices = [{ id: 'A' | 'B' | ..., needs?(ctx, nation, card) -> bool }] in
 * default order (the first available one is the default); apply(ctx, card, choiceId) carries the choice out.
 */
export function registerEvent(event, { choices, apply, stale }) {
  if (!Array.isArray(choices) || !choices.length) throw new Error(`registerEvent ${event}: needs choices`);
  if (typeof apply !== 'function') throw new Error(`registerEvent ${event}: needs apply`);
  REGISTRY.set(event, { choices, apply, stale });
}

/** eventHandler(event) -> the registered { choices, apply } or undefined. */
export const eventHandler = (event) => REGISTRY.get(event);

/** initCards(world): world.events with an empty store (createWorld). */
export function initCards(world) {
  world.events ??= {};
  const E = world.events;
  E.cards = [];
  E.nextId = 1;
  E.cardsYear = new Int16Array(world.dims.nNations);
  E.capYear = world.startYear;
  E.timers = [];
}

const yearOf = (ctx) => ctx.date?.year ?? (ctx.world.startYear + Math.floor(ctx.world.week / 52));

function rollYear(ctx) {
  const E = ctx.world.events, y = yearOf(ctx);
  if (E.capYear !== y) { E.cardsYear.fill(0); E.capYear = y; }
}

const nationId = (ctx, n) => ctx.tables.nations.rows[n]?.id ?? n;

/** available(ctx, card, choiceId) -> the choice exists for the card's event and its `needs` holds. */
export function available(ctx, card, choiceId) {
  const h = REGISTRY.get(card.event);
  const c = h?.choices.find((x) => x.id === choiceId);
  return !!c && (!c.needs || !!c.needs(ctx, card.nation, card));
}

/**
 * offeredChoices(ctx, card) -> ids of the choices the card can take now (registered, `needs` holding), or null when the
 * event has no handler. Read-only (night 3: the card UI locks table options that core does not offer, e.g. H01 B and C).
 */
export function offeredChoices(ctx, card) {
  const h = REGISTRY.get(card.event);
  if (!h) return null;
  return h.choices.filter((c) => { try { return !c.needs || !!c.needs(ctx, card.nation, card); } catch { return false; } }).map((c) => c.id);
}

/** defaultChoice(ctx, card) -> id of the first available choice, or null. */
export function defaultChoice(ctx, card) {
  const h = REGISTRY.get(card.event);
  if (!h) return null;
  for (const c of h.choices) if (!c.needs || c.needs(ctx, card.nation, card)) return c.id;
  return null;
}

function applyCard(ctx, card, choiceId, act) {
  const h = REGISTRY.get(card.event);
  if (h && choiceId != null) h.apply(ctx, card, choiceId);
  ctx.reason({ kind: 'event', actor: { type: 'nation', id: nationId(ctx, card.nation) }, act,
    target: { type: 'event', id: card.event }, amount: card.id, because: [{ factor: 'choice', value: choiceId }] });
}

/**
 * openCard(ctx, { event, nation, unit = nation, kind = 'event', stage = 1, due?, choices?, apply? }) -> card or null.
 * choices / apply, when given, register the event's handler (same as registerEvent). Non-human nations (no P7 yet)
 * and a nation past the yearly cap ('event' kind) get the default at once (returns null: no card stays open).
 */
export function openCard(ctx, { event, nation, unit = nation, kind = 'event', stage = 1, due, choices, apply }) {
  const { world } = ctx, E = world.events;
  if (choices || apply) registerEvent(event, { choices, apply });
  if (!REGISTRY.has(event)) throw new Error(`openCard: event "${event}" has no registered handler`);
  rollYear(ctx);
  const card = { id: E.nextId++, event, kind, unit, nation, week: world.week, due: due ?? world.week + CARD_WEEKS,
    stage, choice: -1 };
  const capped = kind === 'event' && E.cardsYear[nation] >= CARDS_YEAR_CAP;
  if (kind === 'event') E.cardsYear[nation] += 1;
  if (capped) {
    ctx.alert({ kind: 'gazette', event, nation: nationId(ctx, nation), card: card.id });
    applyCard(ctx, card, defaultChoice(ctx, card), 'auto');
    return null;
  }
  if (!isHuman(world, nation) && !world.ai) {             // AI nation before P7: default at once
    applyCard(ctx, card, defaultChoice(ctx, card), 'auto');
    return null;
  }
  E.cards.push(card);
  ctx.alert({ kind: 'event-card', event, nation: nationId(ctx, nation), unit, card: card.id });
  return card;
}

/** addTimer(world, { week, nation, kind, args }): run the command { kind, nation, args } at the start of the cards step of `week`. */
export function addTimer(world, t) {
  world.events.timers.push({ week: t.week, nation: t.nation, kind: t.kind, args: t.args ?? {} });
}

/**
 * runCards(ctx): steps 1 and 2 of P6-paths s.8. 1. timers due (week >= timer.week), in the order added: the command
 * through ctx.handlers (the game's own handlers, so their checks run). 2. cards answered (choice set by event_choose)
 * or overdue (week >= due: default, act 'default'): apply, remove. Called weekly from the progress stage.
 */
export function runCards(ctx) {
  const { world } = ctx, E = world.events;
  if (!E?.cards) return;
  rollYear(ctx);
  if (E.timers.length) {
    const due = E.timers.filter((t) => world.week >= t.week);
    E.timers = E.timers.filter((t) => world.week < t.week);
    for (const t of due) {
      const h = ctx.handlers?.[t.kind];
      const nid = typeof t.nation === 'number' ? nationId(ctx, t.nation) : t.nation;
      if (h) h(ctx, { kind: t.kind, nation: nid, args: t.args, seq: -1, src: 'timer' });
      else ctx.alert({ kind: 'command-unknown', command: t.kind });
    }
  }
  if (!E.cards.length) return;
  const keep = [];
  for (const card of E.cards) {
    if (REGISTRY.get(card.event)?.stale?.(ctx, card)) continue;    // its enactment ended: dropped without effect
    if (card.choice !== -1 && available(ctx, card, card.choice)) applyCard(ctx, card, card.choice, 'choose');
    else if (world.week >= card.due) applyCard(ctx, card, defaultChoice(ctx, card), 'default');
    else keep.push(card);
  }
  E.cards = keep;
}

export const COMMANDS = {
  /** event_choose { card, choice } or { event, choice }: answer an open card of the nation (applied at the cards step). */
  event_choose(ctx, cmd) {
    const { world, tables } = ctx;
    const reject = (code) => ctx.alert({ kind: 'command-rejected', command: cmd.kind, code });
    const n = tables.nations.index.get(cmd.nation);
    if (n === undefined) return reject('unknown_nation');
    const { card: id, event, choice } = cmd.args ?? {};
    const card = (world.events?.cards ?? []).find((c) => c.nation === n && (id != null ? c.id === id : c.event === event));
    if (!card) return reject('no_card');
    if (!available(ctx, card, choice)) return reject('unavailable');
    card.choice = choice;
  },
};
