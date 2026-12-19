import { securityEffects } from '../politics/security.js';
import { resizeMood } from '../politics/loyalty.js';
// Famine counters (weekly), births, deaths, ageing and the net natural cap (monthly): specs/P4-population.md s.5.
// Births, deaths and ageing move no money (cash per head of the group changes).

import { POP, HOUSING, COL, NCOL_FLOW } from './params.js';
import { meta, groupN } from './state.js';
import { foodBonus, starvation, stateStarvation, famineOfShares } from './starve.js';
import { fedWeek, pinOf } from './inputs.js';
import { weekWatch } from './distress.js';
import { solOf } from '../people.js';
import { partsOf, stepGroupsOf, stepRow } from '../pm.js';
import { recipeOf } from '../production.js';
import { fx as principleFx } from '../politics/principles.js';
import { mortMult } from '../progress/health.js';
import { conditionsOf, conditionsMult } from '../politics/workplace.js';

export { starvation };
const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

const G = POP.V3_GROWTH;
const BIRTH_T = G.MAX_BIRTH * G.TRANS_BIRTH_MULT;                                        // birthrate_at_transition
const RATE_EQ = G.EQ_SOL * ((BIRTH_T - G.MAX_BIRTH) / G.TRANS_SOL) + G.MAX_BIRTH;          // rate_at_equilibrium
const BIRTH_GM = (G.MAX_SOL - G.TRANS_SOL) * ((G.MIN_BIRTH - BIRTH_T) / (G.STABLE_SOL - G.TRANS_SOL)) + BIRTH_T;
const MORT_GM = BIRTH_GM * G.MAX_GROWTH_MORT_MULT;                                        // mortality_at_growth_max

/**
 * v3Birth(sol) -> Victoria 3's base birthrate a month at standard of living sol (V3 points; defines "Pop Growth Constants"
 * pseudo algorithm): MAX_BIRTH up to the transition SoL 10 (V3's slope there is 0), then linear to MIN_BIRTH at SoL 25.
 */
export function v3Birth(sol) {
  if (sol < G.TRANS_SOL) return sol * ((BIRTH_T - RATE_EQ) / G.TRANS_SOL) + G.MAX_BIRTH;
  if (sol < G.STABLE_SOL) return BIRTH_T + (sol - G.TRANS_SOL) * (G.MIN_BIRTH - BIRTH_T) / (G.STABLE_SOL - G.TRANS_SOL);
  return G.MIN_BIRTH;
}

/**
 * v3Mortality(sol) -> Victoria 3's base mortality a month at sol: MAX_MORT at 0 down to the equilibrium rate at SoL 5,
 * to 0.35 x the birthrate at SoL 15, to MIN_MORT at SoL 25 (linear pieces, as V3's pseudo algorithm).
 */
export function v3Mortality(sol) {
  if (sol < G.EQ_SOL) return G.MAX_MORT + sol * (RATE_EQ - G.MAX_MORT) / G.EQ_SOL;
  if (sol < G.MAX_SOL) return RATE_EQ + (sol - G.EQ_SOL) * (MORT_GM - RATE_EQ) / (G.MAX_SOL - G.EQ_SOL);
  if (sol < G.STABLE_SOL) return MORT_GM + (sol - G.MAX_SOL) * (G.MIN_MORT - MORT_GM) / (G.STABLE_SOL - G.MAX_SOL);
  return G.MIN_MORT;
}

/**
 * famineWeek(ctx): weekly, per state: the month fed sum per group, then this week's famine flag (pop.famState) = Victoria 3's
 * definition: at least FAM_SHARE of the state's people in groups starving (households.fE under STARVE) and at least FAM_SEVERE
 * severely (under SEVERE). No counters, no lag. The flag turning on raises the famine alert (and a reason), turning off a 'fed' reason.
 */
