// This module ships under Runtime/views. Use the browser's queue, eligibility and
// price functions without rerunning the investor forecast for every building.
import { worksQueue } from '../worker/works-queue.js';
import { buildPlan } from '../worker/build-plan.js';
import { check, orderRoom, isInfra } from '../core/fiscal/statebuild.js';
import { projectCost, projectRate, buildWeeks, crewPerUnit, matPerUnit } from '../core/finance/investment.js';
import { RAIL_TYPE, linesOn, bestLegAt } from '../core/trade/rail.js';
import { legGraph } from '../core/trade/legs.js';
import { isFixedType } from '../core/trade/centre.js';
import { goodShortage } from '../core/market/shortage.js';
import { buildMult } from '../core/politics/principles.js';

// Mirror the host's site history without retaining complete world snapshots.
import { HOLDER } from '../core/money.js';
const work = new WeakMap(), history = new WeakMap();
export function trends(sim) {
  return {
    projectWork:site=>work.get(site),
    series({field,index,weeks=52}) {
      const samples = history.get(sim).slice(-weeks);
      return {field,fromWeek:sim.world.week-samples.length+1,values:[samples.map(row=>row[field][index] ?? null)]};
    }
  };
}
export function recordWork(sim) {
  const w = sim.world, count = w.dims.nNations;
  const conGov = new Float32Array(count), conPriv = new Float32Array(count);
  for (const site of w.invest?.constructionReceipts ?? w.sites ?? []) {
    const n = w.states.nation[site.state];
    if (!(n >= 0) || site.done || site.abandoned || !(site.payLast > 0)) continue;
    (site.ownerType === HOLDER.TREASURY && site.purpose === 'state' ? conGov : conPriv)[n] += site.payLast;
  }
  const samples = history.get(sim) ?? [];
  samples.push({conGov,conPriv,price:Float32Array.from(w.markets.price),
    ownersCash:Float32Array.from(w.nations.ownersCash),treasury:Float32Array.from(w.nations.treasury),
    debt:Float32Array.from(w.nations.debt ?? [])});
  if (samples.length > 52) samples.shift();
  history.set(sim,samples);
  for (const site of sim.world.sites ?? []) {
    if (site.done || site.abandoned || !site.age) continue;
    const recent = work.get(site) ?? [];
    recent.push(site.cpLast ?? 0);
    if (recent.length > 4) recent.shift();
    work.set(site,recent);
  }
}

export function construction(sim, n, returns = false) {
  const { tables, world: w } = sim;
  const ctx = { tables, world: { ...w, fiscal: w.fiscal ? { ...w.fiscal } : null } };
  const hist = trends(sim);
  // worksQueue calls projectWork once per moving site, in output order.
  // Keep its identity even for identical levels of one building. Give the
  // browser reader no rolling history, leaving the average to the player.
  const moving = [];
  const q = worksQueue(sim, n, { ...hist, projectWork(site) { moving.push(site); } }, returns);
  let i = 0;
  q.sites = q.sites.map(({ weeksLeft, pace, paceWeeks, allWeeks, ...row }) => {
    // Stopped or complete projects have no recent-pace estimate.
    if (weeksLeft == null) return row;
    const site = moving[i++];
    return { ...row, workLeft: site.crewWeeks - site.workDone,
      weeklyWork: hist.projectWork(site)?.slice() ?? [site.cpLast] };
  });
  const { cap, room: budgetRoom, forced } = buildPlan({ sim, me: n, hist }, null);
  const types = tables.buildings.rows.filter(b => !isFixedType(b.id) && crewPerUnit(b) > 0);
  // Same state totals as snapshot.sOutput, smodel.gdpYear and smodel.popOf.
  const output = new Float64Array(w.dims.nStates), builtByType = {};
  for (const b of w.buildings) {
    output[b.state] += (b.acct?.revenue ?? 0) - (b.acct?.inputs ?? 0);
    if (w.states.nation[b.state] === n)
      builtByType[b.type] = (builtByType[b.type] ?? 0) + ((b.plot ? b.built : b.levels) ?? 0);
  }
  const heads = w.households?.heads, professions = tables.professions?.rows.length ?? 0;
  const later = {}, sold = [], missing = {};
  const count = tables.techs?.rows.length ?? 0;
  const unknown = id => count && w.nations.tech && w.nations.tech[n * count + tables.techs.index.get(id)] !== 1;
  for (const b of types) {
    missing[b.id] = (b.unlockTechs ?? []).filter(unknown);
    if (w.nations.econ?.[n] === 1 && !isInfra(tables, b.id)) sold.push(b.id);
  }
  for (const method of tables.methods?.rows ?? []) {
    for (const id of method.needs ?? []) if (unknown(id)) {
      const ids = later[method.building] ??= [];
      if (!ids.includes(id)) ids.push(id);
    }
  }
  const states = [];
  for (let s = 0; s < w.dims.nStates; s++) {
    if (w.states.nation[s] !== n) continue;
    const state = tables.states.rows[s].id;
    const rate = projectRate(w, tables, s);
    const choices = types.map(b => {
      const type = b.id;
      const reason = w.fiscal ? check(ctx, n, { state, type, size: 1 }) : 'no_fiscal';
      const rail = type === RAIL_TYPE && linesOn(w, tables);
      const link = rail ? bestLegAt(w, tables, s) : null;
      const leg = link?.leg ?? null;
      const end = link ? tables.states.rows[link.end ? legGraph(tables).from[leg] : legGraph(tables).to[leg]].id : null;
      const scale = buildMult(w, type, s);
      const cost = rail && !link ? null : projectCost(ctx, type, s, link?.size ?? 1);
      const weeks = buildWeeks(crewPerUnit(b) * scale, rate);
      const room = rail ? null : orderRoom(ctx, s, type);
      const materials = cost == null ? [] : matPerUnit(tables, b).map(m => ({
        good: m.id, qty: m.q * (link?.size ?? 1) * scale, shortage: goodShortage(w, tables, s, m.g)
      }));
      return { type, reason, leg, end, cost, weeks, room: Number.isFinite(room) ? room : null, materials };
    });
    const population = professions && heads?.length >= (s + 1) * professions
      ? heads.slice(s * professions, (s + 1) * professions).reduce((a, b) => a + (b || 0), 0) : null;
    states.push({ state, choices, population, gdp: output[s] * 52 });
  }
  return { states, later, sold, missing, builtByType, cap, budgetRoom, forced, ...q };
}
