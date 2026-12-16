// Scenario-tool plug-in of P10 rail lines (specs/P10-rail-lines.md; tools/scenario-keys/registry.js).
//   pseudo rail.cap[<leg>]      rail capacity of the leg, bulk-units a week (legs.legCapacity RAIL)
//   pseudo rail.levels[<leg>]   track levels on the leg (owned by either end, or legacy map levels)
//   pseudo rail.own[<leg>:<state>]  track levels on the leg owned by that end's railway
//   pseudo rail.want[<leg>]     traffic average over the leg by road or rail, bulk-units a week (legs.want)
//   pseudo rail.carried[<leg>]  bulk-units carried by rail last week (legs.railBulk)
//   pseudo rail.total           Σ track levels on every leg
//   pseudo rail.sites           railway sites ever started on a leg (live, done or abandoned)
//   pseudo rail.out[<state>]    railfreight a week the state's railways make at full capacity
import { registerScenarioKeys } from './registry.js';
import { legGraph, legCapacity, MODE } from '../../core/trade/legs.js';
import { railNet, RAIL_TYPE } from '../../core/trade/rail.js';

const legOf = (tables, id) => {
  const l = tables.legs?.index.get(id);
  if (l === undefined) throw new Error(`p10rail: no leg "${id}"`);
  return l;
};

registerScenarioKeys('p10rail', {
  pseudo: [
    { re: /^rail\.cap\[([\w-]+)\]$/, read: (run, m) => legCapacity(run.sim.world, run.sim.tables, legOf(run.sim.tables, m[1]), MODE.RAIL) },
    { re: /^rail\.levels\[([\w-]+)\]$/, read: (run, m) => railNet(run.sim.world, run.sim.tables).levels[legOf(run.sim.tables, m[1])] },
    { re: /^rail\.own\[([\w-]+):([\w-]+)\]$/, read(run, m) {
      const { world, tables } = run.sim, l = legOf(tables, m[1]), s = tables.states.index.get(m[2]), G = legGraph(tables);
      if (G.from[l] === s) return world.legs.railOwn[2 * l];
      if (G.to[l] === s) return world.legs.railOwn[2 * l + 1];
      throw new Error(`p10rail: ${m[2]} is not an end of ${m[1]}`);
    } },
    { re: /^rail\.want\[([\w-]+)\]$/, read: (run, m) => run.sim.world.legs.want[legOf(run.sim.tables, m[1])] },
    { re: /^rail\.carried\[([\w-]+)\]$/, read: (run, m) => run.sim.world.legs.railBulk[legOf(run.sim.tables, m[1])] },
    { re: /^rail\.total$/, read: (run) => railNet(run.sim.world, run.sim.tables).levels.reduce((a, b) => a + b, 0) },
    { re: /^rail\.sites$/, read: (run) => (run.sim.world.sites ?? []).filter((s) => s.type === RAIL_TYPE && s.leg >= 0).length },
    { re: /^rail\.out\[([\w-]+)\]$/, read: (run, m) => railNet(run.sim.world, run.sim.tables).out[run.sim.tables.states.index.get(m[1])] },
  ],
  checks: [],
});
