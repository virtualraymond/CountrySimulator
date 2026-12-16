// Scenario-tool plug-in of package p4labour (specs/P4-labour.md s.11; tools/scenario-keys/registry.js).
//   key  heads { "<state>": { "<profession>": heads, ... }, ... }   set group heads (thousands; test model: workers).
//        The state's household money is re-split over its non-owner groups by heads (money unchanged, as at the
//        start, s.9), households.pop follows, a group that had no heads gets the start spendRef, plots follow. With
//        the population on (world.pop.on) the group's people follow too (pop.n: the group's age mix kept, or initPop's
//        mix for a new group), else the population stage would put the old heads back and the labour rules (workers(),
//        the plot's size) would read the old people.
//   pseudo unemployment[<nation>]   Σ jobless ÷ Σ labour over the nation's states (people.unemployment)
//          labour.share12[<state>]  wb12 ÷ va12 (0 before the first month end)
//   check  labour-groups (ledger "all")
import { registerScenarioKeys } from './registry.js';
import { LABOUR_CHECKS } from '../../core/labour/checks.js';
import { labourParams } from '../../core/labour/params.js';
import { workers } from '../../core/labour/market.js';
import { unemployment } from '../../core/people.js';
import { meta, syncTotals } from '../../core/pop/state.js';
import { MIX_FAMILY } from '../../core/pop/params.js';

function setHeads(run, v) {
  const { world, tables } = run.sim;
  const LP = labourParams(tables), nP = LP.nP, H = world.households, L = world.labour;
  for (const [sid, profs] of Object.entries(v)) {
    const s = tables.states.index.get(sid);
    if (s === undefined) throw new Error(`heads: no state "${sid}"`);
    const o = s * nP;
    for (const [pid, h] of Object.entries(profs)) {
      const p = LP.ids.indexOf(pid);
      if (p < 0) throw new Error(`heads: no profession "${pid}"`);
      if (!(typeof h === 'number' && h >= 0)) throw new Error(`heads: ${sid} ${pid} needs a number >= 0`);
      const g = o + p;
      if (!(H.heads[g] > 0) && h > 0) {
        H.spendRef[g] = LP.WP[p] ? L.wage[g] * LP.PART[p] / LP.HPS * (1 - LP.RATE[p]) : p === LP.co ? L.wage[g] * LP.PART[p] / LP.HPS : 0;
      }
      H.heads[g] = h;
      const Pp = world.pop;
      if (Pp?.on && Pp.n?.length === H.heads.length * 3) {           // the people behind the heads (initPop's split)
        const o3 = g * 3, old = Pp.n[o3] + Pp.n[o3 + 1] + Pp.n[o3 + 2], M = meta(tables);
        const mix = old > 0 ? [Pp.n[o3] / old, Pp.n[o3 + 1] / old, Pp.n[o3 + 2] / old] : M.test ? [0, 1, 0] : (M.prof[p].mix ?? MIX_FAMILY);
        for (let a = 0; a < 3; a++) Pp.n[o3 + a] = h * mix[a];
      }
    }
    if (world.pop?.on && world.pop.n?.length === H.heads.length * 3) syncTotals(world);
    let pop = 0, tot = 0, hs = 0;
    for (let p = 0; p < nP; p++) { pop += H.heads[o + p]; if (!LP.OWNER[p]) { tot += H.cash[o + p]; hs += H.heads[o + p]; } }
    H.pop[s] = pop;
    if (hs > 0) {
      let left = tot, last = -1;
      for (let p = 0; p < nP; p++) if (!LP.OWNER[p] && H.heads[o + p] > 0) last = p;
      for (let p = 0; p < nP; p++) {
        if (LP.OWNER[p]) continue;
        const x = !(H.heads[o + p] > 0) ? 0 : p === last ? left : tot * H.heads[o + p] / hs;
        H.cash[o + p] = x; left -= x;
      }
    }
    if (LP.co >= 0) for (const bd of world.buildings) if (bd.plot && bd.state === s) bd.capacity = workers(world, LP, s, LP.co);
  }
}

registerScenarioKeys('p4labour', {
  keys: { heads: setHeads },
  pseudo: [
    { re: /^unemployment\[(?:nation=)?([^\]]+)\]$/, read: (run, m) => {
      const n = run.sim.tables.nations.index.get(m[1]);
      return n === undefined ? undefined : unemployment(run.sim.world, n);
    } },
    { re: /^labour\.share12\[(?:state=)?([^\]]+)\]$/, read: (run, m) => {
      const s = run.sim.tables.states.index.get(m[1]), L = run.sim.world.labour;
      return s === undefined ? undefined : L.va12[s] > 0 ? L.wb12[s] / L.va12[s] : 0;
    } },
  ],
  checks: [...LABOUR_CHECKS],
});
