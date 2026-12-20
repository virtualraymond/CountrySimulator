// Migration (monthly; one prospects rule): specs/P4-population.md s.8.1-8.2 (R8 law mirrors and factors).
// plan(): best destination (state x profession, or the land path) per group by net gap; run(): the out-cap per state
// over every exit (internal, cross-border, overseas: abroad.planOut), then the moves in dense order (state,
// profession, destination). Internal passage is a cost in the decision only, never paid (DE12).

import { canMigrate } from '../labour/landReform.js';
import { POP, LOW_PROFS, RENT_PAYERS } from './params.js';
import { meta, stateN } from './state.js';
import { pinOf } from './inputs.js';
import { moveGroup, familyTake } from './move.js';
import { emigrate } from './abroad.js';
import { month as distressMonth } from './distress.js';
import { legGraph } from '../trade/legs.js';
import { railNet } from '../trade/rail.js';
import { fx as principleFx, sameBloc } from '../politics/principles.js';

/** Land Reform steps whose free land is open to settlers (landPath): Homesteading (3) only. */
const LAND_OPEN = new Set([3]);                                  // Land Reform: only Homesteading opens free land
const BIG = 1e18;
const MONTH = 52 / 12;

/**
 * landWeeks(world, tables) -> F64 S x S: transit weeks of the cheapest land path with at most 8 legs (road 1 a leg,
 * rail 0.25 where built, river / canal 0.5; closed legs never), BIG when unreachable (local, never saved).
 */
export function landWeeks(world, tables) {
  return travelTimes(world, tables, false);
}

// Migration and emigration only read this matrix. Keep it private and
// compare effective costs so closures, new canals and railways take effect.
const preparedTravel = new WeakMap();
export function migrationTimes(world, tables) {
  return travelTimes(world, tables, true);
}

function travelTimes(world, tables, reuse) {
  const G = legGraph(tables), S = world.dims.nStates, Lg = world.legs;
  const prev = reuse && preparedTravel.get(world);
  const cost = new Float64Array(G.n), lv = Lg ? railNet(world, tables).levels : null;   // P10 rail lines: owned levels
  for (let l = 0; l < G.n; l++) {
    let c = POP.LEG_ROAD;
    if (!Number.isNaN(G.rail[l]) && lv?.[l] > 0) c = Math.min(c, POP.LEG_RAIL);
    if (G.river[l] !== 0 || Lg?.canal?.[l]) c = Math.min(c, POP.LEG_WATER);
    cost[l] = Lg?.closed?.[l] ? BIG : c;
  }
  if (prev && prev.G === G && prev.S === S && cost.every((c, l) => c === prev.cost[l])) return prev.out;
  const out = new Float64Array(S * S).fill(BIG);
  // Only a state whose cost fell last round can improve its neighbours.
  // Delay each update until the round ends to preserve the exact leg limit.
  const pending = new Float64Array(S).fill(BIG);
  let frontier = new Int32Array(S), next = new Int32Array(S);
  for (let s = 0; s < S; s++) {
    const o = s * S;
    out[o + s] = 0;
    frontier[0] = s;
    let count = 1;
    for (let k = 0; k < POP.MAX_LEGS && count; k++) {
      let found = 0;
      for (let i = 0; i < count; i++) {
        const u = frontier[i], base = out[o + u];
        for (let j = G.adjStart[u]; j < G.adjStart[u + 1]; j++) {
          const v = G.adjTo[j], value = base + cost[G.adjLeg[j]];
          if (value >= out[o + v] || value >= pending[v]) continue;
          if (pending[v] === BIG) next[found++] = v;
          pending[v] = value;
        }
      }
      for (let i = 0; i < found; i++) {
        const v = next[i];
        out[o + v] = pending[v];
        pending[v] = BIG;
      }
      const old = frontier;
      frontier = next;
      next = old;
      count = found;
    }
  }
  if (reuse) preparedTravel.set(world, { G, S, cost, out });
  return out;
}
export const UNREACHABLE = BIG;

const par = (world, n) => world.nations.par?.[n] ?? 1;

