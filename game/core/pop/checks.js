// Ledger checks of P4-population (specs/P4-population.md s.11; R18): PHASE4 additions.
//   people:       per state ΔΣn = born - died - diedEpi + in - out - emig + immig + returned (flows.pop, this week)
//   people-moves: Σ_s in = Σ_s out
//   people-ok:    every pop.n cell finite and >= 0 (moves never take more than a cell holds)

import { near } from '../ledger.js';
import { COL, NCOL_FLOW } from './params.js';

const stateSums = (world) => {
  const S = world.dims.nStates, P = world.pop.nP, n = world.pop.n, out = new Float64Array(S);
  for (let s = 0; s < S; s++) for (let i = s * P * 3; i < (s + 1) * P * 3; i++) out[s] += n[i];
  return out;
};

export const peopleCheck = {
  id: 'people',
  begin(world) { return world.pop ? stateSums(world) : null; },
  end(world, tables, memo) {
    if (!memo) return [];
    const now = stateSums(world), fl = world.flows.pop, out = [];
    for (let s = 0; s < now.length; s++) {
      const f = (c) => fl[s * NCOL_FLOW + c];
      const exp = memo[s] + f(COL.BORN) - f(COL.DIED) - f(COL.EPI) + f(COL.IN) - f(COL.OUT) - f(COL.EMIG) + f(COL.IMMIG) + f(COL.RET);
      if (!near(exp, now[s], 1e-9)) {
        out.push({ check: 'people', week: world.week, holder: `state:${tables.states.rows[s].id}`, expected: exp, actual: now[s] });
        break;
      }
    }
    return out;
  },
};

export const peopleMovesCheck = {
  id: 'people-moves',
  begin() { return null; },
  end(world) {
    if (!world.pop) return [];
    const fl = world.flows.pop, S = world.dims.nStates;
    let tin = 0, tout = 0;
    for (let s = 0; s < S; s++) { tin += fl[s * NCOL_FLOW + COL.IN]; tout += fl[s * NCOL_FLOW + COL.OUT]; }
    return near(tin, tout, 1e-9) ? [] : [{ check: 'people-moves', week: world.week, holder: 'continent', expected: tout, actual: tin }];
  },
};

export const peopleOkCheck = {
  id: 'people-ok',
  begin() { return null; },
  end(world, tables) {
    if (!world.pop) return [];
    const n = world.pop.n, P = world.pop.nP;
    for (let i = 0; i < n.length; i++) {
      if (Number.isFinite(n[i]) && n[i] >= -1e-9) continue;
      const g = Math.floor(i / 3), s = Math.floor(g / P), p = g % P;
      return [{ check: 'people-ok', week: world.week, holder: `state:${tables.states.rows[s]?.id} profession:${tables.professions?.rows[p]?.id ?? p} age:${i % 3}`,
        expected: 'finite and >= 0', actual: n[i] }];
    }
    return [];
  },
};

export const PEOPLE_CHECKS = Object.freeze([peopleCheck, peopleMovesCheck, peopleOkCheck]);
