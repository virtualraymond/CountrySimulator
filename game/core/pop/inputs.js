// The only reader of P4-labour fields (specs/P4-population.md s.3; R2, R5). Every value has the spec's fallback, so
// this package runs on the wave-0 façade stand-ins until P4-labour merges. Scenario pins (pop.pin) override inputs:
//   pop.pin = { <input>: { <key>: value } }, key = "<stateId>:<profId>" | "<stateId>" | "*:<profId>" | "*"
//   (most specific first). Inputs: wage (per worker per month), jobless (jobless share of working-age 0..1),
//   openings (workers), fed (weekly fed share), lit, realSpend, realIncome, r (realIncome ÷ ref, births), ls, level,
//   yeomanShare, plotIncome, rent (lodging price), and the state values cityShare, housed, places, cov, traffic,
//   pressure (city.js), spendWeek (spending per head per week).

import { meta } from './state.js';
import { landOf, plotWorkers } from '../labour/plots.js';
import { wageWeek, incomeWeek, cpi as facadeCpi, fed as facadeFed, famineFactor } from '../people.js';

const MONTH = 52 / 12;

/** pinOf(world, tables, name, s, p = -1) -> pinned value or undefined. */
export function pinOf(world, tables, name, s, p = -1) {
  const pin = world.pop?.pin?.[name];
  if (!pin) return undefined;
  const sid = tables.states.rows[s].id, pid = p >= 0 ? meta(tables).ids[p] : null;
  if (pid !== null && pin[`${sid}:${pid}`] !== undefined) return pin[`${sid}:${pid}`];
  if (pin[sid] !== undefined) return pin[sid];
  if (pid !== null && pin[`*:${pid}`] !== undefined) return pin[`*:${pid}`];
  return pin['*'];
}

const hasLabour = (world) => world.labour?.wage instanceof Float64Array && world.labour.wage.length === world.households.cash.length;

/** wageOf(world, tables, s, p) -> going wage per worker per month (cottagers plot income; P/G income per head). */
export function wageOf(world, tables, s, p) {
  const pin = pinOf(world, tables, 'wage', s, p);
  if (pin !== undefined) return pin;
  const M = meta(tables), g = s * M.nP + p;
  if (hasLabour(world)) {
    if (p === M.pr || p === M.ge) return incomeWeek(world, s, p) * MONTH;
    return world.labour.wage[g] * MONTH;
  }
  if (p === M.pr || p === M.ge) return incomeWeek(world, s, p) * MONTH;
  return (M.test ? wageWeek(world, tables, s, -1) * M.wageMult[p] : wageWeek(world, tables, s, p)) * MONTH;
}

/** fedWeek(world, tables, s, p) -> this week's staple fed share of group (s, p). */
export function fedWeek(world, tables, s, p) {
  const pin = pinOf(world, tables, 'fed', s, p);
  if (pin !== undefined) return pin;
  const g = s * meta(tables).nP + p, ff = world.households.foodFill;
  if (ff instanceof Float64Array && ff.length === world.households.cash.length) return ff[g];
  return facadeFed(world, s, p);
}

/** lodgingPrice(world, tables, s) -> price of a lodging place-month (0 without a lodging service; pin rent). */
export function lodgingPrice(world, tables, s) {
  const pin = pinOf(world, tables, 'rent', s);
  if (pin !== undefined) return pin;
  const M = meta(tables);
  return M.lodging >= 0 ? world.services.price[s * M.nK + M.lodging] : 0;
}

/**
 * read(ctx) -> I: per group g = s x nP + p (F64 G) wage, u (jobless share), openings, fed (month mean), lit,
 * realSpend, realIncome, ls, level, spendWeek; per state (F64 S) wfh (farmhand wage), plotIncome, yeomanShare, rent;
 * hhId(s, p) (HOLDER.HOUSEHOLDS id). Units in the header of params.js.
 */
