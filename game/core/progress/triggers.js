// Event registry, batch 1 (P6-paths spec s.8; events.md s.1, s.4). Per event id: scope, kind, hold, cooldown, the
// trigger `when(ctx, unit)`, an optional end test for situations, and the choices (needs + apply). Only these five
// events fire on Phase 1-3 state now; the rest arrive with their data owners (same engine, same store).
//
// Rule 1 (events.md): an apply only issues existing commands (through the game's handlers, so their checks run) or
// calls ledgered functions (bonds.issue); it never writes cash or stock. A rate choice sets central.manual through
// setBankRate; a 26-week timer hands the rate back to the desk ({ auto: true }) (D19).

import { registerEvent, addTimer } from '../events/cards.js';
import { PHASE, BANKING } from '../finance/banks.js';
import { CARD, tools } from '../finance/centralbank.js';
import { STANDARD } from '../finance/currency.js';
import * as bonds from '../finance/bonds.js';
import { FISCAL, LINE, N_LINE } from '../fiscal/consts.js';

export const RATE_WEEKS = 26;            // a rate choice holds 26 weeks, then the desk takes it back (D19, P)
export const RATE_MAX = 0.10, RATE_MIN = 0.02;
export const DEFAULT_COOLDOWN = Object.freeze({ state: 104, nation: 156 });
/** P5 tools the batch-1 cards offer once P5 lands (boom levy, works programme, relief). False until then. */
export const P5_TOOLS = { boomLevy: false, works: true, relief: true };   // 17 Dec 2026: P5 budget is built (set_works, set_spending relief); no boom levy tool yet
/** M06 B: the works programme can start (budget on, not already running, no forced budget). */
const worksOpen = (ctx, n) => P5_TOOLS.works && !!ctx.world.fiscal && !ctx.world.fiscal.works[n] && !ctx.world.fiscal.forced[n];
/** M06 C: poor relief can rise (budget on, below the Public spending cap, no forced budget). */
const reliefCap = (ctx, n) => FISCAL.CAP[ctx.world.nations.publicSpending?.[n]] ?? FISCAL.CAP[0];
const reliefOpen = (ctx, n) => P5_TOOLS.relief && !!ctx.world.fiscal && !ctx.world.fiscal.forced[n]
  && ctx.world.fiscal.level[n * N_LINE + LINE.RELIEF] < reliefCap(ctx, n) - 1e-9;

const nid = (ctx, n) => ctx.tables.nations.rows[n]?.id ?? n;
const fin = (world) => !!(world.banks && world.central);

/** issue(ctx, n, kind, args): run a game command for nation n now, through ctx.handlers (the game's COMMAND_HANDLERS in
 * runWeek; no import of core/commands here: that module imports this stage, a cycle). */
export function issue(ctx, n, kind, args = {}) {
  const h = ctx.handlers?.[kind];
  if (!h) { ctx.alert({ kind: 'command-unknown', command: kind }); return; }
  h(ctx, { kind, nation: nid(ctx, n), args, seq: -1, src: 'event' });
}

const rateTools = (ctx, n) => fin(ctx.world) && tools(ctx.world, ctx.tables, n).rate;

/** setRate(ctx, n, rate): setBankRate now + timer RATE_WEEKS -> { auto: true }. */
function setRate(ctx, n, rate) {
  issue(ctx, n, 'setBankRate', { rate });
  addTimer(ctx.world, { week: ctx.world.week + RATE_WEEKS, nation: n, kind: 'setBankRate', args: { auto: true } });
}

/** goldDrain(world, n): vault gold fell > 10% over 13 weeks (events.goldRing, refreshed by events.run). */
const goldDrain = (world, n) => world.events.drain?.[n] === 1;

/**
 * REGISTRY: id -> { scope, kind, hold, cooldown, when(ctx, u), because(ctx, u), end?, endWeeks?, choices: [{ id, needs?,
 * apply(ctx, n, unit) }] }. Order = id order (the test model has no events table: this is the trigger order there).
 */
