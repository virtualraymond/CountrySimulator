import { SECURITY, investSecurity } from '../politics/security.js';
// Command handlers (ARCHITECTURE.md s.4): { kind, nation, args, seq } -> (ctx, cmd). Commands set orders, laws
// and modifiers; they never move goods or money themselves (that happens in the stages, under the ledger).
// A bad command never throws: it becomes an alert 'command-rejected' with a short code.
//
// Phase 1 commands (also used as harness scenario acts):
//   set_economic_system { nation, args: { law } }           law: traditional | market | mixed | planned (or a laws id)
//   set_plan_order      { nation, args: { order } }         Planned economy priority list (rationing.PLAN_DEFAULT tokens) or null
//   set_decree          { nation, args: { good, buildingType, on } }   Traditional order standing decree (one per good)
//   set_store_order     { nation, args: { state, good, qtyWeek } }     standing treasury buy order (qtyWeek < 0: release from the store); 0 removes it
//   set_output_mod      { nation: null, args: { state, good, mult } }  output multiplier (harvest shocks; scenario acts)
// Phase 2 commands (core/trade/tariffs.js COMMANDS): setTariff { level }, tariffException { good, kind },
//   override { kind: embargo | export_ban | guarantee | close_leg, target?, good?, state?, leg?, weeks } | { cancel }
// Phase 3 commands (core/finance/centralbank.js, currency.js COMMANDS): central bank tools, crisis cards, standards

import { ECON, at, mothCap, openCap } from '../state.js';
import * as firms from '../finance/firms.js';
import * as investment from '../finance/investment.js';
import { PLAN_DEFAULT } from '../market/rationing.js';
import { mixLock } from '../research/gates.js';
import { replacePart, idOf, canonical } from '../pm.js';
import { HOLDER } from '../money.js';
import { isFixedType } from '../trade/centre.js';
import { setSchools } from '../progress/schools.js';
import { setHealth } from '../progress/health.js';
import { setWorkplace } from '../politics/workplace.js';
import { setSocialSecurity } from '../fiscal/socialSecurity.js';
import { lineOf, bookSpend } from '../fiscal/budget.js';
import { LINE } from '../fiscal/consts.js';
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

