import { refreshGovernment } from './politics/elections.js';
import { recordMood } from './politics/unrest.js';
// The weekly tick: a fixed, ordered list of stages (build_plan section 1).
// Stage functions take ctx and change ctx.world in place. Empty until their phase fills them.
// A package fills a stage by putting its code in core/stages/<id>.js and importing it here.

import { createWorld, dateOf } from './state.js';
import { ensureEnactEvents } from './politics/enactevents.js';
import { createRng } from './rng.js';
import { LedgerError } from './ledger.js';
import { runProduction } from './stages/production.js';
import { runClearing, clearingDays } from './stages/clearing.js';
import { runHouseholds } from './stages/households.js';
import { offerPacket, freightDays } from './trade/traders.js';
import { relayOffers } from './trade/legs.js';
import { runFreightStage } from './stages/freight.js';
import { runFinanceStage } from './stages/finance.js';
import { advanceServices } from './progress/public.js';
import { stepSize as advanceWelfare } from './fiscal/socialSecurity.js';
import { movementStates } from './politics/movements.js';
import { researchSources } from './research/research.js';
import { prepareInvestment } from './finance/investment.js';
import { migrationTimes } from './pop/migration.js';
import { runInvestmentStage, investmentDays } from './stages/investment.js';
import { COMMANDS } from './commands/index.js';
import { initFinance } from './finance/banks.js';
import { runLabour } from './stages/labour.js';
import { runPopulation, initPop } from './stages/population.js';
import { runPolitics, initPolitics, openingClout } from './stages/politics.js';
import { runResearch, initResearch } from './stages/research.js';
import { initProgress } from './stages/progress.js';
import { runAi, initAi } from './stages/ai.js';
import { initFiscal } from './fiscal/index.js';
import { prepareRoll, roll as rollBook } from './trade/book.js';
import { ensureCentres, sizeCentres } from './trade/centre.js';

/** Politics slot (month end, specs/INDEX.md s.2 stage 9): trade centres follow the month's trade -> trade book roll -> research -> politics. */
function runPoliticsSlot(ctx) {
  sizeCentres(ctx);
  rollBook(ctx.world, ctx.date.month);
  runResearch(ctx);
  runPolitics(ctx);
}

// cadence: 'weekly' every week; 'monthly' on the last week of each month (date.monthEnd);
// 'staggered' every week, and the stage itself handles nation i when i % 4 === date.weekOfMonth % 4.
export const STAGES = Object.freeze([
  { id: 'production', cadence: 'weekly', phase: 1, run: runProduction },    // harvest and production
  { id: 'labour', cadence: 'weekly', phase: 4, run: runLabour },   // wages and hiring
  { id: 'freight', cadence: 'weekly', phase: 2, run: runFreightStage }, // freight and trade flows
  { id: 'clearing', cadence: 'weekly', phase: 1, run: runClearing },      // state market clearing, inputs before outputs
  { id: 'households', cadence: 'weekly', phase: 1, run: runHouseholds },    // household buying
  { id: 'finance', cadence: 'weekly', phase: 3, run: runFinanceStage },       // interest, repayments, defaults, confidence, panics
  { id: 'investment', cadence: 'weekly', phase: 3, run: runInvestmentStage },    // investment and construction
  { id: 'population', cadence: 'monthly', phase: 4, run: runPopulation },
  { id: 'politics', cadence: 'monthly', phase: 5, run: runPoliticsSlot }, // trade book roll, research, politics and laws
  { id: 'ai', cadence: 'staggered', phase: 7, run: runAi },        // AI desks
].map(Object.freeze));

// Player and AI commands: { kind, nation, args, seq }. Handlers: kind -> (ctx, cmd) => void.
// Owners add entries here (build, setLaw, setTariff, ...). Unknown kinds become an alert, never a throw.
export const COMMAND_HANDLERS = { ...COMMANDS };

/**
 * createSim({ tables, tablesHash, seed, startYear, finance = true, fiscal = true, pop = true })
 *   -> sim = { tables, tablesHash, world, rng, inbox }
 * finance: Phase 3 banks, credit, currencies and investment (banks.initFinance, CONTRACTS s.6); false runs the
 * Phase 1-2 economy (fixed money, owners cover losses), as the Phase 1-2 golden traces and samples were recorded.
 * Init order (specs/INDEX.md s.2): initFinance -> initFiscal (finance on and fiscal) -> initResearch -> initPolitics
 * (law mirrors, R8) -> initPop (pop) -> initProgress -> openingClout -> initAi.
 */
export function createSim({ tables, tablesHash, network = false, seed, startYear, finance = true, fiscal = true, pop = true }) {
  const world = createWorld(tables, { startYear }), rng = createRng(seed);
  const fin = finance && tables.nations?.rows?.length;
  if (fin) initFinance(world, tables, rng);
  if (fin && fiscal) initFiscal(world, tables);
  initResearch(world, tables);
  initPolitics(world, tables);
  ensureEnactEvents(tables);
  if (pop) initPop(world, tables, rng);
  initProgress(world, tables);
  openingClout(world, tables);
  initAi(world, tables, rng);
  ensureCentres(world, tables);                     // one trade centre per state, the owners' (markets-trade.md)
  if (network) world.trade.network = true;
  return { tables, tablesHash, world, rng, inbox: [] };
}