export function famineWeek(ctx) {
  const { world, tables } = ctx;
  weekWatch(ctx);                                  // DEPEASANTING s.7: weeks below Subsistence (distress emigration)
  const M = meta(tables), Pp = world.pop, S = world.dims.nStates, P = M.nP;
  if (!Pp.famState || Pp.famState.length !== S) Pp.famState = new Uint8Array(S);   // saves from before the state flag
  for (let s = 0; s < S; s++) {
    for (let p = 0; p < P; p++) {
      const g = s * P + p;
      if (groupN(world, g) > 0) Pp.fedSum[g] += fedWeek(world, tables, s, p);
    }
    const st = stateStarvation(world, s);
    const on = st.heads > 0 && famineOfShares(st.starving / st.heads, st.severe / st.heads) ? 1 : 0;
    if (on !== Pp.famState[s]) { Pp.famState[s] = on; note(ctx, s, on ? 'famine' : 'fed', st); }
  }
}

function note(ctx, s, act, st) {
  const { tables } = ctx;
  const sid = tables.states.rows[s].id, starving = st.starving / st.heads, severe = st.severe / st.heads;
  ctx.reason({ kind: 'pop', actor: { type: 'state', id: sid }, act, target: { type: 'state', id: sid }, amount: starving,
    because: [{ factor: 'starving', value: starving }, { factor: 'severe', value: severe }] });
  if (act === 'famine') ctx.alert({ kind: 'famine', state: sid, starving, severe, fed: 1 - starving });
}

/**
 * workMortality(world, tables, M) -> Float64Array(nStates x nP): per group, Σ over the buildings it works in of their extra
 * mortality x the workers employed there, divided by the group's working-age people: the share by which its death rate rises.
 * A building's extra mortality for a profession = its method steps' (step.mortality, Victoria 3's building_<pop>_mortality_mult,
 * e.g. Worker exploitation) + V3's Dangerous Working Conditions for its building group and that profession x what the nation's
 * Workplace Safety institution leaves of them (politics/workplace.js conditionsOf, conditionsMult).
 * The whole group (families too) dies faster, as a V3 pop does.
 */
export function workMortality(world, tables, M) {
  const S = world.dims.nStates, P = M.nP, out = new Float64Array(S * P);
  if (!tables.methodsteps) return out;
  const profRows = tables.professions?.rows ?? [];
  for (const bd of world.buildings) {
    if (bd.closed || bd.plot || !Array.isArray(bd.emp)) continue;
    const parts = partsOf(tables, bd.method);
    if (!parts) continue;
    let m = 0;
    for (const g of stepGroupsOf(tables, parts.type)) m += (parts[g] ? stepRow(tables, parts[g])?.mortality : 0) || 0;
    const wc = conditionsMult(world, world.states.nation[bd.state]);
    const staff = recipeOf(tables, bd).staff;
    for (let l = 0; l < staff.length; l++) {
      const id = profRows[staff[l].prof]?.id, p = M.ids.indexOf(id), x = m + wc * conditionsOf(bd.type, id);
      if (p >= 0 && bd.emp[l] > 0 && x > 0) out[bd.state * P + p] += x * bd.emp[l];
    }
  }
  const n = world.pop.n;
  for (let g = 0; g < S * P; g++) out[g] = out[g] > 0 && n[g * 3 + 1] > 0 ? Math.min(1, out[g] / n[g * 3 + 1]) : 0;
  return out;
}

/**
 * month(ctx, I, C, mf): births, deaths (net cap), ageing for every group with people (s.5.2-5.5).
 * C: city.update result (cityShare, svCity per state). Writes pop.n, pop.dRate, flows.pop born / died.
 */
