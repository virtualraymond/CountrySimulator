// Scenario-tool plug-in of package p6research (tools/scenario-keys/registry.js).
//   afterStart: research.refresh (costs and spread with the start block's techs, literacy and buildings). Between
//   month ends a later event's `techs` / `set research.*` shows in research.cost at the next month end (step 6 / 8),
//   or at once with the key below.
//   key researchRefresh: true   recompute research.cost / spread now (put it in an event after a techs / set change).
//   pseudo: research.headProg[<nation>] (progress on the tech in queue slot 0), research.head[<nation>] (its id).
//   checks: 'research-points' (point conservation, s.3) in ledger "all".
// Paths: research.<field>[<nation>][<tech>] (tech axis from the techs table; "techTable": "full" adds it on test maps).
import { registerScenarioKeys } from './registry.js';
import { refresh, RESEARCH_CHECK } from '../../core/research/research.js';

registerScenarioKeys('p6research', {
  keys: {
    researchRefresh(run, v) {
      const { world, tables } = run.sim;
      if (v && world.research) refresh(world, tables);
    },
  },
  pseudo: [
    { re: /^research\.headProg\[(?:nation=)?([\w-]+)\]$/, read(run, m) {   // progress on the tech now studied (queue slot 0)
      const { world, tables } = run.sim, n = tables.nations.index.get(m[1]), R = world.research;
      if (!R || n === undefined) return undefined;
      const t = R.queue[n * 4], nT = tables.techs.rows.length;
      return t < 0 ? 0 : R.prog[n * nT + t];
    } },
    { re: /^research\.head\[(?:nation=)?([\w-]+)\]$/, read(run, m) {       // id of the tech now studied ('' none)
      const { world, tables } = run.sim, n = tables.nations.index.get(m[1]), R = world.research;
      if (!R || n === undefined) return undefined;
      const t = R.queue[n * 4];
      return t < 0 ? '' : tables.techs.rows[t].id;
    } },
  ],
  checks: [RESEARCH_CHECK],
  afterStart(run) {
    const { world, tables } = run.sim;
    if (world.research) refresh(world, tables);
  },
});
