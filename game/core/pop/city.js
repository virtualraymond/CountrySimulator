// Cities, Lodging places, slums, sanitation cover, disease pressure, rent memory and the Housing-law rent cap
// (specs/P4-population.md s.6.1-6.4). Lodging unit = 1 place-month per thousand people (DE7). Where no lodging service
// exists (test model) there are no slums and crowding is 1, unless a scenario pins places / housed.

import { POP, HOUSING, SLUM_ORDER, RENT_PAYERS } from './params.js';
import { meta } from './state.js';
import { pinOf, lodgingPrice } from './inputs.js';
import { recipeOf } from '../production.js';
import { registerHooks } from '../hooks.js';

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
const SAN_TYPE = 'sanitation_works';

/** placesOf(world, tables, s) -> H: Σ lodging buildings' capacity x lodging output a month (thousand places). */
export function placesOf(world, tables, s) {
  const M = meta(tables);
  if (M.lodging < 0) return 0;
  let h = 0;
  for (const b of world.buildings) {
    if (b.state !== s || !(b.capacity > 0)) continue;
    for (const o of recipeOf(tables, b).outputs) {
      if (o.item.kind === 'service' && o.item.idx === M.lodging) h += b.capacity * o.perCap * 52 / 12;
    }
  }
  return h;
}

/** sanitationLevels(world, tables, s) -> Σ sanitation_works levels x run (test model: jobs ÷ jobsPerLevel). */
export function sanitationLevels(world, tables, s) {
  const row = tables.buildings?.rows?.[tables.buildings.index.get(SAN_TYPE)];
  const per = !tables.methods && row?.jobsPerLevel > 0 ? row.jobsPerLevel : 1;
  let lv = 0;
  for (const b of world.buildings) if (b.state === s && b.type === SAN_TYPE && b.capacity > 0) lv += b.capacity / per * b.run;
  return lv;
}

/**
 * cityPeople(world, tables, s) -> share of s's people who live in towns by the rule update() uses (city professions,
 * plus servants in the town share of beds). Read-only, for reports: people.cityShare (Σ pop.city = rent payers ÷
 * households heads) is a different number and can pass 1 (open point for Raymond, 17 Dec).
 */
export function cityPeople(world, tables, s) {
  const Pp = world.pop;
  if (!Pp?.on || !Pp.n) return 0;
  const M = meta(tables), P = M.nP, n = Pp.n;
  const Ng = (p) => { const o = (s * P + p) * 3; return n[o] + n[o + 1] + n[o + 2]; };
  let bedsCity = 0, bedsAll = 0, Ns = 0, Pc = 0;
  for (let p = 0; p < P; p++) { const c = M.prof[p], N = Ng(p); Ns += N; if (c.beds > 0) { bedsAll += N * c.beds; if (c.city === 1) bedsCity += N * c.beds; } }
  const sv = bedsAll > 0 ? bedsCity / bedsAll : 0;
  for (let p = 0; p < P; p++) { const c = M.prof[p], N = Ng(p); Pc += c.city === 1 ? N : c.city === 'sv' ? sv * N : 0; }
  return Ns > 0 ? Pc / Ns : 0;
}

/**
 * seedCity(world, tables): the start's rent payers (pop.city), by the rule update() applies at every month end, so towns buy
 * lodging from week 1. Without it no one paid rent until the first month end: lodging went unsold for four weeks, its
 * price fell to the floor, and the rent memory started there.
 */
export function seedCity(world, tables) {
  const Pp = world.pop;
  if (!Pp?.on || !Pp.n || !Pp.city) return;
  const M = meta(tables), P = M.nP, S = world.dims.nStates, n = Pp.n;
  const payer = new Uint8Array(P);
  for (const id of RENT_PAYERS) { const p = M.ids.indexOf(id); if (p >= 0) payer[p] = 1; }
  for (let s = 0; s < S; s++) for (let p = 0; p < P; p++) {
    const g = s * P + p, o = g * 3;
    Pp.city[g] = payer[p] ? n[o] + n[o + 1] + n[o + 2] : 0;
  }
}

/**
 * update(ctx, I, mf) -> C (I.first: the first month end, rent memory starts at the price) = { svCity, Pc, Pr, Ps, cityShare } (F64 S). Writes pop.city, slum, places, cov, crowd,
 * pressure, rentAvg, rentCap (s.6.1-6.4).
 */
