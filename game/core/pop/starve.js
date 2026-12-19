// Starvation and famine, as Victoria 3 defines them (common/defines/00_defines.txt NPops FOOD_SECURITY_STARVATION_THRESHOLD 0.4,
// FOOD_SECURITY_SEVERE_STARVATION_THRESHOLD 0.2, FAMINE_POPULATION_SHARE_IN_STARVATION 0.35, ..._IN_SEVERE_STARVATION 0.15;
// common/static_modifiers/00_code_static_modifiers.txt starvation_penalty / severe_starvation_penalty). docs: design/population-migration.md
// Food security of a group = households.fE (the smoothed fed share) + health and welfare food security. No world import.

import { securityFood } from '../fiscal/socialSecurity.js';

export function foodBonus(world,n) {
  return (world.health?.food?.[n] ?? 0) + securityFood(world,n);
}

import { POP } from './params.js';

/**
 * starvation(fE) -> { level: 0 | 1 | 2, s, births, deaths }: level 1 = starving (fE < 0.4), 2 = severely (fE < 0.2);
 * s = clamp((0.4 - fE) / 0.4, 0, 1); births / deaths = the monthly multipliers of the group (1 when not starving).
 */
export function starvation(fE) {
  const f = Number.isFinite(fE) ? fE : 1;
  const s = Math.max(0, Math.min(1, (POP.STARVE - f) / POP.STARVE));
  if (f < POP.SEVERE) return { level: 2, s, births: 1 - POP.SEVERE_BIRTH * s, deaths: 1 + POP.SEVERE_DEATH * s };
  if (f < POP.STARVE) return { level: 1, s, births: 1 - POP.STARVE_BIRTH * s, deaths: 1 + POP.STARVE_DEATH * s };
  return { level: 0, s: 0, births: 1, deaths: 1 };
}

/** famineOfShares(starving, severe) -> 1 when both shares of the people reach the famine lines, else 0. */
export const famineOfShares = (starving, severe) => (starving >= POP.FAM_SHARE && severe >= POP.FAM_SEVERE ? 1 : 0);

/**
 * stateStarvation(world, s) -> { heads, starving, severe } people (thousands) of state s in groups under the starving / severe
 * lines (starving includes severe), by households.fE; no fE yet -> nobody starves.
 */
export function stateStarvation(world, s) {
  const H = world.households, out = { heads: 0, starving: 0, severe: 0 };
  if (!H?.heads) return out;
  const nP = H.heads.length / world.dims.nStates;
  const food = foodBonus(world,world.states?.nation?.[s] ?? -1);
  for (let p = 0; p < nP; p++) {
    const g = s * nP + p, h = H.heads[g];
    if (!(h > 0)) continue;
    out.heads += h;
    const lv = H.fE ? starvation(H.fE[g] + food).level : 0;
    if (lv >= 1) out.starving += h;
    if (lv >= 2) out.severe += h;
  }
  return out;
}
