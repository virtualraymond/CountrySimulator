// Migration (monthly; one prospects rule): specs/P4-population.md s.8.1-8.2 (R8 law mirrors and factors).
// plan(): best destination (state x profession, or the land path) per group by net gap; run(): the out-cap per state
// over every exit (internal, cross-border, overseas: abroad.planOut), then the moves in dense order (state,
// profession, destination). Internal passage is a cost in the decision only, never paid (DE12).

import { POP, LOW_PROFS, RENT_PAYERS } from './params.js';
import { meta, stateN } from './state.js';
import { moveGroup, familyTake } from './move.js';
import { emigrate } from './abroad.js';
import { legGraph } from '../trade/legs.js';
import { railNet } from '../trade/rail.js';

/** Land tenure steps whose free land is open to settlers (landPath): none set, Common land, Settlers' grants. */
const LAND_OPEN = new Set([2, 3]);
const BIG = 1e18;

/**
 * landWeeks(world, tables) -> F64 S x S: transit weeks of the cheapest land path with at most 8 legs (road 1 a leg,
 * rail 0.25 where built, river / canal 0.5; closed legs never), BIG when unreachable (local, never saved).
 */
export function landWeeks(world, tables) {
  const G = legGraph(tables), S = world.dims.nStates, Lg = world.legs;
  const out = new Float64Array(S * S).fill(BIG);
  const cost = new Float64Array(G.n), lv = Lg ? railNet(world, tables).levels : null;   // P10 rail lines: owned levels
  for (let l = 0; l < G.n; l++) {
    let c = POP.LEG_ROAD;
    if (!Number.isNaN(G.rail[l]) && lv?.[l] > 0) c = Math.min(c, POP.LEG_RAIL);
    if (G.river[l] !== 0 || Lg?.canal?.[l]) c = Math.min(c, POP.LEG_WATER);
    cost[l] = Lg?.closed?.[l] ? BIG : c;
  }
  let d = new Float64Array(S), nd = new Float64Array(S);
  for (let s = 0; s < S; s++) {
    d.fill(BIG); d[s] = 0;
    for (let k = 0; k < POP.MAX_LEGS; k++) {
      nd.set(d);
      for (let l = 0; l < G.n; l++) {
        if (cost[l] >= BIG) continue;
        const a = G.from[l], b = G.to[l];
        if (d[a] + cost[l] < nd[b]) nd[b] = d[a] + cost[l];
        if (d[b] + cost[l] < nd[a]) nd[a] = d[b] + cost[l];
      }
      [d, nd] = [nd, d];
    }
    out.set(d, s * S);
  }
  return out;
}
export const UNREACHABLE = BIG;

const par = (world, n) => world.nations.par?.[n] ?? 1;

/** landPath(world, tables, I, t) -> plot income per worker on free land in t (0 if closed or no free land). */
export function landPath(world, tables, I, t) {
  if (!(world.pop.freeLand[t] > 0)) return 0;
  const ten = world.nations.landTenure?.[world.states.nation[t]];
  return ten === undefined || LAND_OPEN.has(ten) ? I.plotIncome[t] : 0;
}

/**
 * prospects(world, tables, I, t, q) -> P(t, q) per working-age person per month, gold (s.8.1):
 * par x max(wage (1 - jobless share) + board - rent + 0.02 x wage_farmhands x ls, landPath). q = -1: the land path.
 */
export function prospects(world, tables, I, t, q) {
  const M = meta(tables), pn = par(world, world.states.nation[t]);
  const land = landPath(world, tables, I, t);
  if (q < 0) return pn * land;
  const g = t * M.nP + q;
  const board = q === M.sv ? POP.BOARD * I.wfh[t] : 0;
  const rent = RENT_PAYERS.includes(M.ids[q]) ? I.rent[t] * POP.BASIC_PLACE / POP.RENT_WORKERS : 0;
  return pn * Math.max(I.wage[g] * (1 - I.u[g]) + board - rent + POP.LS_K * I.wfh[t] * I.ls[g], land);
}

/** homeProspects: P(s, p) with the floor 0.1 x par x wage_farmhands(s). */
export function homeProspects(world, tables, I, s, p) {
  const floor = POP.HOME_FLOOR * par(world, world.states.nation[s]) * I.wfh[s];
  return Math.max(prospects(world, tables, I, s, p), floor);
}

/** mobility(world, tables, I, s, p) -> m_p (cottagers: yeoman share at 0.5; Tied to the land: co / fa 0 unless consent). */
export function mobility(world, tables, I, s, p) {
  const M = meta(tables), c = M.prof[p], n = world.states.nation[s];
  if ((p === M.co || p === M.fa) && world.nations.movement[n] === 0 && !world.nations.consent[n]) return 0;
  if (p === M.co) { const y = I.yeomanShare[s]; return (1 - y) * c.m + y * (c.mYeoman ?? c.m); }
  return c.m;
}

