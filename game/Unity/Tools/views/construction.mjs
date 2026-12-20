// This module ships under Runtime/views. Use the browser's queue, eligibility and
// price functions without rerunning the investor forecast for every building.
import { worksQueue } from '../worker/works-queue.js';
import { buildPlan } from '../worker/build-plan.js';
import { check, orderRoom } from '../core/fiscal/statebuild.js';
import { projectCost, projectRate, buildWeeks, crewPerUnit, matPerUnit } from '../core/finance/investment.js';
import { RAIL_TYPE, linesOn, bestLegAt } from '../core/trade/rail.js';
import { legGraph } from '../core/trade/legs.js';
import { isFixedType } from '../core/trade/centre.js';
import { goodShortage } from '../core/market/shortage.js';
import { buildMult } from '../core/politics/principles.js';

export function construction(sim, n) {
  const { tables, world: w } = sim;
  const ctx = { tables, world: { ...w, fiscal: w.fiscal ? { ...w.fiscal } : null } };
  const q = worksQueue(sim, n);
  const { cap, room: budgetRoom, forced } = buildPlan({ sim, me: n }, null);
  const types = tables.buildings.rows.filter(b => !isFixedType(b.id) && crewPerUnit(b) > 0);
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
    states.push({ state, choices });
  }
  return { states, cap, budgetRoom, forced, ...q };
}