export function month(ctx, I, C, mf) {
  const { world, tables } = ctx;
  const M = meta(tables), Pp = world.pop, S = world.dims.nStates, P = M.nP, n = Pp.n;
  const fl = world.flows.pop, nat = world.states.nation;
  const k = mf / 12;
  const wm = workMortality(world, tables, M);   // working conditions (V3 building mortality: method steps and Dangerous Working Conditions)
  for (let s = 0; s < S; s++) {
    let workers = 0;
    for (let p = 0; p < P; p++) workers += n[(s * P + p) * 3 + 1] * M.pw[p];
    const fl0 = Pp.freeLand[s];
    const frontier = 1 + POP.FRONTIER * (fl0 > 0 ? (workers > 0 ? Math.min(1, fl0 / (0.1 * workers)) : 1) : 0);
    const pcs = pinOf(world, tables, 'cityShare', s);
    const cs = pcs !== undefined ? pcs : C.cityShare[s];
    const slumK = world.nations.housing[nat[s]] === HOUSING.CODES ? POP.SLUM_D_CODES : POP.SLUM_D;
    const policing = securityEffects(world,nat[s]).mortality * (world.politics?.unrest?.[s] ?? 0);
    const pr = principleFx(world, nat[s], 'mortality');          // Power Bloc principles: Food standardization (state_mortality_mult)
    const food = foodBonus(world,nat[s]);
    const born = new Float64Array(P);
    for (let p = 0; p < P; p++) {
      const g = s * P + p, o = g * 3;
      const N = n[o] + n[o + 1] + n[o + 2];
      if (!(N > 0)) { Pp.dRate[g] = 0; continue; }
      const c = M.prof[p];
      const pfe = pinOf(world, tables, 'fed', s, p);
      const fE = pfe !== undefined ? pfe : world.households.fE ? world.households.fE[g] : 1, hunger = starvation(fE + food);   // V3 starvation_penalty by food security
      // standard of living in V3 points (starvation is applied separately); a group with no spending level yet sits at V3's equilibrium SoL
      const ps = pinOf(world, tables, 'sol', s, p);
      const sol = ps !== undefined ? ps : (world.households.wl?.[g] > 0 ? solOf(world, g) : G.EQ_SOL);
      // per thousand a year: V3's monthly rate x 12,000
      const B = v3Birth(sol) * 12000 * hunger.births * (1 - POP.LIT_B * Pp.lit[g]) * (1 - POP.CITY_B * cs) * frontier * c.births;
      let births = B / 1000 * N * k;
      // city death factor (s.5.3): city groups 1.25 (1 + 0.2 slumShare); servants by svCity; country 1 (no sanitation cover, as V3)
      const cityF = POP.CITY_D;
      let fC = 1;
      if (c.city === 1 && !c.ownHouse) {
        const slumShare = N > 0 ? Pp.slum[g] / N : 0;
        fC = cityF * (1 + slumK * slumShare);
      } else if (c.city === 'sv') fC = C.svCity[s] * cityF + (1 - C.svCity[s]);
      // deaths follow the standard of living, not the food eaten (V3 mortality by SoL x starvation x our factors)
      // V3 state_mortality_mult adds up: the principle, the Health System's level and its wealth term (sol stands for wealth)
      const mort = Math.max(0, 1 + pr + policing + mortMult(world, nat[s], sol));
      const D = v3Mortality(sol) * 12000 * hunger.deaths * fC * (1 + wm[g]) * mort;
      Pp.dRate[g] = D;
      const d = [0, 0, 0];
      let deaths = 0;
      for (let a = 0; a < 3; a++) { d[a] = POP.MAGE[a] * D / 1000 * n[o + a] * k; deaths += d[a]; }
      // net cap on births - normal deaths (epidemic deaths are outside it, DE11)
      const lo = POP.NET_LO * N * k, hi = POP.NET_HI * N * k;
      if (births - deaths < lo && deaths > 0) {
        const kk = (births - lo) / deaths;
        for (let a = 0; a < 3; a++) d[a] *= kk;
        deaths = births - lo;
      } else if (births - deaths > hi) births = deaths + hi;
      for (let a = 0; a < 3; a++) { n[o + a] = Math.max(0, n[o + a] - d[a]); }
      resizeMood(world.politics,g,N,n[o]+n[o+1]+n[o+2]);
      const to = c.birthsTo === 'hands' && M.ha >= 0 ? M.ha : p;
      born[to] += births;
      fl[s * NCOL_FLOW + COL.BORN] += births;
      fl[s * NCOL_FLOW + COL.DIED] += deaths;
    }
    for (let p = 0; p < P; p++) {
      const o = (s * P + p) * 3;
      // ageing after deaths (s.5.5): child -> work 0.049 a year, work -> old 0.013 a year; this month's newborn
      // join the children after ageing (they are 0 years old)
      const up1 = POP.UP_CHILD * n[o] * k, up2 = POP.UP_WORK * n[o + 1] * k;
      const before = n[o]+n[o+1]+n[o+2];
      resizeMood(world.politics,s*P+p,before,before+born[p],born[p]);
      n[o] += born[p] - up1; n[o + 1] += up1 - up2; n[o + 2] += up2;
    }
  }
}