/** Advance one day before the weekly close, without touching the weekly books. */
export function runInterimDay({ world, tables }) {
  const day = world.dayOfWeek ?? 0;
  if (day >= 6) throw new Error('The seventh day requires weekly settlement');
  const date = dateOf(world.week, world.startYear);
  if (date.monthEnd) prepareRoll(world, date.month, day);
  // Calendar-only saves from the first daily build can be midweek.
  // Catch up their unprocessed days once, never repeat a saved increment.
  const days = day + 1 - (world.institutionDays ?? 0);
  if (world.progress) advanceServices(world, tables, days);
  if (world.fiscal) advanceWelfare(world, tables, days);
  world.institutionDays = world.dayOfWeek = day + 1;
}

/**
 * runWeek(sim, { stages, handlers, ledger }) -> { week, date, reasons, breaks }
 * Order: drain sim.inbox (commands, in arrival order) -> zero flows -> stages in order -> ledger -> week + 1.
 * ledger: from createLedger(); if given and a check breaks, throws LedgerError (week and holder in the message).
 * observe: optional read-only hooks for the harness and tests, e.g. { ration(ctx, book, nation) } called after
 * each rationing; never used by the game, never allowed to change the world.
 */
export function runWeek(sim, options = {}) {
  return week(sim, options, false).next().value;
}

// Six breaks between seven work days. Only the return value on day seven
// is a settled week. Keep late orders outside this transaction until then.
export function* runWeekDays(sim, options = {}) {
  return yield* week(sim, options, true);
}

function* week(sim, { stages = STAGES, handlers = COMMAND_HANDLERS, ledger = null,
  observe = null, offers = null, onDay, onStage }, daily) {
  const { world, tables, rng } = sim;
  if (world.politics?.historyStart == null) recordMood(world,world.week);
  const date = dateOf(world.week, world.startYear);
  // Fast-forward and manual day stepping must traverse identical growth.
  if (stages === STAGES || stages.some(s => s.id === 'investment') && stages.some(s => s.id === 'finance')) {
    while ((world.dayOfWeek ?? 0) < 6) {
      runInterimDay(sim);
      onDay?.(world.dayOfWeek);
    }
  }
  if (world.trade?.network && !offers) {
    const packet = offerPacket(sim);
    if (packet) offers = [relayOffers(packet)];
  }
  const reasons = [];
  const ctx = {
    tables, world, rng, date,
    scratch: offers ? { offers } : {},   // per-week working data shared between stages (never saved; saves happen between weeks)
    observe,       // read-only hooks (runWeek option): the harness's, and in the game the worker's orders tally (worker/orders.js)
    handlers,      // the command handlers in force (card timers run commands through them)
    reason(rec) { reasons.push({ week: world.week, ...rec }); },
    alert(a) { world.alerts.push({ week: world.week, ...a }); },
    issue(cmd) { sim.inbox.push({ ...cmd, src: cmd.src ?? 'ai' }); }, // AI desks: applied at stage 0 next week
  };

  // A replayed opening includes orders issued later in that week.
  // Restore them after the AI has queued its own next-week decisions.
  const commands = sim.inbox.splice(0, sim.openingCount ?? sim.inbox.length);
  const late = sim.openingCount == null ? null : sim.inbox.splice(0);
  delete sim.openingCount;
  for (const cmd of commands) {
    const h = handlers[cmd.kind];
    if (h) h(ctx, cmd);
    else ctx.alert({ kind: 'command-unknown', command: cmd.kind });
  }

  for (const arr of Object.values(world.flows)) if (ArrayBuffer.isView(arr)) arr.fill(0);
  if (ledger) ledger.begin(world, tables);

  for (const stage of stages) {
    if (stage.cadence === 'monthly' && !date.monthEnd) continue;
    onStage?.(stage.id, date.monthEnd);
    if (!daily) {
      stage.run(ctx);
      continue;
    }
    // At month end, condense freight and markets to leave three days for
    // investors and population before research, politics and AI close.
    if (stage.id === 'freight') {
      yield* freightDays(ctx);
      yield 'freight';
    } else if (stage.id === 'clearing') {
      yield* clearingDays(ctx);
      if (!date.monthEnd) {
        prepareInvestment(world, tables, date.weekOfMonth);
        if (date.weekOfMonth === 1 && world.pop?.on) migrationTimes(world, tables);
        if (date.weekOfMonth === 2) {
          if (world.politics) movementStates(world);
          if (world.research) researchSources(world, tables);
        }
        yield 'clearing';
      }
    } else if (stage.id === 'investment') {
      yield* investmentDays(ctx);
    } else {
      stage.run(ctx);
      if (date.monthEnd && stage.id === 'population') yield stage.id;
    }
  }

  if (late) for (const cmd of late) sim.inbox.push(cmd);
  const breaks = ledger ? ledger.end(world, tables) : [];
  if (breaks.length) throw new LedgerError(breaks);
  if (world.dayOfWeek != null) delete world.dayOfWeek;
  if (world.institutionDays != null) delete world.institutionDays;
  world.week += 1;
  if (world.politics?.cabinet) for (let n=0;n<world.dims.nNations;n++)
    refreshGovernment(world,tables,n,false);
  recordMood(world,world.week);
  return { week: world.week - 1, date, reasons, breaks, scratch: ctx.scratch };   // scratch: read-only, for UI summaries (worker/host.js)
}
