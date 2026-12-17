// Overseas people: emigration, immigration, returns, remittances (specs/P4-population.md s.8.1, s.8.3-8.5, s.10;
// R8 immigration factors). Region prospects in gold: P_r(q) = wRef_r(year) x ref.handWage x wageMult_q ÷
// wageMult_hands + landBonus_r x ref.handWage. Every payment through pay / payAcross; purses are checked first.

import { POP, COL, NCOL_FLOW } from './params.js';
import { meta, groupN, stateN } from './state.js';
import { takeOut, addIn, familyTake } from './move.js';
import { HOLDER, pay } from '../money.js';
import { bookSpend } from '../fiscal/budget.js';
import { LINE } from '../fiscal/consts.js';
import { payAcross } from '../trade/tariffs.js';
import { OVERSEAS } from '../trade/overseas.js';
import { ports, PORT_TYPE } from '../trade/legs.js';
import { portLevelsOf } from './disease.js';
import { prospects, homeProspects, mobility, chain, UNREACHABLE } from './migration.js';

const MONTH_TO_WEEK = 12 / 52;
const par = (world, n) => world.nations.par?.[n] ?? 1;
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

/** yearOf(date) -> fractional year for the region timelines. */
export const yearOf = (date) => date.year + date.weekOfYear / 52;

/** regionWage(prof, y) -> wRef_r(y), linear 1836 -> 1900. */
export const regionWage = (prof, y) => prof.wRef[0] + (prof.wRef[1] - prof.wRef[0]) * clamp01((y - 1836) / 64);

/** landBonus(prof, y) -> land bonus (x handWage): full to landTo, linear to 0 by landZero. */
export function landBonus(prof, y) {
  if (!(prof.land > 0)) return 0;
  if (y <= prof.landTo) return prof.land;
  if (y >= prof.landZero) return 0;
  return prof.land * (prof.landZero - y) / (prof.landZero - prof.landTo);
}

/** regionProspects(world, tables, r, q, y) -> P_r(q), gold per working-age person per month (0 without a profile). */
export function regionProspects(world, tables, r, q, y) {
  const M = meta(tables), prof = M.regions[r]?.prof, hw = world.pop.ref.handWage;
  if (!prof || !(hw > 0)) return 0;
  const wm = M.ha >= 0 ? M.wageMult[q] / M.wageMult[M.ha] : 1;
  return regionWage(prof, y) * hw * wm + landBonus(prof, y) * hw;
}

/** pushOf(world, tables, r, y) -> immigration push of region r (hungry spell, years, else 1). */
export function pushOf(world, tables, r, y) {
  const M = meta(tables), reg = M.regions[r], push = reg.prof?.push;
  if (!push) return 1;
  if (push.kind === 'hungry') { const h = world.pop.hungry[reg.id]; return h && y >= h.from && y < h.to ? push.mult : 1; }
  if (push.kind === 'years') return y >= push.from && y < push.to + 1 ? push.mult : 1;
  return 1;
}

/** sailWeeks(world, tables, t, r) -> sail weeks from port state t to region r (steam x 0.5), or -1 without a route. */
export function sailWeeks(world, tables, t, r, steam) {
  const zone = tables.states.rows[t]?.seaZone;
  const w = zone ? meta(tables).regions[r]?.row.sailWeeks?.[zone] : undefined;
  if (typeof w !== 'number') return -1;
  return steam ? w * 0.5 : w;
}

/** portList(world, tables) -> [{ t, level, steam }] port states (port levels > 0 and a sea zone). */
function portList(world, tables) {
  const lv = portLevelsOf(world, tables), st = ports(world, tables).steam, out = [];
  for (let t = 0; t < lv.length; t++) if (lv[t] > 0 && tables.states.rows[t].seaZone) out.push({ t, level: lv[t], steam: st[t] === 1 });
  return out;
}

/** berths(world, tables, mf) -> F64 S: berths this month per port state, 10 thousand a year per level (DE4). */
export function berths(world, tables, mf) {
  const out = new Float64Array(world.dims.nStates);
  for (const pt of portList(world, tables)) out[pt.t] = POP.BERTHS_PER_LEVEL * pt.level * mf / 12;
  return out;
}

