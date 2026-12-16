// The weekly tick: a fixed, ordered list of stages (build_plan section 1).
// Stage functions take ctx and change ctx.world in place. Empty until their phase fills them.
// A package fills a stage by putting its code in core/stages/<id>.js and importing it here.

import { createWorld, dateOf } from './state.js';
import { createRng } from './rng.js';
import { LedgerError } from './ledger.js';
import { runProduction } from './stages/production.js';
import { runClearing } from './stages/clearing.js';
import { runHouseholds } from './stages/households.js';
import { runFreightStage } from './stages/freight.js';
import { runFinanceStage } from './stages/finance.js';
import { runInvestmentStage } from './stages/investment.js';
import { COMMANDS } from './commands/index.js';
import { initFinance } from './finance/banks.js';

const noop = () => {};

// cadence: 'weekly' every week; 'monthly' on the last week of each month (date.monthEnd);
// 'staggered' every week, and the stage itself handles nation i when i % 4 === date.weekOfMonth % 4.
export const STAGES = Object.freeze([
  { id: 'production', cadence: 'weekly', phase: 1, run: runProduction },    // harvest and production, upkeep
  { id: 'labour', cadence: 'weekly', phase: 4, run: noop },        // wages and hiring
  { id: 'freight', cadence: 'weekly', phase: 2, run: runFreightStage }, // freight and trade flows
  { id: 'clearing', cadence: 'weekly', phase: 1, run: runClearing },      // state market clearing, inputs before outputs
  { id: 'households', cadence: 'weekly', phase: 1, run: runHouseholds },    // household buying
  { id: 'finance', cadence: 'weekly', phase: 3, run: runFinanceStage },       // interest, repayments, defaults, confidence, panics
  { id: 'investment', cadence: 'weekly', phase: 3, run: runInvestmentStage },    // investment and construction
  { id: 'population', cadence: 'monthly', phase: 4, run: noop },
  { id: 'politics', cadence: 'monthly', phase: 5, run: noop },     // politics and laws
  { id: 'ai', cadence: 'staggered', phase: 7, run: noop },         // AI desks
].map(Object.freeze));

// Player and AI commands: { kind, nation, args, seq }. Handlers: kind -> (ctx, cmd) => void.
// Owners add entries here (build, setLaw, setTariff, ...). Unknown kinds become an alert, never a throw.
export const COMMAND_HANDLERS = { ...COMMANDS };

/**
 * createSim({ tables, tablesHash, seed, startYear, finance = true }) -> sim = { tables, tablesHash, world, rng, inbox }
 * finance: Phase 3 banks, credit, currencies and investment (banks.initFinance, CONTRACTS s.6); false runs the
 * Phase 1-2 economy (fixed money, owners cover losses), as the Phase 1-2 golden traces and samples were recorded.
 */
export function createSim({ tables, tablesHash, seed, startYear, finance = true }) {
  const world = createWorld(tables, { startYear }), rng = createRng(seed);
  if (finance && tables.nations?.rows?.length) initFinance(world, tables, rng);
  return { tables, tablesHash, world, rng, inbox: [] };
}

/**
 * runWeek(sim, { stages, handlers, ledger }) -> { week, date, reasons, breaks }
 * Order: drain sim.inbox (commands, in arrival order) -> zero flows -> stages in order -> ledger -> week + 1.
 * ledger: from createLedger(); if given and a check breaks, throws LedgerError (week and holder in the message).
 * observe: optional read-only hooks for the harness and tests, e.g. { ration(ctx, book, nation) } called after
 * each rationing; never used by the game, never allowed to change the world.
 */
export function runWeek(sim, { stages = STAGES, handlers = COMMAND_HANDLERS, ledger = null, observe = null } = {}) {
  const { world, tables, rng } = sim;
  const date = dateOf(world.week, world.startYear);
  const reasons = [];
  const ctx = {
    tables, world, rng, date,
    scratch: {},   // per-week working data shared between stages (never saved; saves happen between weeks)
    observe,       // read-only harness hooks (runWeek option); null in the game
    reason(rec) { reasons.push({ week: world.week, ...rec }); },
    alert(a) { world.alerts.push({ week: world.week, ...a }); },
  };

  const commands = sim.inbox.splice(0);
  for (const cmd of commands) {
    const h = handlers[cmd.kind];
    if (h) h(ctx, cmd);
    else ctx.alert({ kind: 'command-unknown', command: cmd.kind });
  }

  for (const arr of Object.values(world.flows)) if (ArrayBuffer.isView(arr)) arr.fill(0);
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