/** landPath(world, tables, I, t) -> plot income per worker on free land in t (0 if closed or no free land). */
export function landPath(world, tables, I, t) {
  if (!(world.pop.freeLand[t] > 0)) return 0;
  const ten = world.nations.landReform?.[world.states.nation[t]];
  return ten === undefined || LAND_OPEN.has(ten) ? I.plotIncome[t] : 0;
}

/**
 * prospects(world, tables, I, t, q, plot = 0) -> P(t, q) per working-age person per month, gold (s.8.1):
 * par x max((wage + board)(1 - jobless share) + plot - rent + 0.02 x wage_farmhands x ls, landPath). q = -1: the land
 * path. plot: plot income per worker of the group (homeProspects only, owner answer M4).
 */
export function prospects(world, tables, I, t, q, plot = 0) {
  const M = meta(tables), pn = par(world, world.states.nation[t]);
  const land = landPath(world, tables, I, t);
  if (q < 0) return pn * land;
  const g = t * M.nP + q;
  const board = q === M.sv ? POP.BOARD * I.wfh[t] : 0;
  const rent = RENT_PAYERS.includes(M.ids[q]) ? I.rent[t] * POP.BASIC_PLACE / POP.RENT_WORKERS : 0;
  // warm-up converge fix (spec join, P4-population s.8.1 / s.7 "servants' wage counts board"): board is part of a
  // servant's pay, given only with the job (households buy board for hired servants, households.js svcHired), so it
  // carries the same job chance (1 - jobless share) as the wage. Was: board added in full, so a state with 98% of its
  // servants jobless still drew migrants as servants (stage A: 1,200 su of servants in Garbrisund, 2% employed).
  return pn * Math.max((I.wage[g] + board) * (1 - I.u[g]) + plot - rent + POP.LS_K * I.wfh[t] * I.ls[g], land);
}

/**
 * plotHome(world, tables, s, p) -> plot income per worker of group (s, p) a month (owner answer M4, 16 Dec 2026,
 * AUDIT-labour): plotWage x MONTH x the group's share of its workers on the family plot (onPlot ÷ workers, P10 s.8;
 * the jobless share u counts them as job-seekers, so the wage term alone gave them no income at home). 0 for the
 * Cottagers (their wage is the plot's income already) and without plots. Scenario pins (pop.pin): plotShare (0..1)
 * replaces the share, plotHome (a month) the whole term.
 */
export function plotHome(world, tables, s, p) {
  const M = meta(tables), H = world.households, pw = world.labour?.plotWage;
  if (p === M.co) return 0;
  const pin = pinOf(world, tables, 'plotHome', s, p);
  if (pin !== undefined) return pin;
  if (!H?.onPlot || !pw) return 0;
  const g = s * M.nP + p, W = world.pop.n[g * 3 + 1] * M.pw[p];
  const ps = pinOf(world, tables, 'plotShare', s, p);
  const share = ps !== undefined ? ps : W > 0 ? Math.min(1, H.onPlot[g] / W) : 0;
  return share > 0 ? pw[s] * MONTH * share : 0;
}

/**
 * homeProspects: P(s, p) with the floor 0.1 x par x wage_farmhands(s). Owner answer M4 (16 Dec 2026): at home the
 * income term is wage x employed share + plot income x plot share (plotHome); was the wage term alone.
 */
export function homeProspects(world, tables, I, s, p) {
  const floor = POP.HOME_FLOOR * par(world, world.states.nation[s]) * I.wfh[s];
  return Math.max(prospects(world, tables, I, s, p, plotHome(world, tables, s, p)), floor);
}

/** mobility(world, tables, I, s, p) -> m_p (cottagers: yeoman share at 0.5). */
export function mobility(world, tables, I, s, p) {
  const M = meta(tables), c = M.prof[p];
  if (p === M.co) { const y = I.yeomanShare[s]; return (1 - y) * c.m + y * (c.mYeoman ?? c.m); }
  return c.m;
}

