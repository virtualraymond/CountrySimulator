// Scenario-tool plug-in of package p5budget (tools/scenario-keys/registry.js; specs/P5-budget.md s.7, s.10).
//   axis taxSlot: head, land, duty, profit, income, tariff (fiscal.revTotal / baseTotal / flows.taxWeek: nation x 6).
//   Generic paths do the rest: fiscal.<field>[<nation>][<tax|band|line>], fiscal.uOverride[<state>] (-1 = none),
//   fiscal.capBonus[<state>], fiscal.testTech[<nation>][<tax>], fiscal.auto[<nation>]; "init": { "fiscal": false }
//   runs without the budget (Phase 3 rules exactly).
//   key fiscalQueue [{ kind, nation, args }]: commands through the game inbox (a rejection is an alert, not an error).
//   pseudo (read only): fiscal.u[<state>] (unemployment the budget uses), fiscal.avg3[<nation>], fiscal.avg12[<nation>],
//   fiscal.liveCrews[<state>] (crews of live works sites), fiscal.worksSites[<state>] (works sites started),
//   fiscal.worksSize1[<state>] / fiscal.worksType1[<state>] (size and type of the first works site there).
import { registerScenarioKeys } from './registry.js';
import { unemp, avgU } from '../../core/fiscal/budget.js';
import { liveCrews } from '../../core/fiscal/works.js';
import { HOLDER } from '../../core/money.js';

const stateOf = (run, id) => run.sim.tables.states.index.get(id);
const nationOf = (run, id) => run.sim.tables.nations.index.get(id);

registerScenarioKeys('p5budget', {
  keys: {
    /** fiscalQueue [{ kind, nation, args }]: commands put in the game's inbox (run at stage 0 of this week; a rejection is
     *  the game's own alert 'command-rejected', not a scenario error as with `commands`). */
    fiscalQueue(run, list) {
      for (const c of list) run.sim.inbox.push({ kind: c.kind, nation: c.nation, args: c.args ?? {}, src: 'scenario' });
    },
  },
  axes: () => ({ taxSlot: ['head', 'land', 'duty', 'profit', 'income', 'tariff'] }),
  pseudo: [
    { re: /^fiscal\.u\[(?:state=)?([\w-]+)\]$/, read(run, m) {
      const s = stateOf(run, m[1]);
      return s === undefined || !run.sim.world.fiscal ? undefined : unemp(run.sim.world, s);
    } },
    { re: /^fiscal\.avg(3|12)\[(?:nation=)?([\w-]+)\]$/, read(run, m) {
      const n = nationOf(run, m[2]);
      return n === undefined || !run.sim.world.fiscal ? undefined : avgU(run.sim.world, n, Number(m[1]));
    } },
    { re: /^fiscal\.liveCrews\[(?:state=)?([\w-]+)\]$/, read(run, m) {
      const s = stateOf(run, m[1]);
      return s === undefined || !run.sim.world.fiscal ? undefined : liveCrews(run.sim.world, s).crews;
    } },
    { re: /^fiscal\.worksSites\[(?:state=)?([\w-]+)\]$/, read(run, m) {
      const s = stateOf(run, m[1]);
      if (s === undefined) return undefined;
      let k = 0;
      for (const site of run.sim.world.sites ?? []) if (site.state === s && site.ownerType === HOLDER.TREASURY && site.purpose === 'works') k++;
      return k;
    } },
    { re: /^fiscal\.works(Size|Type)1\[(?:state=)?([\w-]+)\]$/, read(run, m) {   // the first works site started in the state
      const s = stateOf(run, m[2]);
      if (s === undefined) return undefined;
      const site = (run.sim.world.sites ?? []).find((x) => x.state === s && x.ownerType === HOLDER.TREASURY && x.purpose === 'works');
      if (!site) return m[1] === 'Size' ? 0 : '';
      return m[1] === 'Size' ? site.size : site.type;
    } },
  ],
  checks: [],
});
