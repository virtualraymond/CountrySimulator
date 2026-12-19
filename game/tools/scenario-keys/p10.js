// Scenario-tool plug-in of P10 (specs/P10-employment.md s.12.3; tools/scenario-keys/registry.js).
//   key  p10pin    [{ building, margin?, rho?, reserve?, from?, weeks? }, { group: "state:prof", target, deep?, from?, weeks? }]
//                  building pins replace the decision signals of s.5.2 (money untouched); group pins replace Lup / Ldn of
//                  the level step (s.7.3) by `target` (and `deep`). from defaults to the week the block runs.
//        p10wealth { "state:prof": { wl, norm?, incE? } }   wealth level (norm: kept for the spec's shape; the expected
//                  level is by profession and literacy since the owner decision Q6, so it is not stored)
//        p10plot   { state: { prof: su } }                   su of the group's jobless put on the state's family plot
//        p10staff  { building: { wage?, emp?: [..], hireRate? } }
//   pseudo buildings[<id>].empTotal, p10.overCap, p10.maxWageStep, p10.coolBreaks, p10.splitErr, continent.onPlot,
//          continent.ret[<type>] (capacity-weighted (revE - costE) ÷ costE of the type's private buildings),
//          ui.debtMark[<nation>] (credit limit ÷ yearly output: where the debt step starts, owner Q4)
import { registerScenarioKeys } from './registry.js';
import { creditLimit, reservesMean } from '../../core/finance/bonds.js';
import { labourParams, P10, lamOfWl } from '../../core/labour/params.js';
import { joblessOf, ensureStaff } from '../../core/labour/market.js';
import { HOLDER } from '../../core/money.js';

const groupOf = (tables, LP, id, key) => {
  const k = String(id).lastIndexOf(':'), sid = String(id).slice(0, k), pid = String(id).slice(k + 1);
  const s = tables.states.index.get(sid), p = LP.ids.indexOf(pid);
  if (s === undefined || p < 0) throw new Error(`${key}: no group "${id}"`);
  return s * LP.nP + p;
};
const bOf = (world, id, key) => {
  const b = world.buildings.findIndex((x) => x.id === id);
  if (b < 0) throw new Error(`${key}: no building "${id}"`);
  return b;
};

function p10pin(run, v) {
  const { world, tables } = run.sim;
  if (!Array.isArray(v)) throw new Error('p10pin: a list of pins');
  const L = world.labour, LP = labourParams(tables);
  L.pins ??= [];
  for (const p of v) {
    const rec = { from: p.from ?? world.week, weeks: p.weeks ?? null };
    if (p.building) {
      bOf(world, p.building, 'p10pin');
      Object.assign(rec, { building: p.building });
      for (const k of ['margin', 'rho', 'reserve']) if (typeof p[k] === 'number') rec[k] = p[k];
    } else if (p.group) {
      groupOf(tables, LP, p.group, 'p10pin');
      if (typeof p.target !== 'number') throw new Error('p10pin: a group pin needs a target level');
      Object.assign(rec, { group: p.group, target: p.target, deep: !!p.deep });
    } else throw new Error('p10pin: each pin names a building or a group');
    L.pins.push(rec);
  }
}

function p10wealth(run, v) {
  const { world, tables } = run.sim;
  const LP = labourParams(tables), H = world.households;
  for (const [id, x] of Object.entries(v)) {
    const g = groupOf(tables, LP, id, 'p10wealth');
    if (typeof x.wl === 'number') { H.wl[g] = Math.max(0, Math.min(P10.WL_MAX, Math.round(x.wl))); H.lvlNote[g] = Math.floor(lamOfWl(H.wl[g])); }
    if (typeof x.incE === 'number') H.incE[g] = x.incE;
  }
}

function p10plot(run, v) {
  const { world, tables } = run.sim;
  const LP = labourParams(tables), H = world.households;
  for (const [sid, profs] of Object.entries(v)) {
    const s = tables.states.index.get(sid);
    if (s === undefined) throw new Error(`p10plot: no state "${sid}"`);
    for (const [pid, su] of Object.entries(profs)) {
      const p = LP.ids.indexOf(pid);
      if (p < 0 || !LP.WP[p]) throw new Error(`p10plot: "${pid}" is not a wage profession`);
      H.onPlot[s * LP.nP + p] += Math.max(0, Math.min(su, joblessOf(world, LP, s, p)));
    }
  }
}

function p10staff(run, v) {
  const { world, tables } = run.sim;
  for (const [id, x] of Object.entries(v)) {
    const bd = world.buildings[bOf(world, id, 'p10staff')];
    ensureStaff(world, tables, bd);
    if (typeof x.wage === 'number') bd.wage = x.wage;
    if (Array.isArray(x.emp)) {
      if (x.emp.length !== bd.emp.length) throw new Error(`p10staff: ${id} has ${bd.emp.length} staff lines`);
      bd.emp = x.emp.map(Number);
    }
    if (typeof x.hireRate === 'number') bd.hireRate = x.hireRate;
  }
}

registerScenarioKeys('p10', {
  keys: { p10pin, p10wealth, p10plot, p10staff },
  pseudo: [
    { re: /^buildings\[([^\]]+)\]\.empTotal$/, read: (run, m) => {
      const bd = run.sim.world.buildings.find((x) => x.id === m[1]);
      return bd && Array.isArray(bd.emp) ? bd.emp.reduce((a, x) => a + x, 0) : undefined;
    } },
    { re: /^p10\.(overCap|maxWageStep|coolBreaks|splitErr)$/, read: (run, m) => {
      const W = run.sim.world.labour.wk ?? {};
      return m[1] === 'maxWageStep' ? (W.maxStep ?? 0) : (W[m[1]] ?? 0);
    } },
    { re: /^continent\.onPlot$/, read: (run) => {
      const o = run.sim.world.households.onPlotS;
      return o ? o.reduce((a, x) => a + x, 0) : 0;
    } },
    { re: /^continent\.ret\[([^\]]+)\]$/, read: (run, m) => {
      let r = 0, c = 0;
      for (const bd of run.sim.world.buildings) {
        if (bd.plot || bd.closed || bd.type !== m[1] || !(bd.costE > 0) || bd.ownerType === HOLDER.TREASURY) continue;
        r += bd.capacity * (bd.revE - bd.costE) / bd.costE; c += bd.capacity;
      }
      return c > 0 ? r / c : 0;
    } },
    { re: /^ui\.debtMark\[(\w+)\]$/, read: (run, m) => {
      const w = run.sim.world, N = w.nations, n = run.sim.tables.nations.index.get(m[1]), out = N.outputYear?.[n] ?? 0;
      return out > 0 ? creditLimit(out, reservesMean(w, n)) / out : undefined;   // reserves as their 52-week mean (answer M6)
    } },
  ],
});