/** Route cost in weeks of pay. Land Reform affects eligibility, never the fare. */
export function moveCost(world, s, t, LW) {
  const S = world.dims.nStates, nat = world.states.nation;
  const pass = LW[s * S + t];
  if (pass >= BIG) return { weeks: BIG, cross: false, banned: true };
  const cross = nat[s] !== nat[t];
  let w = pass;
  if (cross) {
    // Freedom of movement (consts.js PRINCIPLES): no border time between members of one bloc (wide); into a member's state it shrinks by 1 + attraction
    const border = POP.BORDER_WEEKS;
    w += world.diplo?.blocs?.length ? (principleFx(world, nat[t], 'wide') > 0 && sameBloc(world, nat[s], nat[t]) ? 0 : border / (1 + principleFx(world, nat[t], 'attract'))) : border;
  }
  return { weeks: w, cross, banned: false };
}

/** chain(c, ties, N): c x (1 - 0.5 x min(1, ties ÷ (0.05 x N))). */
export const chain = (c, ties, N) => c * (1 - POP.CHAIN * Math.min(1, N > 0 ? ties / (POP.CHAIN_SHARE * N) : 0));

/**
 * plan(ctx, I, mf, LW) -> exits [{ kind: 'move', s, p, g, t, q, take, xw, gap, pHome, pDest, cost, chain, land, }]
 * (internal and between nations, s.8.1-8.2), before the out-cap.
 */
export function plan(ctx, I, mf, LW) {
  const { world, tables } = ctx;
  const M = meta(tables), Pp = world.pop, S = world.dims.nStates, P = M.nP, n = Pp.n, nat = world.states.nation;
  const out = [];
  const Pd = new Float64Array(S * (P + 1));                    // destination prospects: q in 0..P-1, P = land path
  for (let t = 0; t < S; t++) {
    const pull = world.politics?.pullMult?.[t] ?? 1;           // state_turmoil: migration pull into a state x 0.85 / 0.75 / 0.5 (politics.pullMult)
    for (let q = 0; q < P; q++) Pd[t * (P + 1) + q] = pull * prospects(world, tables, I, t, q);
    // a Peasant's job is a free plot job (population-migration.md; Victoria 3 counts only available subsistence jobs,
    // 00_defines.txt MIGRATION_PULL_FROM_AVAILABLE_SUBSISTENCE_EMPLOYMENT): a state whose plots are full offers none
    if (M.co >= 0 && !(I.plotRoom[t] > 0)) { Pd[t * (P + 1) + M.co] = 0; Pd[t * (P + 1) + P] = 0; }
    Pd[t * (P + 1) + P] = pull * prospects(world, tables, I, t, -1);
  }
  const low = new Uint8Array(P);
  for (const id of LOW_PROFS) { const p = M.ids.indexOf(id); if (p >= 0) low[p] = 1; }
  // Migrants arrive in their own profession or as Laborers (Victoria 3 common/defines/00_defines.txt DEFAULT_POP_TYPE = "laborers",
  // "Used by: ... migration"); a pop changes type only when hired. Servants are entered only by being hired (professions.js P2,
  // capped by openings): as a destination they drew thousands of migrants into states whose households hired a few dozen.
  const ext = [M.ha].filter((q) => q >= 0);
  // P10 speed-cold (the same exits, bit for bit): moveCost and chain depend only on (s, t), so they are worked out once
  // per state s, not once per profession and class; and the options of a class (its professions, then the land path)
  // are put in their sorted order once per class, not sorted again for every destination t (the order is by q, then
  // land, never by the prospects). The loop then reads Pd directly, with no objects per destination.
  const mcW = new Float64Array(S), mcCh = new Float64Array(S), mcOk = new Uint8Array(S), mcX = new Uint8Array(S);
  for (let s = 0; s < S; s++) {
    const Ns = stateN(world, s);
    let mcDone = false;
    const local = canMigrate(world, tables, nat[s], true, false), foreign = canMigrate(world, tables, nat[s], true, true);
    for (let p = 0; p < P; p++) {
      const g = s * P + p, o = g * 3, work = n[o + 1];
      if (!(work > 0) || (p === M.co && !local && !foreign)) continue;
      const pHome = homeProspects(world, tables, I, s, p);
      if (!(pHome > 0)) continue;
      const u = I.u[g], m = mobility(world, tables, I, s, p);
      const classes = low[p]
        ? [{ mobile: u * work + m * (1 - u) * work, qs: [...(p === M.sv ? [] : [p]), ...ext.filter((q) => q !== p)], land: true }]
        : [{ mobile: m * (1 - u) * work, qs: [p], land: false }, { mobile: u * work, qs: [p, ...ext], land: true }];
      for (const cl of classes) {
        if (!(cl.mobile > 0)) continue;
        if (!mcDone) {
          mcDone = true;
          for (let t = 0; t < S; t++) {
            if (t === s) continue;
            const mc = moveCost(world, s, t, LW);
            mcOk[t] = mc.banned ? 0 : 1;
            if (mc.banned) continue;
            mcW[t] = mc.weeks; mcX[t] = mc.cross ? 1 : 0;
            mcCh[t] = chain(mc.weeks, Pp.ties[s * S + t], Ns);
          }
        }
        // the jobless may take a free plot job anywhere they can reach, as Victoria 3's unemployed are hired by subsistence buildings
        const opts = (cl.land && M.co >= 0 && !cl.qs.includes(M.co) ? [...cl.qs, M.co] : cl.qs).map((q) => ({ q, land: false }));
        if (cl.land && M.co >= 0) opts.push({ q: M.co, land: true });
        opts.sort((a, b) => a.q - b.q || (a.land ? 1 : 0) - (b.land ? 1 : 0));
        const oCol = opts.map((op) => (op.land ? P : op.q));
        const bt = bestDest(S, s, P, Pd, pHome, mcOk, mcCh, oCol, p === M.co && !local ? mcX : null);
        if (bt < 0) continue;
        const bk = BEST.k;
        const best = { t: bt, q: opts[bk].q, land: opts[bk].land, gap: BEST.gap, pDest: BEST.pd, cost: mcW[bt], chain: mcCh[bt], cross: mcX[bt] === 1 };
        const entry = best.cross ? POP.IMM_LAW[world.nations.immigration[nat[best.t]]] ?? 1 : 1;
        const rate = Math.min(1, POP.MIG_K * best.gap * entry * mf);
        const xw = rate * cl.mobile;
        if (!(xw > 0)) continue;
        out.push({ kind: 'move', s, p, g, t: best.t, q: best.q, take: familyTake(world, g, xw), xw, gap: best.gap, pHome,
          pDest: best.pDest, cost: best.cost, chain: best.chain, land: best.land ? 1 : 0, room: I.plotRoom[best.t] });
      }
    }
  }
  return out;
}