export const REGISTRY = {
  M01: {
    scope: 'nation', kind: 'event', hold: 8, cooldown: 156,
    when: (ctx, n) => fin(ctx.world) && ctx.world.banks.phase[n] === PHASE.OVERHEATING,
    because: (ctx, n) => [{ factor: 'phase', value: 'overheating' }],
    choices: [
      { id: 'A', apply() {} },
      { id: 'B', needs: rateTools, apply: (ctx, n) => setRate(ctx, n, Math.min(RATE_MAX, ctx.world.central.rateTarget[n] + 0.01)) },
      { id: 'C', needs: () => P5_TOOLS.boomLevy, apply() {} },
    ],
  },
  M03: {
    scope: 'nation', kind: 'event', hold: 1, cooldown: 52,
    humanOnly: true,                     // R10 (seam-1): no card for an AI nation (P7's crisis desk plays its crisis cards)
    when: (ctx, n) => {
      const { world } = ctx;
      if (!fin(world)) return false;
      const B = world.banks;
      return B.panic[n] === 1 && B.loss12[n] > 0.5 * B.capital[n] && B.conf[n] < 40 && world.central.card[n] === CARD.NONE;
    },
    because: (ctx, n) => {
      const B = ctx.world.banks;
      return [{ factor: 'loss12', value: B.loss12[n] }, { factor: 'capital', value: B.capital[n] }, { factor: 'conf', value: B.conf[n] }];
    },
    choices: [
      { id: 'A', apply: (ctx, n) => issue(ctx, n, 'crisisCard', { card: 'fail' }) },
      { id: 'B', needs: (ctx, n) => fin(ctx.world) && tools(ctx.world, ctx.tables, n).lolr && ctx.world.banks.capital[n] > 0,
        apply: (ctx, n) => issue(ctx, n, 'crisisCard', { card: 'lend' }) },
      { id: 'C', needs: (ctx, n) => ctx.world.nations.banking?.[n] >= BANKING.CHARTERED,
        apply: (ctx, n) => issue(ctx, n, 'crisisCard', { card: 'bailout' }) },
    ],
  },
  M04: {
    scope: 'nation', kind: 'situation', hold: 1, cooldown: 0,
    humanOnly: true,                     // R10 (seam-1): the situation opens, the card only for the human nation
    when: (ctx, n) => fin(ctx.world) && ctx.world.banks.panic[n] === 1,
    because: (ctx, n) => [{ factor: 'conf', value: ctx.world.banks.conf[n] }, { factor: 'loss12', value: ctx.world.banks.loss12[n] }],
    end: (ctx, n) => fin(ctx.world) && ctx.world.banks.panic[n] === 0 && ctx.world.banks.conf[n] > 20,
    endWeeks: 13,
    choices: [
      { id: 'A', apply() {} },
      { id: 'B', needs: rateTools, apply: (ctx, n) => setRate(ctx, n, Math.max(RATE_MIN, ctx.world.central.rateTarget[n] - 0.02)) },
      { id: 'C', needs: (ctx, n) => ctx.world.nations.standard?.[n] === STANDARD.GOLD,
        apply: (ctx, n) => issue(ctx, n, 'crisisCard', { card: 'suspend_gold' }) },
    ],
  },
  M06: {
    scope: 'nation', kind: 'situation', hold: 13, cooldown: 156,
    when: (ctx, n) => (fin(ctx.world) && ctx.world.banks.phase[n] === PHASE.DEPRESSION) || ctx.world.progress.feed.unemp[n] > 0.07,
    because: (ctx, n) => [{ factor: 'phase', value: ctx.world.banks?.phase?.[n] ?? null }, { factor: 'unemp', value: ctx.world.progress.feed.unemp[n] }],
    end: (ctx, n) => !(fin(ctx.world) && ctx.world.banks.phase[n] === PHASE.DEPRESSION) && ctx.world.progress.feed.unemp[n] < 0.055,
    endWeeks: 13,
    gazetteAlone: true,                  // only A open (no budget, or works on and relief at the cap): the Gazette, not counted in the cap
    choices: [
      { id: 'A', apply() {} },
      { id: 'B', needs: worksOpen, apply: (ctx, n) => issue(ctx, n, 'set_works', { on: true }) },
      { id: 'C', needs: reliefOpen, apply: (ctx, n) => issue(ctx, n, 'set_spending', { line: 'relief', level: reliefCap(ctx, n) }) },
    ],
  },
  M07: {
    scope: 'nation', kind: 'event', hold: 4, cooldown: 156,
    when: (ctx, n) => fin(ctx.world) && ctx.world.nations.standard?.[n] === STANDARD.GOLD && goldDrain(ctx.world, n),
    because: (ctx, n) => [{ factor: 'gold', value: ctx.world.banks.gold[n] }],
    choices: [
      { id: 'A', needs: rateTools, apply: (ctx, n) => setRate(ctx, n, Math.min(RATE_MAX, ctx.world.central.rateTarget[n] + 0.02)) },
      { id: 'B', apply: (ctx, n) => { bonds.issue(ctx, n, { face: 0.10 * ctx.world.banks.deposits[n], kind: '10y', purpose: 'gold' }); } },
      { id: 'C', apply: (ctx, n) => issue(ctx, n, 'suspendGold', {}) },
    ],
  },
};

export const REGISTRY_IDS = Object.freeze(Object.keys(REGISTRY));

// card handlers (core/events/cards.js): the card's nation, the chosen choice's apply
for (const [id, ev] of Object.entries(REGISTRY)) {
  registerEvent(id, {
    choices: ev.choices.map((c) => ({ id: c.id, needs: c.needs })),
    apply(ctx, card, choiceId) {
      const c = ev.choices.find((x) => x.id === choiceId);
      if (c) c.apply(ctx, card.nation, card.unit);
    },
  });
}