/**
 * moveCost(world, s, t, LW) -> { weeks, cross, banned }: passage x law multiplier + border 13 + exit fee 8 (Taxed);
 * exit Banned (movement step 0) -> banned for moves to another nation (R8).
 */
export function moveCost(world, s, t, LW) {
  const S = world.dims.nStates, nat = world.states.nation;
  const pass = LW[s * S + t];
  if (pass >= BIG) return { weeks: BIG, cross: false, banned: true };
  const mv = world.nations.movement[nat[s]];
  const cross = nat[s] !== nat[t];
  let w = pass * POP.LAW_MULT[mv];
  if (cross) { if (mv === 0) return { weeks: BIG, cross, banned: true }; w += POP.BORDER_WEEKS + (mv === 1 ? POP.EXIT_WEEKS : 0); }
  return { weeks: w, cross, banned: false };
}

/** chain(c, ties, N): c x (1 - 0.5 x min(1, ties ÷ (0.05 x N))). */
export const chain = (c, ties, N) => c * (1 - POP.CHAIN * Math.min(1, N > 0 ? ties / (POP.CHAIN_SHARE * N) : 0));

/**
 * plan(ctx, I, mf, LW) -> exits [{ kind: 'move', s, p, g, t, q, take, xw, gap, pHome, pDest, cost, chain, land, famine }]
 * (internal and between nations, s.8.1-8.2), before the out-cap.
 */
export function plan(ctx, I, mf, LW) {
  const { world, tables } = ctx;
  const M = meta(tables), Pp = world.pop, S = world.dims.nStates, P = M.nP, n = Pp.n, nat = world.states.nation;
  const out = [];
  const Pd = new Float64Array(S * (P + 1));                    // destination prospects: q in 0..P-1, P = land path
  for (let t = 0; t < S; t++) {
    for (let q = 0; q < P; q++) Pd[t * (P + 1) + q] = prospects(world, tables, I, t, q);
    Pd[t * (P + 1) + P] = prospects(world, tables, I, t, -1);
  }
  const low = new Uint8Array(P);
  for (const id of LOW_PROFS) { const p = M.ids.indexOf(id); if (p >= 0) low[p] = 1; }
  const ext = [M.ha, M.sv].filter((q) => q >= 0);
  for (let s = 0; s < S; s++) {
    const Ns = stateN(world, s);
    for (let p = 0; p < P; p++) {
      const g = s * P + p, o = g * 3, work = n[o + 1];
      if (!(work > 0)) continue;
      const pHome = homeProspects(world, tables, I, s, p);
      if (!(pHome > 0)) continue;
      const u = I.u[g], m = mobility(world, tables, I, s, p);
      const classes = low[p]
        ? [{ mobile: u * work + m * (1 - u) * work, qs: [p, ...ext.filter((q) => q !== p)], land: true }]
        : [{ mobile: m * (1 - u) * work, qs: [p], land: false }, { mobile: u * work, qs: [p, ...ext], land: true }];
      const push = Pp.famine[g] ? POP.FAMINE_PUSH : 1;
      for (const cl of classes) {
        if (!(cl.mobile > 0)) continue;
        let best = null;
        for (let t = 0; t < S; t++) {
          if (t === s) continue;
          const mc = moveCost(world, s, t, LW);
          if (mc.banned) continue;
          const ch = chain(mc.weeks, Pp.ties[s * S + t], Ns);
          const opts = cl.qs.map((q) => ({ q, land: false, pd: Pd[t * (P + 1) + q] }));
          if (cl.land && M.co >= 0) opts.push({ q: M.co, land: true, pd: Pd[t * (P + 1) + P] });
          opts.sort((a, b) => a.q - b.q || (a.land ? 1 : 0) - (b.land ? 1 : 0));
          for (const op of opts) {
            const gap = op.pd / pHome - 1 - ch / 52;
            if (!(gap > 0)) continue;
            if (!best || gap > best.gap) best = { t, q: op.q, land: op.land, gap, pDest: op.pd, cost: mc.weeks, chain: ch, cross: mc.cross };
          }
        }
        if (!best) continue;
        const entry = best.cross ? POP.IMM_LAW[world.nations.immigration[nat[best.t]]] ?? 1 : 1;
        const rate = Math.min(1, POP.MIG_K * best.gap * push * entry * mf);
        const xw = rate * cl.mobile;
        if (!(xw > 0)) continue;
        out.push({ kind: 'move', s, p, g, t: best.t, q: best.q, take: familyTake(world, g, xw), xw, gap: best.gap, pHome,
          pDest: best.pDest, cost: best.cost, chain: best.chain, land: best.land ? 1 : 0, famine: Pp.famine[g] });
      }
    }
  }
  return out;
}