/**
 * bestDest(S, s, P, Pd, pHome, mcOk, mcCh, oCol) -> the best destination t of one class, or -1: the largest net gap
 * pd / pHome - 1 - chain / 52 > 0 over t (dense order) and the class's options (oCol: Pd columns, in their sorted
 * order); the first one wins a tie. BEST.k / gap / pd hold the option index, gap and prospect. P10 speed-cold: a small
 * function called per class, so the engine optimises it within the first month end (plan ran cold, 4-6 ms, in the
 * first months of a game); the same comparisons in the same order.
 */
const BEST = { k: -1, gap: 0, pd: 0 };
function bestDest(S, s, P, Pd, pHome, mcOk, mcCh, oCol, crossOnly) {
  let bt = -1, bk = -1, bg = 0, bp = 0;
  const nO = oCol.length;
  for (let t = 0; t < S; t++) {
    if (t === s || !mcOk[t] || (crossOnly && !crossOnly[t])) continue;
    const ch = mcCh[t], base = t * (P + 1);
    for (let k = 0; k < nO; k++) {
      const pd = Pd[base + oCol[k]];
      const gap = pd / pHome - 1 - ch / 52;
      if (!(gap > 0)) continue;
      if (bt < 0 || gap > bg) { bt = t; bk = k; bg = gap; bp = pd; }
    }
  }
  BEST.k = bk; BEST.gap = bg; BEST.pd = bp;
  return bt;
}

/** Destination key of an exit for the dense order and the reason memory (states 0..S-1, regions S + r). */
const destKey = (S, e) => (e.kind === 'move' ? e.t : S + e.r);

