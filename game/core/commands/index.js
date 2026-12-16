// Command handlers (ARCHITECTURE.md s.4): { kind, nation, args, seq } -> (ctx, cmd). Commands set orders, laws
// and modifiers; they never move goods or money themselves (that happens in the stages, under the ledger).
// A bad command never throws: it becomes an alert 'command-rejected' with a short code.
//
// Phase 1 commands (also used as harness scenario acts):
//   set_economic_system { nation, args: { law } }           law: traditional | market | mixed | planned (or a laws id)
//   set_plan_order      { nation, args: { order } }         Planned economy priority list (rationing.PLAN_DEFAULT tokens) or null
//   set_decree          { nation, args: { good, buildingType, on } }   Traditional order standing decree (one per good)
//   set_store_order     { nation, args: { state, good, qtyWeek } }     standing treasury buy order; qtyWeek 0 removes it
//   set_output_mod      { nation: null, args: { state, good, mult } }  output multiplier (harvest shocks; scenario acts)
// Phase 2 commands (core/trade/tariffs.js COMMANDS): setTariff { level }, tariffException { good, kind },
//   override { kind: embargo | export_ban | guarantee | close_leg, target?, good?, state?, leg?, weeks } | { cancel }
// Phase 3 commands (core/finance/centralbank.js, currency.js COMMANDS): central bank tools, crisis cards, standards

import { ECON, at } from '../state.js';
import { PLAN_DEFAULT } from '../market/rationing.js';
import { COMMANDS as TRADE_COMMANDS } from '../trade/tariffs.js';
import { COMMANDS as CENTRAL_COMMANDS } from '../finance/centralbank.js';
import { COMMANDS as CURRENCY_COMMANDS } from '../finance/currency.js';
// Wave 0 (specs/INDEX.md s.3): every later package's commands, pre-wired (stubs export {} until their owner fills them).
import { COMMANDS as LABOUR_COMMANDS } from '../stages/labour.js';
import { COMMANDS as POP_COMMANDS } from '../stages/population.js';
import { COMMANDS as FISCAL_COMMANDS } from '../fiscal/index.js';
import { COMMANDS as POLITICS_COMMANDS } from '../stages/politics.js';
import { COMMANDS as RESEARCH_COMMANDS } from '../stages/research.js';
import { COMMANDS as PROGRESS_COMMANDS } from '../stages/progress.js';
import { COMMANDS as AI_COMMANDS } from '../stages/ai.js';
import { COMMANDS as CARD_COMMANDS } from '../events/cards.js';

const LAW_STEPS = { traditional: ECON.TRADITIONAL, market: ECON.MARKET, mixed: ECON.MIXED, planned: ECON.PLANNED,
  'economic_system.traditional_order': ECON.TRADITIONAL, 'economic_system.market_economy': ECON.MARKET,
  'economic_system.mixed_economy': ECON.MIXED, 'economic_system.planned_economy': ECON.PLANNED };

function reject(ctx, cmd, code) {
  ctx.alert({ kind: 'command-rejected', command: cmd.kind, code });
}

function nationOf(ctx, cmd) {
  const n = ctx.tables.nations.index.get(cmd.nation);
  if (n === undefined) { reject(ctx, cmd, 'unknown_nation'); return -1; }
  return n;
}

export const COMMANDS = {
  ...TRADE_COMMANDS,
  ...CENTRAL_COMMANDS,     // Phase 3: setBankRate, setLendingLimit, setOwnersShare, crisisCard, setForeignLimit, capitalControls
  ...CURRENCY_COMMANDS,    // Phase 3: setStandard, suspendGold
  ...LABOUR_COMMANDS,      // P4-labour
  ...POP_COMMANDS,         // P4-population (quarantine, consent)
  ...FISCAL_COMMANDS,      // P5-budget (set_spending, set_tax, set_works, issue_bond, set_repay, repay_now, ...)
  ...POLITICS_COMMANDS,    // P5-politics
  ...RESEARCH_COMMANDS,    // P6-research
  ...PROGRESS_COMMANDS,    // P6-paths (progress_setup, choose_path)
  ...AI_COMMANDS,          // P7
  ...CARD_COMMANDS,        // event_choose (core/events/cards.js; R9)

  set_economic_system(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const law = LAW_STEPS[cmd.args?.law];
    if (law === undefined) return reject(ctx, cmd, 'unknown_law');
    ctx.world.nations.econ[n] = law;
  },

  set_plan_order(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const order = cmd.args?.order ?? null;
    if (order !== null && (!Array.isArray(order) || !order.length || order.some((t) => !PLAN_DEFAULT.includes(t))
      || new Set(order).size !== order.length)) return reject(ctx, cmd, 'bad_order');
    ctx.world.nations.planOrder[n] = order === null ? null : order.slice();
  },

  set_decree(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const { good, buildingType, on = true } = cmd.args ?? {};
    const { tables, world } = ctx;
    if (!tables.goods.index.has(good)) return reject(ctx, cmd, 'unknown_good');
    if (on && !tables.buildings?.index?.has(buildingType)) return reject(ctx, cmd, 'unknown_building');
    const nid = tables.nations.rows[n].id;
    world.nations.decrees = world.nations.decrees.filter((d) => !(d.nation === nid && d.good === good)); // one per good
    if (on) world.nations.decrees.push({ nation: nid, good, buildingType });
  },

  set_store_order(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const { state, good, qtyWeek } = cmd.args ?? {};
    const { tables, world } = ctx;
    const s = tables.states.index.get(state);
    if (s === undefined) return reject(ctx, cmd, 'unknown_state');
    if (world.states.nation[s] !== n) return reject(ctx, cmd, 'not_own_state');
    if (!tables.goods.index.has(good)) return reject(ctx, cmd, 'unknown_good');
    if (!(qtyWeek >= 0) || !Number.isFinite(qtyWeek)) return reject(ctx, cmd, 'bad_qty');
    const nid = tables.nations.rows[n].id;
    const list = world.nations.storeOrders.filter((o) => !(o.nation === nid && o.state === state && o.good === good));
    if (qtyWeek > 0) list.push({ nation: nid, state, good, qtyWeek });
    world.nations.storeOrders = list;
  },

  set_output_mod(ctx, cmd) {
    const { state, good, mult } = cmd.args ?? {};
    const { tables, world } = ctx;
    const s = tables.states.index.get(state), g = tables.goods.index.get(good);
    if (s === undefined) return reject(ctx, cmd, 'unknown_state');
    if (g === undefined) return reject(ctx, cmd, 'unknown_good');
    if (!(mult >= 0 && mult <= 10)) return reject(ctx, cmd, 'bad_mult');
    world.mods.output[at(world, s, g)] = mult;
  },
};