export function update(ctx, I, mf) {
  const { world, tables } = ctx;
  const M = meta(tables), Pp = world.pop, S = world.dims.nStates, P = M.nP, n = Pp.n;
  const F = () => new Float64Array(S);
  const C = { svCity: F(), Pc: F(), Pr: F(), Ps: F(), cityShare: F() };
  let tMean = 0;
  for (let s = 0; s < S; s++) tMean += Pp.trafficAcc[s];
  tMean /= S;
  const payer = new Uint8Array(P);
  for (const id of RENT_PAYERS) { const p = M.ids.indexOf(id); if (p >= 0) payer[p] = 1; }
  for (let s = 0; s < S; s++) {
    const Ng = (p) => { const o = (s * P + p) * 3; return n[o] + n[o + 1] + n[o + 2]; };
    let bedsCity = 0, bedsAll = 0, Ns = 0;
    for (let p = 0; p < P; p++) {
      const c = M.prof[p], N = Ng(p);
      Ns += N;
      if (c.beds > 0) { bedsAll += N * c.beds; if (c.city === 1) bedsCity += N * c.beds; }
    }
    const sv = bedsAll > 0 ? bedsCity / bedsAll : 0;
    C.svCity[s] = sv;
    let Pc = 0, Pr = 0, fedW = 0;
    for (let p = 0; p < P; p++) {
      const g = s * P + p, c = M.prof[p], N = Ng(p);
      const pc = c.city === 1 ? N : c.city === 'sv' ? sv * N : 0;
      Pc += pc;
      fedW += pc * I.fed[g];
      Pp.city[g] = payer[p] ? N : 0;
      Pr += Pp.city[g];
      Pp.slum[g] = 0;
    }
    C.Pc[s] = Pc; C.Pr[s] = Pr; C.cityShare[s] = Ns > 0 ? Pc / Ns : 0;
    // places and slums (s.6.2)
    const pinH = pinOf(world, tables, 'places', s), pinHoused = pinOf(world, tables, 'housed', s);
    const active = M.lodging >= 0 || pinH !== undefined || pinHoused !== undefined;
    const H = pinH !== undefined ? pinH : placesOf(world, tables, s);
    let Ps = 0;
    if (active) {
      const wk = Pp.weeksAcc > 0 ? Pp.weeksAcc : 1;
      const housed = pinHoused !== undefined ? pinHoused : Pp.lodgAcc[s] / (POP.SUBSIST_PLACE * wk * 12 / 52);
      Ps = clamp(Pr - housed, 0, Pr);
      let rem = Ps;
      for (const id of SLUM_ORDER) {
        const p = M.ids.indexOf(id);
        if (p < 0 || rem <= 0) continue;
        const g = s * P + p, take = Math.min(rem, Pp.city[g]);
        Pp.slum[g] = take; rem -= take;
      }
    }
    C.Ps[s] = Ps;
    Pp.places[s] = H;
    // sanitation cover, crowding, fed bonus, traffic, pressure (s.6.3)
    const pcov = pinOf(world, tables, 'cov', s);
    Pp.cov[s] = pcov !== undefined ? pcov : Pc > 0 ? Math.min(1, POP.SAN_COVER * sanitationLevels(world, tables, s) / Pc) : 0;
    const kappa = !active ? 1 : Pr > 0 ? Math.min(POP.CROWD_CAP, POP.BASIC_PLACE * (Pr + Ps) / Math.max(H, POP.H_FLOOR * Pr)) : 0;
    Pp.crowd[s] = kappa;
    const fedCity = Pc > 0 ? fedW / Pc : 1;
    const fb = clamp((fedCity - 0.8) / 0.2, 0, 1);
    const ptr = pinOf(world, tables, 'traffic', s);
    const traffic = ptr !== undefined ? ptr : tMean > 0 ? POP.TRAFFIC_K * Math.min(POP.TRAFFIC_CAP, Pp.trafficAcc[s] / tMean) : 0;
    const ppr = pinOf(world, tables, 'pressure', s);
    Pp.pressure[s] = ppr !== undefined ? ppr : clamp(POP.P_SCALE * kappa * (1 - Pp.cov[s]) * (1 - 0.5 * fb) + traffic, 0, 100);
    // rent memory and Housing law (s.6.4)
    const price = lodgingPrice(world, tables, s);
    Pp.rentAvg[s] = I.first ? price : Pp.rentAvg[s] + (price - Pp.rentAvg[s]) * mf / POP.RENT_MEMORY;
    Pp.rentCap[s] = world.nations.housing[world.states.nation[s]] === HOUSING.RENT_CONTROL ? POP.RENT_CAP * Pp.rentAvg[s] : 0;
  }
  return C;
}

/** Housing law rent cap (R16): services.js clamps the lodging price to it when > 0. */
registerHooks({ rentCap: (world, s) => (world.pop?.on ? world.pop.rentCap[s] : 0) });
