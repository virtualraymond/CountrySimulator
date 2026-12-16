// Cholera (region levels, seeding, spark, spread, deaths) and typhus: specs/P4-population.md s.6.5 (DE9, DE10).
// Stream 'population': per region two draws a month (normal, wave chance), then one chance per state, always drawn,
// in dense order, so a change elsewhere never shifts these draws.

import { POP, COL, NCOL_FLOW } from './params.js';
import { meta } from './state.js';
import { takeOut } from './move.js';
import { legGraph, ports } from '../trade/legs.js';
import { OVERSEAS } from '../trade/overseas.js';

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

/** portLevelsOf(world, tables) -> port levels per state (test model: capacity x outPerJobWeek ÷ 40, s.8.3). */
export function portLevelsOf(world, tables) {
  const lv = ports(world, tables).levels;
  if (tables.methods) return lv;
  const row = tables.buildings?.rows?.[tables.buildings.index.get('port')];
  const k = (row?.outPerJobWeek ?? POP.TEST_PORT_LEVEL) / POP.TEST_PORT_LEVEL;
  return Float64Array.from(lv, (x) => x * k);
}

/** abar(world, tables) -> Ā = Σ_r A_r x region's share of the last 4 weeks' overseas lots (shipped + bought). */
export function abar(world, tables) {
  const o = world.continent?.overseas, Pp = world.pop;
  if (!o) return 0;
  const nR = Pp.regionChol.length, nG = world.dims.nGoods, RING = OVERSEAS.RING;
  const lots = new Float64Array(nR);
  let tot = 0;
  for (let r = 0; r < nR; r++) {
    for (let g = 0; g < nG; g++) {
      const base = (r * nG + g) * RING;
      for (let k = 0; k < 4; k++) {
        const h = ((world.week - k) % RING + RING) % RING;
        lots[r] += o.shipped[base + h] + o.bought[base + h];
      }
    }
    tot += lots[r];
  }
  if (!(tot > 0)) return 0;
  let a = 0;
  for (let r = 0; r < nR; r++) a += Pp.regionChol[r] * lots[r] / tot;
  return a;
}

/** cityPeople(world, tables, C, g) -> city people of group g (city professions all; servants svCity share). */
function cityOf(M, C, s, p, N) {
  const c = M.prof[p].city;
  return c === 1 ? N : c === 'sv' ? C.svCity[s] * N : 0;
}

/** deathsPro(world, g, total, k) -> removes `total` people from group g by ages pro rata; returns removed. */
function deathsPro(world, g, total) {
  const n = world.pop.n, o = g * 3, N = n[o] + n[o + 1] + n[o + 2];
  if (!(N > 0) || !(total > 0)) return 0;
  const f = Math.min(1, total / N);
  const t = takeOut(world, g, [f * n[o], f * n[o + 1], f * n[o + 2]]);
  return t[0] + t[1] + t[2];
}

/**
 * month(ctx, C, mf, weeks): region levels; deaths of active outbreaks (cholera) and of famine groups (typhus);
 * spread from active states; seeding (port + spark) for the others; alerts and reasons on change.
 */
