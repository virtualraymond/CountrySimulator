// buildingCore(store, A, b, i) -> the facts both building models share (screens/bmodel.js siteModel, screens/building.js registryModel).
// One place reads the snapshot arrays for a building's levels, level limit, staffing, profit, owner and flags, so the Buildings
// list, the State tab and the Building page cannot disagree (BACKLOG UI, 19 Dec 2026). Pure.
import { ok } from './fmt.js';
import { levelsAt } from './levels.js';

const clamp01 = (v) => (ok(v) ? Math.max(0, Math.min(1, v)) : null);

/** limit: the most levels the building may reach (bMax; null when unlimited), never the building's own capacity. */
export function buildingCore(A, b, i) {
  const emp = A.bEmp?.[i], need = A.bNeed?.[i], own = A.bOwn?.[i] ?? 0;   // own: 0 private, 1 treasury, 2 foreign
  return {
    i, id: b.id, type: b.type, state: b.state, plot: !!b.plot || b.type === 'plots',
    levels: levelsAt(A, b, i), limit: A.bMax?.[i] >= 0 ? A.bMax[i] : null,
    emp, need, staff: ok(emp) && ok(need) && need > 0 ? clamp01(emp / need) : null,
    profit: A.bProfit?.[i], run: A.bRun?.[i], reserve: A.bReserve?.[i], cash: A.bCash?.[i], own,
    closed: !!A.bClosed?.[i], mothballed: !!A.bMothballed?.[i], short: !!A.bShort?.[i], strike: !!A.bStrike?.[i],
  };
}