/** decay(world, mf): emigrant memories (abroad mf/240, abroad5 mf/60, abroad10 mf/120) and arrivals (mf/240). */
export function decay(world, mf) {
  const Pp = world.pop;
  for (let i = 0; i < Pp.abroad.length; i++) {
    Pp.abroad[i] -= Pp.abroad[i] * mf / POP.DECAY_ABROAD;
    Pp.abroad5[i] -= Pp.abroad5[i] * mf / POP.DECAY_5;
    Pp.abroad10[i] -= Pp.abroad10[i] * mf / POP.DECAY_10;
  }
  for (let i = 0; i < Pp.arrived.length; i++) Pp.arrived[i] -= Pp.arrived[i] * mf / POP.DECAY_ABROAD;
}

/**
 * planOut(ctx, I, mf, LW, date, berth) -> emigration exits (s.8.3) after fare affordability and port berths (before the
 * state out-cap): groups in states with an own-nation port within 8 land legs; best (region, port) by net gap.
 */
export function planOut(ctx, I, mf, LW, date, berth) {
  const { world, tables } = ctx;
  const M = meta(tables), Pp = world.pop, S = world.dims.nStates, P = M.nP, n = Pp.n, nat = world.states.nation;
  const y = yearOf(date), plist = portList(world, tables), out = [];
  if (!plist.length || !M.nR || !(Pp.ref.handWage > 0)) return out;
  const Pr = (r, q) => regionProspects(world, tables, r, q, y);
  for (let s = 0; s < S; s++) {
    const nn = nat[s], mv = world.nations.movement[nn];
    if (mv === 0) continue;                                         // exit Banned
    const Ns = stateN(world, s);
    const own = plist.filter((pt) => nat[pt.t] === nn && LW[s * S + pt.t] < UNREACHABLE);
    if (!own.length) continue;
    for (let p = 0; p < P; p++) {
      const g = s * P + p, work = n[g * 3 + 1];
      if (!(work > 0)) continue;
      const pHome = homeProspects(world, tables, I, s, p);
      if (!(pHome > 0)) continue;
      const u = I.u[g], m = mobility(world, tables, I, s, p);
      const classes = p === M.ha || M.ha < 0 ? [{ mobile: u * work + m * (1 - u) * work, q: p }]
        : [{ mobile: m * (1 - u) * work, q: p }, { mobile: u * work, q: M.ha }];
      const push = Pp.famine[g] ? POP.FAMINE_PUSH : 1;
      for (const cl of classes) {
        if (!(cl.mobile > 0)) continue;
        let best = null;
        for (let r = 0; r < M.nR; r++) {
          const pd = Pr(r, cl.q);
          if (!(pd > 0)) continue;
          for (const pt of own) {
            const sw = sailWeeks(world, tables, pt.t, r, pt.steam);
            if (sw < 0) continue;
            const c = (LW[s * S + pt.t] + sw) * POP.LAW_MULT[mv] + POP.STRANGE_WEEKS + (mv === 1 ? POP.EXIT_WEEKS : 0);
            const ch = chain(c, Pp.abroad[s * M.nR + r], Ns);
            const gap = pd / pHome - 1 - ch / 52;
            if (gap > 0 && (!best || gap > best.gap)) best = { r, pt, sw, gap, pDest: pd, cost: c, chain: ch };
          }
        }
        if (!best) continue;
        const rate = Math.min(1, POP.MIG_K * best.gap * push * mf);
        const xw = rate * cl.mobile;
        const take = familyTake(world, g, xw);
        const fare = best.sw * I.wage[best.pt.t * P + (M.ha >= 0 ? M.ha : p)] * MONTH_TO_WEEK;
        const Mv = take[0] + take[1] + take[2];
        const cash = Math.max(0, world.households.cash[g]);
        if (fare > 0 && Mv > cash / fare) { const k = cash / fare / Mv; for (let a = 0; a < 3; a++) take[a] *= k; }
        out.push({ kind: 'emig', s, p, g, r: best.r, t: best.pt.t, steam: best.pt.steam, take, xw, fare, n: nn,
          taxWorker: mv === 1 ? POP.EXIT_WEEKS * I.wage[g] * MONTH_TO_WEEK : 0,
          gap: best.gap, pHome, pDest: best.pDest, cost: best.cost, chain: best.chain, land: 0, famine: Pp.famine[g] });
      }
    }
  }
  // port berths (in + out together): scale every exit through a port by one factor
  const want = new Float64Array(S);
  for (const e of out) want[e.t] += e.take[0] + e.take[1] + e.take[2];
  for (const e of out) if (want[e.t] > berth[e.t]) { const k = berth[e.t] / want[e.t]; for (let a = 0; a < 3; a++) e.take[a] *= k; }
  return out;
}