export function month(ctx, C, mf, weeks) {
  const { world, tables } = ctx;
  const M = meta(tables), Pp = world.pop, S = world.dims.nStates, P = M.nP, n = Pp.n, fl = world.flows.pop;
  const st = ctx.rng.stream('population');
  // 1. region cholera levels: two draws per region, always
  for (let r = 0; r < M.nR; r++) {
    const A0 = M.regions[r].prof?.chol ?? 0;
    let A = Pp.regionChol[r] + POP.CHOL_REVERT * (A0 - Pp.regionChol[r]) + POP.CHOL_NOISE * st.normal();
    if (st.chance(POP.WAVE_CHANCE)) A += POP.WAVE_ADD;
    Pp.regionChol[r] = clamp(A, 0, 1);
  }
  const Abar = abar(world, tables);
  // pressure alert (s.12): pressure crosses 70 with Ā > 0.5
  for (let s = 0; s < S; s++) {
    const high = Pp.pressure[s] > POP.PRESSURE_ALERT && Abar > POP.ABAR_ALERT ? 1 : 0;
    if (high && !Pp.pressHigh[s]) ctx.alert({ kind: 'disease-pressure', state: tables.states.rows[s].id, pressure: Pp.pressure[s], abar: Abar });
    Pp.pressHigh[s] = high;
  }
  // 2. deaths of outbreaks active at this month end (started at an earlier month end, or set by a scenario)
  const active = new Uint8Array(S);
  for (let s = 0; s < S; s++) {
    if (!(Pp.cholera[s] > 0)) continue;
    active[s] = 1;
    if (Pp.immune[s] <= world.week) Pp.immune[s] = world.week + POP.IMMUNE_WEEKS;
    const left = Pp.cholera[s], dw = Math.min(weeks, left) / POP.SEASON;
    let dead = 0;
    for (let p = 0; p < P; p++) {
      const g = s * P + p, o = g * 3, N = n[o] + n[o + 1] + n[o + 2];
      const pc = cityOf(M, C, s, p, N);
      if (!(pc > 0)) continue;
      dead += deathsPro(world, g, pc * POP.ATTACK * Pp.pressure[s] / 100 * POP.CFR * dw);
    }
    fl[s * NCOL_FLOW + COL.EPI] += dead;
    Pp.cholDead[s] += dead;
    Pp.cholera[s] = Math.max(0, left - weeks);
    if (Pp.cholera[s] === 0) {
      ctx.reason({ kind: 'disease', actor: { type: 'state', id: tables.states.rows[s].id }, act: 'cholera_end', amount: Pp.cholDead[s],
        because: [{ factor: 'source', value: Pp.cholSrc[s] }, { factor: 'pressure', value: Pp.pressure[s] }] });
      Pp.cholDead[s] = 0;
    }
  }
  // typhus: groups in famine
  for (let s = 0; s < S; s++) {
    let dead = 0;
    for (let p = 0; p < P; p++) {
      const g = s * P + p;
      if (!Pp.famine[g]) continue;
      const o = g * 3, N = n[o] + n[o + 1] + n[o + 2];
      const slumShare = N > 0 ? Pp.slum[g] / N : 0;
      dead += deathsPro(world, g, POP.TYPHUS / 1000 * Pp.pressure[s] / 100 * (1 + slumShare) * N * mf / 12);
    }
    fl[s * NCOL_FLOW + COL.EPI] += dead;
  }
  // 3. spread (deterministic, one-month lag): land neighbours and ports with a live sea route, pressure > 30
  const start = (t, src, from) => {
    if (active[t] || Pp.cholera[t] > 0 || Pp.immune[t] > world.week) return;
    Pp.cholera[t] = POP.SEASON; Pp.immune[t] = world.week + POP.IMMUNE_WEEKS; Pp.cholSrc[t] = src; Pp.cholDead[t] = 0;
    const rec = { source: src, from, pressure: Pp.pressure[t], slum_share: C.Pr[t] > 0 ? C.Ps[t] / C.Pr[t] : 0, cover: Pp.cov[t] };
    const because = [{ factor: 'source', value: src }, { factor: src === 3 ? 'from' : 'region', value: from },
      { factor: 'pressure', value: rec.pressure }, { factor: 'slum_share', value: rec.slum_share }, { factor: 'cover', value: rec.cover }];
    ctx.reason({ kind: 'disease', actor: { type: 'state', id: tables.states.rows[t].id }, act: 'cholera', because });
    ctx.alert({ kind: 'cholera', state: tables.states.rows[t].id, ...rec });
  };
  const G = legGraph(tables);
  const isPort = portLevelsOf(world, tables);
  for (let s = 0; s < S; s++) {
    if (!active[s]) continue;
    for (let j = G.adjStart[s]; j < G.adjStart[s + 1]; j++) {
      const t = G.adjTo[j];
      if (Pp.pressure[t] > POP.SPREAD_AT) start(t, 3, s);
    }
    for (const r of world.trade?.routes ?? []) {
      if (!r.sea || r.sea.region != null || !(r.flow > 0)) continue;
      const t = r.src === s ? r.dst : r.dst === s ? r.src : -1;
      if (t >= 0 && t < S && t !== s && G.seaZone[t] >= 0 && isPort[t] > 0 && Pp.pressure[t] > POP.SPREAD_AT) start(t, 3, s);
    }
  }
  // 4. seeding: one chance per state, always drawn
  let portSum = 0, nPorts = 0;
  for (let s = 0; s < S; s++) if (G.seaZone[s] >= 0 && isPort[s] > 0) { portSum += Pp.portAcc[s]; nPorts++; }
  const portMean = nPorts ? portSum / nPorts : 0;
  let spark1 = 1;
  for (let w = 0; w < weeks; w++) spark1 *= 1 - POP.SPARK_WEEK;
  const nat = world.states.nation;
  for (let s = 0; s < S; s++) {
    let pPort = 0;
    if (G.seaZone[s] >= 0 && isPort[s] > 0) {
      const ship = portMean > 0 ? Math.min(POP.SHIP_CAP, Pp.portAcc[s] / portMean) : 0;
      pPort = Math.min(POP.SEED_MAX, POP.SEED_K * Abar * ship) * (1 - POP.QUARANTINE * world.nations.quarantine[nat[s]]);
    }
    const pSpark = Pp.pressure[s] > POP.SPARK_AT ? 1 - spark1 : 0;
    const p = 1 - (1 - pPort) * (1 - pSpark);
    const hit = st.chance(p);
    if (hit) start(s, pPort >= pSpark ? 1 : 2, pPort >= pSpark ? -1 : s);
  }
}