export function read(ctx) {
  const { world, tables } = ctx;
  const M = meta(tables), Pp = world.pop, S = world.dims.nStates, P = M.nP, G = S * P;
  const H = world.households, L = hasLabour(world) ? world.labour : null;
  const F = () => new Float64Array(G);
  const I = { wage: F(), u: F(), openings: F(), fed: F(), lit: Pp.lit, realSpend: F(), realIncome: F(), ls: F(), level: F(),
    spendWeek: F(), wfh: new Float64Array(S), plotIncome: new Float64Array(S), yeomanShare: new Float64Array(S),
    rent: new Float64Array(S), cpi: new Float64Array(S), plotRoom: new Float64Array(S), hhId: (s, p) => s * P + p };
  const weeks = Pp.weeksAcc > 0 ? Pp.weeksAcc : 1;
  const n = Pp.n;
  const own = (k, g) => (H[k] instanceof Float64Array && H[k].length === G ? H[k][g] : undefined);
  for (let s = 0; s < S; s++) {
    const c = facadeCpi(world, s) || 1;
    I.cpi[s] = c;
    I.rent[s] = lodgingPrice(world, tables, s);
    let budget = 0, heads = 0;
    for (let p = 0; p < P; p++) { const g = s * P + p; budget += H.budget[g]; heads += n[g * 3] + n[g * 3 + 1] + n[g * 3 + 2]; }
    const stateSpend = heads > 0 ? budget * MONTH / heads : 0;     // stand-in: the state's spending per head per month
    for (let p = 0; p < P; p++) {
      const g = s * P + p, o = g * 3;
      const N = n[o] + n[o + 1] + n[o + 2], work = n[o + 1];
      I.wage[g] = wageOf(world, tables, s, p);
      let u = 0;
      if (L && work > 0 && own('employed', g) !== undefined && p !== M.co && p !== M.pr && p !== M.ge) {
        const W = work * M.pw[p];
        u = W > 0 ? Math.max(0, W - H.employed[g]) / W : 0;
      }
      const pu = pinOf(world, tables, 'jobless', s, p);
      I.u[g] = Math.min(1, Math.max(0, pu !== undefined ? pu : u));
      let open = 0;
      if (L?.vacant) open = L.vacant[g];                                        // posts asked for and not filled (not every post a building could hold)
      else if (L && L.openProd && L.hired) open = Math.max(0, L.openProd[g] - L.hired[g]);
      const po = pinOf(world, tables, 'openings', s, p);
      I.openings[g] = po !== undefined ? po : open;
      const pf = pinOf(world, tables, 'fed', s, p);
      I.fed[g] = pf !== undefined ? pf : Pp.fedSum[g] / weeks;
      const rsOwn = own('realSpend', g);
      const prs = pinOf(world, tables, 'realSpend', s, p);
      I.realSpend[g] = prs !== undefined ? prs : rsOwn !== undefined ? rsOwn : stateSpend / c;
      const incOwn = own('incomeLast', g);
      const pri = pinOf(world, tables, 'realIncome', s, p);
      I.realIncome[g] = pri !== undefined ? pri
        : incOwn !== undefined && N > 0 ? incOwn * MONTH / N / c
          : (N > 0 ? I.wage[g] * work * M.pw[p] / N : I.wage[g] * M.pw[p] * 0.56) / c;
      const lvOwn = own('level', g);
      const plv = pinOf(world, tables, 'level', s, p);
      I.level[g] = plv !== undefined ? plv : lvOwn !== undefined ? lvOwn : 2;
      const pls = pinOf(world, tables, 'ls', s, p);
      const slumShare = Pp.city[g] > 0 ? Pp.slum[g] / Pp.city[g] : 0;
      I.ls[g] = pls !== undefined ? pls : lvOwn !== undefined ? famineFactor(world, g) * (5 * lvOwn - 1.5 * slumShare) : 7;   // V3WAY s.4: x phi
      const psw = pinOf(world, tables, 'spendWeek', s, p);
      I.spendWeek[g] = psw !== undefined ? psw : I.realSpend[g] * c / MONTH;
      const plit = pinOf(world, tables, 'lit', s, p);
      if (plit !== undefined) Pp.lit[g] = plit;
    }
    I.wfh[s] = M.ha >= 0 ? I.wage[s * P + M.ha] : I.wage[s * P];
    const ppi = pinOf(world, tables, 'plotIncome', s);
    I.plotIncome[s] = ppi !== undefined ? ppi : (L && M.co >= 0 ? L.wage[s * P + M.co] * MONTH : I.wfh[s]);
    const pys = pinOf(world, tables, 'yeomanShare', s);
    const tier = L?.yeomanShare;
    I.yeomanShare[s] = pys !== undefined ? pys : tier instanceof Float64Array ? tier[s] : 0;
    // free plot jobs (su): the state's plot land less the peasants working it; a newcomer is a Peasant only on one of these
    const ppr = pinOf(world, tables, 'plotRoom', s);
    I.plotRoom[s] = ppr !== undefined ? ppr : L && M.co >= 0 && H.onPlot ? Math.max(0, landOf(world, tables, s) - plotWorkers(world, tables, s, L.coOwnS?.[s] ?? 0)) : 0;
  }
  return I;
}

/**
 * lowerJobs(ctx) -> [{ s, p, q, workers }]: workers of profession p in a lower job q for 13+ weeks (P4-labour hook,
 * D5). P4-labour puts the list in ctx.scratch.lowerJobs (the world holds plain data only); none until then.
 */
export function lowerJobs(ctx) {
  const l = ctx.scratch?.lowerJobs;
  return Array.isArray(l) ? l : [];
}