/** Destination key of an exit for the dense order and the reason memory (states 0..S-1, regions S + r). */
const destKey = (S, e) => (e.kind === 'move' ? e.t : S + e.r);

/**
 * run(ctx, exits, mf, date): out-cap per state (month <= 0.01 x mf x N_s; Σ of the last 12 month ends <= 0.06 x N_s;
 * over -> every exit of s scaled by one factor; reason 'cap' on change), then the moves in dense order (state,
 * profession, destination). Internal ties += movers. Writes pop.outRing and the migrate reasons.
 */
export function run(ctx, exits, mf, date) {
  const { world, tables } = ctx;
  const Pp = world.pop, S = world.dims.nStates, R = meta(tables).nR, P = Pp.nP;
  const tot = new Float64Array(S);
  for (const e of exits) tot[e.s] += e.take[0] + e.take[1] + e.take[2];
  const scale = new Float64Array(S).fill(1);
  for (let s = 0; s < S; s++) {
    const N = stateN(world, s);
    let prev = 0;
    for (let m = 0; m < 12; m++) if (m !== date.month) prev += Pp.outRing[s * 12 + m];
    const capM = POP.OUT_MONTH * mf * N, capY = Math.max(0, POP.OUT_YEAR * N - prev);
    if (tot[s] > 0) scale[s] = Math.min(1, capM / tot[s], capY / tot[s]);
    const was = Pp.outNoted[s] < 1, now = tot[s] > 0 && scale[s] < 1;
    if (was !== now) {
      ctx.reason({ kind: 'migrate', actor: { type: 'state', id: tables.states.rows[s].id }, act: 'cap', amount: now ? scale[s] : 1,
        because: [{ factor: 'planned', value: tot[s] }, { factor: 'cap_month', value: capM }, { factor: 'cap_year', value: capY }] });
      Pp.outNoted[s] = now ? scale[s] : 1;
    }
  }
  exits.sort((a, b) => a.s - b.s || a.p - b.p || destKey(S, a) - destKey(S, b) || (a.q ?? 0) - (b.q ?? 0));
  const done = new Float64Array(S);
  const flow = new Float64Array(S * (S + R)), info = new Array(S * (S + R));
  for (let s = 0; s < S; s++) for (let t = 0; t < S; t++) Pp.ties[s * S + t] -= Pp.ties[s * S + t] * mf / POP.DECAY_ABROAD;
  for (const e of exits) {
    const f = scale[e.s];
    const take = e.take.map((v) => v * f);
    let m = 0;
    if (e.kind === 'move') {
      m = moveGroup(ctx, e.g, e.t * P + e.q, take);
      Pp.ties[e.s * S + e.t] += m;
    } else m = emigrate(ctx, e, take, f);
    done[e.s] += m;
    const k = e.s * (S + R) + destKey(S, e);
    flow[k] += m;
    info[k] = e;
  }
  for (let s = 0; s < S; s++) Pp.outRing[s * 12 + date.month] = done[s];
  // reasons: a (state, destination) flow starts, stops or moves >= 25% since its last record
  for (let s = 0; s < S; s++) {
    for (let d = 0; d < S + R; d++) {
      const k = s * (S + R) + d, prev = Pp.migNoted[k], v = flow[k];
      const change = (prev === 0 && v > 0) || (prev > 0 && !(v > 0)) || (prev > 0 && Math.abs(v / prev - 1) >= POP.NOTE_MOVE);
      if (!change) continue;
      Pp.migNoted[k] = v > 0 ? v : 0;
      const e = info[k];
      const target = d < S ? { type: 'state', id: tables.states.rows[d].id } : { type: 'region', id: meta(tables).regions[d - S].id };
      ctx.reason({ kind: 'migrate', actor: { type: 'state', id: tables.states.rows[s].id }, act: d < S ? 'move' : 'emigrate', target, amount: v,
        because: e ? [{ factor: 'gap', value: e.gap }, { factor: 'p_home', value: e.pHome }, { factor: 'p_dest', value: e.pDest },
          { factor: 'cost_weeks', value: e.cost }, { factor: 'chain', value: e.chain }, { factor: 'land', value: e.land ?? 0 },
          { factor: 'famine', value: e.famine }] : [] });
    }
  }
}