/**
 * emigrate(ctx, e, take) -> emigrants. Money (s.10): exit tax HOUSEHOLDS -> TREASURY[n] (Taxed); fare -> the port
 * state's port buildings pro rata capacity (sail port: CARRIER_SHARE of it -> OVERSEAS[r]); savings movers x (cash per
 * head - fare - tax per head) >= 0 -> OVERSEAS[r]. Memories abroad, abroad5, abroad10 += emigrants.
 */
export function emigrate(ctx, e, take) {
  const { world, tables } = ctx;
  const Pp = world.pop, R = meta(tables).nR, g = e.g;
  const N = groupN(world, g), cash0 = Math.max(0, world.households.cash[g]);
  const cashHead = N > 0 ? cash0 / N : 0;
  const t = takeOut(world, g, take);
  const Mv = t[0] + t[1] + t[2];
  if (!(Mv > 0)) return 0;
  let left = cash0;
  const tax = Math.min(left, e.taxWorker * t[1]);
  if (tax > 0) { pay(world, HOLDER.HOUSEHOLDS, g, HOLDER.TREASURY, e.n, tax); left -= tax; }
  const fare = Math.min(left, Mv * e.fare);
  if (fare > 0) {
    const carrier = e.steam ? 0 : OVERSEAS.CARRIER_SHARE * fare, home = fare - carrier;
    const pbs = [];
    let cap = 0;
    world.buildings.forEach((b, i) => { if (b.state === e.t && b.type === PORT_TYPE && b.capacity > 0) { pbs.push(i); cap += b.capacity; } });
    let paid = 0;
    for (let k = 0; k < pbs.length; k++) {
      const amt = k === pbs.length - 1 ? home - paid : home * world.buildings[pbs[k]].capacity / cap;
      if (amt > 0) { pay(world, HOLDER.HOUSEHOLDS, g, HOLDER.BUILDING, pbs[k], amt); paid += amt; }
    }
    if (carrier > 0 && world.continent?.overseas) payAcross(ctx, HOLDER.HOUSEHOLDS, g, HOLDER.OVERSEAS, e.r, carrier);
    left -= fare;
  }
  const savings = Math.min(left, Math.max(0, Mv * (cashHead - e.fare) - tax));
  if (savings > 0 && world.continent?.overseas) payAcross(ctx, HOLDER.HOUSEHOLDS, g, HOLDER.OVERSEAS, e.r, savings);
  world.flows.pop[e.s * NCOL_FLOW + COL.EMIG] += Mv;
  const k = e.s * R + e.r;
  Pp.abroad[k] += Mv; Pp.abroad5[k] += Mv; Pp.abroad10[k] += Mv;
  if (ctx.scratch.popBerthUsed) ctx.scratch.popBerthUsed[e.t] += Mv;
  return Mv;
}

/**
 * inflow(ctx, I, mf, date, berthLeft): immigration (s.8.4), returns and remittances (s.8.5).
 */
