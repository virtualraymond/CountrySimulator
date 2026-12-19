// 5-year consumption memory (specs/P4-population.md s.9; provisional) and the year-end literacy step (R6).
//   E += (realSpend - E) x mf/60 (first month end, or an empty memory: E = realSpend);
//   lsExpect = clamp(4 x (realSpend - E) ÷ E, -2, +2) points (P4-labour adds it to the living standard).
//   Neighbour pull (Press law): E += lit x press x 0.1 x mf/12 x max(0, C_neigh - E); press = 0 until P5 / P6.
//   R6: at the year-end month lit += 0.05 x (schoolRate[s] - lit) with progress.svc.schoolRate when present.

import { POP } from './params.js';
import { meta, groupN } from './state.js';
import { eduStep } from '../progress/public.js';
import { SCHOOLS, EDU, byWealth, groupAccess } from '../progress/schools.js';

/** month(ctx, I, mf, date) */
export function month(ctx, I, mf, date) {
  const { world, tables } = ctx;
  const Pp = world.pop, S = world.dims.nStates, P = meta(tables).nP;
  for (let g = 0; g < S * P; g++) {
    if (!(groupN(world, g) > 0)) { Pp.lsExpect[g] = 0; continue; }
    const rs = I.realSpend[g];
    if (!(Pp.E[g] > 0)) Pp.E[g] = rs;
    else Pp.E[g] += (rs - Pp.E[g]) * mf / POP.E_MEMORY;
    const E = Pp.E[g];
    const v = E > 0 ? POP.LS_EXP_K * (rs - E) / E : 0;
    Pp.lsExpect[g] = Math.max(-POP.LS_EXP_CAP, Math.min(POP.LS_EXP_CAP, v));
  }
  // stage A (the warm-up) keeps the seed literacy: pop.litFrozen is set by tools/stagea.js stageAInit only (never in a game)
  if (date.month === 11 && !Pp.litFrozen) {
    const sr = world.progress?.svc?.schoolRate;
    if (sr && sr.length === S) {
      for (let s = 0; s < S; s++) for (let p = 0; p < P; p++) {
        const g = s * P + p, n = world.states.nation[s];
        // Public Schools and Compulsory Primary School add state_literacy_growth_add (V3 law_public_schools), 12 x it in a year
        const grow = n >= 0 && world.progress?.eduLaw && eduStep(world, n) >= EDU.PUBLIC ? SCHOOLS.LIT_GROWTH : 0;
        // Private Schools: each pop's own access by its wealth (V3 state_education_access_wealth_add), not the state's mean
        const acc = n >= 0 && byWealth(world, n) ? groupAccess(world, tables, n, g) : sr[s];
        Pp.lit[g] = Math.min(1, Math.max(0, Pp.lit[g] + POP.LIT_STEP * (acc - Pp.lit[g]) + grow));
      }
    }
  }
}