/** Shared monthly allowance for ordinary migration. Freedom of Movement increases it. */
export function moveLimit(world, s, population, mf = 1) {
  return POP.R_W * (mf * 52 / 12) * population * (1 + principleFx(world, world.states.nation[s], 'quota'));
}

/**
 * run(ctx, exits, mf, date): apply the state's allowance, then the moves in dense order (state,
 * profession, destination). Internal ties += movers. Writes the migrate reasons.
 */
export function run(ctx, exits, mf, date) {
  const { world, tables } = ctx;
  const Pp = world.pop, S = world.dims.nStates, R = meta(tables).nR, P = Pp.nP;
  const tot = new Float64Array(S);
  for (const e of exits) tot[e.s] += e.take[0] + e.take[1] + e.take[2];
  const scale = new Float64Array(S).fill(1);
  for (let s = 0; s < S; s++) {
    const N = stateN(world, s);
    const capM = moveLimit(world, s, N, mf);
    if (tot[s] > 0) scale[s] = Math.min(1, capM / tot[s]);
    const was = Pp.outNoted[s] < 1, now = tot[s] > 0 && scale[s] < 1;
    if (was !== now) {
      ctx.reason({ kind: 'migrate', actor: { type: 'state', id: tables.states.rows[s].id }, act: 'cap', amount: now ? scale[s] : 1,
        because: [{ factor: 'planned', value: tot[s] }, { factor: 'cap_limit', value: capM }] });
      Pp.outNoted[s] = now ? scale[s] : 1;
    }
  }
  // in-limit (Victoria 3 caps moves "from or to a state" a week, and takes 5% of the target's unemployed off what may move in):
  // the movers of every state pick their destination on the same month's prospects, so without it they all went to the one
  // best state and sat there jobless (4,400 of 4,900 Laborers in one state of the settled start)
  // V3's base is the same for every state (an empty state still fills): here R_W x the mean state's people a week
  const inn = new Float64Array(S), sIn = new Float64Array(S).fill(1);
  for (const e of exits) if (e.kind === 'move') inn[e.t] += (e.take[0] + e.take[1] + e.take[2]) * scale[e.s];
  let meanN = 0;
  for (let t = 0; t < S; t++) meanN += stateN(world, t) / S;
  for (let t = 0; t < S; t++) {
    if (!(inn[t] > 0)) continue;
    const capIn = (mf * 52 / 12) * Math.max(0, POP.R_W * meanN - POP.U_IN * (world.households.jobless?.[t] ?? 0));
    sIn[t] = Math.min(1, capIn / inn[t]);
  }
  // arrivals as Peasants (after both limits) fill at most the destination's free plot jobs (e.room, from plan): the rest of those exits stay home
  const Mt = meta(tables), coIn = new Float64Array(S), coRoom = new Float64Array(S);
  if (Mt.co >= 0) for (const e of exits) if (e.kind === 'move' && e.q === Mt.co) { coIn[e.t] += e.take[1] * scale[e.s] * sIn[e.t] * Mt.pw[Mt.co]; coRoom[e.t] = e.room ?? 0; }
  const coK = (e) => (e.kind === 'move' && e.q === Mt.co && coIn[e.t] > coRoom[e.t] ? coRoom[e.t] / coIn[e.t] : 1);
  exits.sort((a, b) => a.s - b.s || a.p - b.p || destKey(S, a) - destKey(S, b) || (a.q ?? 0) - (b.q ?? 0));
  const done = new Float64Array(S);
  const flow = new Float64Array(S * (S + R)), info = new Array(S * (S + R));
  for (let s = 0; s < S; s++) for (let t = 0; t < S; t++) Pp.ties[s * S + t] -= Pp.ties[s * S + t] * mf / POP.DECAY_ABROAD;
  for (const e of exits) {
    const f = scale[e.s] * (e.kind === 'move' ? sIn[e.t] : 1);
    const take = e.take.map((v) => v * f * coK(e));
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
          { factor: 'cost_weeks', value: e.cost }, { factor: 'chain', value: e.chain }, { factor: 'land', value: e.land ?? 0 }] : [] });
    }
  }
  if (Pp.switch.overseas) distressMonth(ctx, mf);        // DEPEASANTING s.7: distress emigration (after the moves)
}