export function inflow(ctx, I, mf, date, berthLeft) {
  const { world, tables } = ctx;
  const M = meta(tables), Pp = world.pop, S = world.dims.nStates, P = M.nP, NN = world.dims.nNations;
  const y = yearOf(date), o = world.continent?.overseas, fl = world.flows.pop;
  if (!M.nR || !(Pp.ref.handWage > 0)) return;
  const plist = portList(world, tables);
  const purseLeft = (r) => (o ? Math.max(0, o.purse[r]) : 0);
  // immigration per nation x region
  const Nn = new Float64Array(NN);
  for (let s = 0; s < S; s++) Nn[world.states.nation[s]] += stateN(world, s);
  for (let nn = 0; nn < NN; nn++) {
    const law = world.nations.immigration[nn];
    for (let r = 0; r < M.nR; r++) {
      const prof = M.regions[r].prof;
      if (!prof || !(prof.kIn > 0) || (prof.kInFrom && y < prof.kInFrom) || M.ha < 0) continue;
      let land = null;
      for (const pt of plist) {
        if (world.states.nation[pt.t] !== nn || sailWeeks(world, tables, pt.t, r, pt.steam) < 0) continue;
        const ph = prospects(world, tables, I, pt.t, M.ha);
        if (!land || ph > land.ph) land = { ...pt, ph };
      }
      const prH = regionProspects(world, tables, r, M.ha, y);
      let I0 = 0;
      if (land && prH > 0) {
        const c = chain(sailWeeks(world, tables, land.t, r, land.steam) + POP.STRANGE_WEEKS, Pp.arrived[nn * M.nR + r], Nn[nn]);
        const net = land.ph / prH - 1 - c / 52;
        I0 = prof.kIn * pushOf(world, tables, r, y) * Math.max(0, net) * (POP.IMM_LAW[law] ?? 1) * Nn[nn] * mf / 12;
        I0 = Math.min(I0, Math.max(0, berthLeft[land.t]));
      }
      if (I0 > 0) {
        berthLeft[land.t] -= I0;
        const t = land.t;
        for (const [id, share] of Object.entries(prof.sends)) {
          const q = M.ids.indexOf(id);
          if (q < 0 || !(share > 0)) continue;
          const Iq = I0 * share;
          addIn(world, t * P + q, POP.ARRIVE_AGES.map((a) => a * Iq), prof.lit);
          const gold = Math.min(purseLeft(r), Iq * POP.IMM_CASH_WEEKS * regionProspects(world, tables, r, q, y) * MONTH_TO_WEEK);
          if (gold > 0) payAcross(ctx, HOLDER.OVERSEAS, r, HOLDER.HOUSEHOLDS, t * P + q, gold);
        }
        if (law === 3 && o) {      // Assisted passage: the treasury pays about £1 a head
          const fare = Math.min(Math.max(0, world.nations.treasury[nn]), I0 * POP.ASSIST_FARE * I.wfh[t]);
          if (fare > 0) {
            payAcross(ctx, HOLDER.TREASURY, nn, HOLDER.OVERSEAS, r, fare);
            if (world.fiscal) bookSpend(world, nn, LINE.MIGRATION, fare);           // the budget's assisted-passage line
          }
        }
        fl[t * NCOL_FLOW + COL.IMMIG] += I0;
        Pp.arrived[nn * M.nR + r] += I0;
      }
      const k = nn * M.nR + r, prev = Pp.immNoted[k];
      if ((prev === 0 && I0 > 0) || (prev > 0 && !(I0 > 0)) || (prev > 0 && Math.abs(I0 / prev - 1) >= POP.NOTE_MOVE)) {
        Pp.immNoted[k] = I0 > 0 ? I0 : 0;
        ctx.reason({ kind: 'migrate', actor: { type: 'state', id: tables.states.rows[land?.t ?? 0].id }, act: 'immigrate',
          target: { type: 'region', id: M.regions[r].id }, amount: I0,
          because: [{ factor: 'p_home', value: prH }, { factor: 'p_dest', value: land?.ph ?? 0 }, { factor: 'push', value: pushOf(world, tables, r, y) }] });
      }
    }
  }
  // returns and remittances, to the Hands of the home state
  if (M.ha < 0) return;
  for (let s = 0; s < S; s++) {
    const gH = s * P + M.ha;
    for (let r = 0; r < M.nR; r++) {
      const k = s * M.nR + r, prH = regionProspects(world, tables, r, M.ha, y);
      const back = POP.RETURN_RATE * mf * Pp.abroad5[k];
      if (back > 0) {
        addIn(world, gH, [0, back, 0], null);
        fl[s * NCOL_FLOW + COL.RET] += back;
        const gold = Math.min(purseLeft(r), back * POP.RETURN_YEARS * prH * POP.INCOME_SHARE);
        if (gold > 0) payAcross(ctx, HOLDER.OVERSEAS, r, HOLDER.HOUSEHOLDS, gH, gold);
      }
      const remit = Math.min(purseLeft(r), POP.REMIT * prH * POP.INCOME_SHARE * 12 * Pp.abroad10[k] * mf / 12);
      if (remit > 0) payAcross(ctx, HOLDER.OVERSEAS, r, HOLDER.HOUSEHOLDS, gH, remit);
    }
  }
}

export { par };