/** Method switching (PM-DESIGN s.3): weeks of retooling, output share while retooling, weeks before the next change. */
export const RETOOL_WEEKS = 4;   // output share while retooling: production.RETOOL_SHARE
export const METHOD_LOCK_WEEKS = 8;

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
  ...CENTRAL_COMMANDS,     // Phase 3: setBankRate, setLendingLimit, crisisCard, setForeignLimit, capitalControls
  ...CURRENCY_COMMANDS,    // Phase 3: setStandard, suspendGold
  ...LABOUR_COMMANDS,      // P4-labour
  ...POP_COMMANDS,         // P4-population (quarantine, consent)
  ...FISCAL_COMMANDS,      // P5-budget (set_spending, set_tax, set_works, issue_bond, set_repay, repay_now, ...)
  ...POLITICS_COMMANDS,    // P5-politics
  ...RESEARCH_COMMANDS,    // P6-research
  ...PROGRESS_COMMANDS,    // P6-paths (progress_setup, choose_path)
  ...AI_COMMANDS,          // P7
  ...CARD_COMMANDS,        // event_choose (core/events/cards.js; R9)

  /** set_schools { level }: the Schools institution's investment level: 0 under No Schools, else 1..5 (V3 MIN / MAX_INSTITUTION_INVESTMENT). */
  set_schools(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const why = setSchools(ctx, n, cmd.args?.level);
    if (why) reject(ctx, cmd, why);
  },

  /** set_workplace_safety { level }: the Workplace Safety institution's investment level: 0 under No Workers' Rights, else 1..5 (politics/workplace.js). */
  set_workplace_safety(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const why = setWorkplace(ctx, n, cmd.args?.level);
    if (why) reject(ctx, cmd, why);
  },

  ...Object.fromEntries(Object.keys(SECURITY).map(id => ['set_' + id, (ctx, cmd) => {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const why = investSecurity(ctx,n,id,cmd.args?.level);
    if (why) reject(ctx,cmd,why);
  }])),

  /** set_health { level }: the Health System institution's investment level: 0 under No Health System, else 1..the tech cap (progress/health.js). */
  set_health(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const why = setHealth(ctx, n, cmd.args?.level);
    if (why) reject(ctx, cmd, why);
  },

  /** set_social_security { level }: the Social Security institution's investment level: 0 under No Social Security, else 1..the tech cap (fiscal/socialSecurity.js). */
  set_social_security(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const why = setSocialSecurity(ctx, n, cmd.args?.level);
    if (why) reject(ctx, cmd, why);
  },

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
    if (!Number.isFinite(qtyWeek)) return reject(ctx, cmd, 'bad_qty');
    const nid = tables.nations.rows[n].id;
    const list = world.nations.storeOrders.filter((o) => !(o.nation === nid && o.state === state && o.good === good));
    if (qtyWeek !== 0) list.push({ nation: nid, state, good, qtyWeek });   // < 0: release that much a week from the store
    world.nations.storeOrders = list;
  },

  // Priority 4 (screens bible s.5 "change method (state-owned buildings, or where the law allows)"; PM-DESIGN s.3):
  //   set_method { nation, args: { building, method } }. Allowed for any building in the nation's own states (Raymond
  //   17 Dec 2026, Victoria 3: the player sets every building's methods). The method must be the building type's, open to the
  //   nation (techs). A switch is free and instant, with no change lock for the player (Raymond 17 Dec 2026).
  //   An accepted switch marks the building (bd.playerMethod, present only once set): its owners never switch it again on their
  //   own (Raymond 17 Dec 2026, as in Victoria 3); the player still can.
  set_method(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const { building, method } = cmd.args ?? {};
    const { tables, world } = ctx;
    const b = world.buildings.findIndex((x) => x.id === building);
    if (b < 0) return reject(ctx, cmd, 'unknown_building');
    const bd = world.buildings[b];
    if (world.states.nation[bd.state] !== n || bd.plot) return reject(ctx, cmd, 'not_own_building');
    if (bd.bankHeld) return reject(ctx, cmd, 'bank_holds');   // the bank runs it until it is sold
    // TECH-REWORK s.2: `method` names a technique, a step of another group (power, labour, secondary: it replaces that group's
    // step and keeps the rest), a whole mix ('technique+step+step') or an id of before the rework (core/pm.js)
    const parts = tables.methods ? replacePart(tables, bd.method, method) : null;
    if (!parts) return reject(ctx, cmd, 'unknown_method');
    const target = idOf(tables, parts);
    if (canonical(tables, bd.method) === target) return reject(ctx, cmd, 'same_method');
    const lock = mixLock(world, tables, n, target, bd.state);   // a technique or step not known yet, a group below the step a gate names, a water wheel without a river
    if (lock) return reject(ctx, cmd, lock.code === 'gate' ? 'gate_locked' : lock.code === 'river' ? 'no_river' : 'method_locked');
    // no change lock for the player (Raymond 17 Dec 2026): METHOD_LOCK_WEEKS binds the owners' own switches only (investment.switchCandidates)
    // Raymond 17 Dec 2026: a switch is free and instant (no equipment bill, no wait, no learning ramp); the owners keep it (V3)
    if (investment.liveRetools(world).has(b)) return reject(ctx, cmd, 'retooling');   // an older save's switch still under way
    bd.playerMethod = true;
    firms.switchNow(ctx, b, target);
  },

  // Idle or reopen one level of a building (screens bible s.5 "close or leave idle levels"):
  //   set_idle { nation, args: { building, op } }, op 'idle' | 'open'. Same permission as set_method. Idling a level
  //   sets bd.hold (present only while true): the owners' month-end reopen and the new-line check leave it alone.
  set_idle(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const { building, op } = cmd.args ?? {};
    const { tables, world } = ctx;
    const b = world.buildings.findIndex((x) => x.id === building);
    if (b < 0) return reject(ctx, cmd, 'unknown_building');
    const bd = world.buildings[b];
    if (world.states.nation[bd.state] !== n || bd.plot) return reject(ctx, cmd, 'not_own_building');
    if (bd.closed) return reject(ctx, cmd, 'closed');
    if (isFixedType(bd.type)) return reject(ctx, cmd, 'fixed');   // a trade centre follows its state's trade (markets-trade.md)
    if (op !== 'idle' && op !== 'open') return reject(ctx, cmd, 'bad_op');
    const row = tables.buildings?.rows[tables.buildings.index.get(bd.type)];
    const stateOwned = row?.public === true || bd.ownerType === HOLDER.TREASURY;
    if (!stateOwned && world.nations.econ[n] !== ECON.PLANNED) return reject(ctx, cmd, 'private_owners_choose');
    if (op === 'idle') {
      if (!(openCap(bd) > 0)) return reject(ctx, cmd, 'nothing_open');
      firms.mothballLevel(ctx, b, [{ factor: 'player_order', value: 1 }]);
      bd.hold = true;
    } else {
      if (!(mothCap(bd) > 0)) return reject(ctx, cmd, 'nothing_idle');
      firms.reopenLevel(ctx, b, [{ factor: 'player_order', value: 1 }]);
      if (!(mothCap(bd) > 0)) delete bd.hold;
    }
  },

  // Downsize one level of a building (Victoria 3's "-" on a building card; its auto-downsize and the Downsize button remove a level
  // the same way): downsize { nation, args: { building } }. Same permission as set_idle (state-owned, or Planned economy). The last
  // level cannot be downsized (V3 keeps one); a trade centre follows its state's trade. firms.downsizeLevel removes the level with its
  // book value and its staff leave with the capacity (reason 'downsize').
  downsize(ctx, cmd) {
    const n = nationOf(ctx, cmd); if (n < 0) return;
    const { building } = cmd.args ?? {};
    const { tables, world } = ctx;
    const b = world.buildings.findIndex((x) => x.id === building);
    if (b < 0) return reject(ctx, cmd, 'unknown_building');
    const bd = world.buildings[b];
    if (world.states.nation[bd.state] !== n || bd.plot) return reject(ctx, cmd, 'not_own_building');
    if (bd.closed) return reject(ctx, cmd, 'closed');
    if (bd.bankHeld) return reject(ctx, cmd, 'bank_holds');
    if (isFixedType(bd.type)) return reject(ctx, cmd, 'fixed');
    const row = tables.buildings?.rows[tables.buildings.index.get(bd.type)];
    const stateOwned = row?.public === true || bd.ownerType === HOLDER.TREASURY;
    if (!stateOwned && world.nations.econ[n] !== ECON.PLANNED) return reject(ctx, cmd, 'private_owners_choose');
    if (!((bd.levels ?? 0) >= 2)) return reject(ctx, cmd, 'last_level');
    firms.downsizeLevel(ctx, b);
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
