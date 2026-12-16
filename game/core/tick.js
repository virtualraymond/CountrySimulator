// The weekly tick: a fixed, ordered list of stages (build_plan section 1).
// Stage functions take ctx and change ctx.world in place. Empty until their phase fills them.
// A package fills a stage by putting its code in core/stages/<id>.js and importing it here.

import { createWorld, dateOf } from './state.js';
import { createRng } from './rng.js';
import { LedgerError } from './ledger.js';

const noop = () => {};

// cadence: 'weekly' every week; 'monthly' on the last week of each month (date.monthEnd);
// 'staggered' every week, and the stage itself handles nation i when i % 4 === date.weekOfMonth % 4.
export const STAGES = Object.freeze([
  { id: 'production', cadence: 'weekly', phase: 1, run: noop },    // harvest and production, upkeep
  { id: 'labour', cadence: 'weekly', phase: 4, run: noop },        // wages and hiring
  { id: 'freight', cadence: 'weekly', phase: 2, run: noop },       // freight and trade flows
  { id: 'clearing', cadence: 'weekly', phase: 1, run: noop },      // state market clearing, inputs before outputs
  { id: 'households', cadence: 'weekly', phase: 1, run: noop },    // household buying
  { id: 'finance', cadence: 'weekly', phase: 3, run: noop },       // interest, repayments, defaults, confidence, panics
  { id: 'investment', cadence: 'weekly', phase: 3, run: noop },    // investment and construction
  { id: 'population', cadence: 'monthly', phase: 4, run: noop },
  { id: 'politics', cadence: 'monthly', phase: 5, run: noop },     // politics and laws
  { id: 'ai', cadence: 'staggered', phase: 7, run: noop },         // AI desks
].map(Object.freeze));

// Player and AI commands: { kind, nation, args, seq }. Handlers: kind -> (ctx, cmd) => void.
// Owners add entries here (build, setLaw, setTariff, ...). Unknown kinds become an alert, never a throw.
export const COMMAND_HANDLERS = {};

/** createSim({ tables, tablesHash, seed, startYear }) -> sim = { tables, tablesHash, world, rng, inbox } */
export function createSim({ tables, tablesHash, seed, startYear }) {
  return { tables, tablesHash, world: createWorld(tables, { startYear }), rng: createRng(seed), inbox: [] };
}

/**
 * runWeek(sim, { stages, handlers, ledger }) -> { week, date, reasons, breaks }
 * Order: drain sim.inbox (commands, in arrival order) -> zero flows -> stages in order -> ledger -> week + 1.
 * ledger: from createLedger(); if given and a check breaks, throws LedgerError (week and holder in the message).
 */
export function runWeek(sim, { stages = STAGES, handlers = COMMAND_HANDLERS, ledger = null } = {}) {
  const { world, tables, rng } = sim;
  const date = dateOf(world.week, world.startYear);
  const reasons = [];
  const ctx = {
    tables, world, rng, date,
    reason(rec) { reasons.push({ week: world.week, ...rec }); },
    alert(a) { world.alerts.push({ week: world.week, ...a }); },
  };

  const commands = sim.inbox.splice(0);
  for (const cmd of commands) {
    const h = handlers[cmd.kind];
    if (h) h(ctx, cmd);
    else ctx.alert({ kind: 'command-unknown', command: cmd.kind });
  }

  world.flows.made.fill(0);
  world.flows.used.fill(0);
  if (ledger) ledger.begin(world, tables);

  for (const stage of stages) {
    if (stage.cadence === 'monthly' && !date.monthEnd) continue;
    stage.run(ctx);
  }

  const breaks = ledger ? ledger.end(world, tables) : [];
  if (breaks.length) throw new LedgerError(breaks);
  world.week += 1;
  return { week: world.week - 1, date, reasons, breaks };
}
