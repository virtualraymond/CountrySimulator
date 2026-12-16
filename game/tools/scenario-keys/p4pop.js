// Scenario-tool plug-in of package p4pop (P4-population; tools/scenario-keys/registry.js).
// Change-block keys:
//   people { clear?: true, groups: { "<state>:<profession>": [child, work, old] | number (all in work age) } }
//          sets pop.n (clear: every other group 0 first) and households.heads / adults (R3). Thousands of people.
//   popPin { <input>: { <key>: value } }   merged into pop.pin (keys "<state>:<prof>", "<state>", "*:<prof>", "*"; inputs
//          in core/pop/inputs.js: wage, jobless (share), openings, fed, lit, realSpend, realIncome, r, ls, level,
//          plotIncome, yeomanShare, rent, cityShare, housed, places, cov, traffic, pressure, spendWeek). null clears.
//   popSwitch { only: [names] } | { <name>: 0|1 }   pop.switch (vital, professions, migration, overseas, epidemics)
// Pseudo paths (read only):
//   pop.n[<state>][<prof>][child|work|old], pop.group[<state>][<prof>] (all ages), pop.N[<state>] (state people),
//   pop.flow.<col>[<state>] (this year so far: born, died, diedEpi, in, out, emig, immig, returned),
//   pop.last.<col>[<state>] (last month row, + slumShare), pop.cashHead[<state>][<prof>] (cash ÷ people),
//   pop.dRate[<state>][<prof>] (last normal death rate, per thousand a year)
// Checks (ledger "all"): people, people-moves, people-ok.
import { registerScenarioKeys } from './registry.js';
import { PEOPLE_CHECKS } from '../../core/pop/checks.js';
import { syncTotals, meta } from '../../core/pop/state.js';

const COLS = ['born', 'died', 'diedEpi', 'in', 'out', 'emig', 'immig', 'returned', 'slumShare'];
const AGES = ['child', 'work', 'old'];

function sp(run, sid, pid) {
  const { tables } = run.sim;
  const s = tables.states.index.get(sid), p = meta(tables).ids.indexOf(pid);
  if (s === undefined) throw new Error(`no state "${sid}"`);
  if (p < 0) throw new Error(`no profession "${pid}"`);
  return [s, p];
}

registerScenarioKeys('p4pop', {
  keys: {
    people(run, v) {
      const { world } = run.sim, Pp = world.pop;
      if (!Pp) throw new Error('people: no world.pop');
      if (v.clear) Pp.n.fill(0);
      for (const [key, val] of Object.entries(v.groups ?? {})) {
        const [sid, pid] = key.split(':');
        const [s, p] = sp(run, sid, pid), o = (s * Pp.nP + p) * 3;
        const a = Array.isArray(val) ? val : [0, val, 0];
        for (let i = 0; i < 3; i++) Pp.n[o + i] = a[i];
      }
      syncTotals(world);
    },
    popPin(run, v) {
      const Pp = run.sim.world.pop;
      if (v === null) { Pp.pin = null; return; }
      Pp.pin = Pp.pin ?? {};
      for (const [k, m] of Object.entries(v)) {
        if (m === null) delete Pp.pin[k]; else Pp.pin[k] = { ...(Pp.pin[k] ?? {}), ...m };
      }
    },
    popSwitch(run, v) {
      const sw = run.sim.world.pop.switch;
      if (Array.isArray(v.only)) for (const k of Object.keys(sw)) sw[k] = v.only.includes(k) ? 1 : 0;
      for (const [k, x] of Object.entries(v)) {
        if (k === 'only') continue;
        if (!(k in sw)) throw new Error(`popSwitch: unknown switch "${k}"`);
        sw[k] = x ? 1 : 0;
      }
    },
  },
  pseudo: [
    { re: /^pop\.n\[([\w-]+)\]\[([\w-]+)\]\[(child|work|old)\]$/, read(run, m) {
      const [s, p] = sp(run, m[1], m[2]), Pp = run.sim.world.pop;
      return Pp.n[(s * Pp.nP + p) * 3 + AGES.indexOf(m[3])];
    } },
    { re: /^pop\.group\[([\w-]+)\]\[([\w-]+)\]$/, read(run, m) {
      const [s, p] = sp(run, m[1], m[2]), Pp = run.sim.world.pop, o = (s * Pp.nP + p) * 3;
      return Pp.n[o] + Pp.n[o + 1] + Pp.n[o + 2];
    } },
    { re: /^pop\.cashHead\[([\w-]+)\]\[([\w-]+)\]$/, read(run, m) {
      const [s, p] = sp(run, m[1], m[2]), w = run.sim.world, o = (s * w.pop.nP + p) * 3;
      const N = w.pop.n[o] + w.pop.n[o + 1] + w.pop.n[o + 2];
      return N > 0 ? w.households.cash[s * w.pop.nP + p] / N : 0;
    } },
    { re: /^pop\.dRate\[([\w-]+)\]\[([\w-]+)\]$/, read(run, m) {
      const [s, p] = sp(run, m[1], m[2]), Pp = run.sim.world.pop;
      return Pp.dRate[s * Pp.nP + p];
    } },
    { re: /^pop\.N\[([\w-]+)\]$/, read(run, m) {
      const { world, tables } = run.sim, s = tables.states.index.get(m[1]), Pp = world.pop;
      if (s === undefined) return undefined;
      let t = 0;
      for (let i = s * Pp.nP * 3; i < (s + 1) * Pp.nP * 3; i++) t += Pp.n[i];
      return t;
    } },
    { re: /^pop\.(flow|last)\.(\w+)\[([\w-]+)\]$/, read(run, m) {
      const { world, tables } = run.sim, s = tables.states.index.get(m[3]), c = COLS.indexOf(m[2]);
      if (s === undefined || c < 0 || (m[1] === 'flow' && c > 7)) return undefined;
      return m[1] === 'flow' ? world.pop.year[s * 8 + c] : world.pop.month[s * 9 + c];
    } },
  ],
  checks: [...PEOPLE_CHECKS],
});
