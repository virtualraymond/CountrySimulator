// Read-only counterpart to state_build and nudge. Reuse the simulation's checks and
// estimate funding at today's prices, before any competing projects are started.
import { MONTH_WEEKS, dateOf } from '../core/state.js';
import * as works from '../core/fiscal/statebuild.js';
import { checkNudge } from '../core/fiscal/levies.js';
import { levelOf, bufferOf, capOf } from '../core/fiscal/budget.js';
import { goodShortage } from '../core/market/shortage.js';
import { HOLDER } from '../core/money.js';
import { FISCAL, LINE } from '../core/fiscal/consts.js';
import { projectCost, buildWeeks, crewPerUnit, matPerUnit, siteShortages, INVEST, candidates, placeHold, LIMIT, levelLimit, limitRoom } from '../core/finance/investment.js';
import { RAIL_TYPE, linesOn, bestLegAt, legSize } from '../core/trade/rail.js';
import { legGraph } from '../core/trade/legs.js';

/**
 * investorView(sim, me, type) -> what private investors make of this type in each of your states (the same numbers
 * the monthly plan uses: candidates + placeHold): return, hurdle, the hold code, room under the level limit and what
 * limits it (a deposit, a land slot, the harbour), whether the state imports the good, free workers. States where
 * investors may not build it at all carry no candidate (public type, missing technology).
 */
export function investorView(sim, me, type) {
  const { tables, world: w } = sim;
  const row = tables.buildings?.rows[tables.buildings.index.get(type)];
  if (!row) return null;
  const ctx = { world: w, tables };
  let all = [];
  try { all = w.invest?.profitRing ? candidates(ctx, me).filter((c) => c.type === type) : []; } catch { all = []; }
  const lim = LIMIT[type] ?? null;
  const limitKind = type === 'port' || type === 'shipyard' ? 'harbour' : lim ? (lim[0] === 'dep' ? 'deposit' : lim[0] === 'slot' ? 'land' : 'none') : null;
  const states = [];
  for (let s = 0; s < w.dims.nStates; s++) {
    if (w.states.nation[s] !== me) continue;
    const st = tables.states.rows[s];
    const cap = levelLimit(tables, { type, state: s });
    const room = limitRoom(ctx, s, type);
    const dep = lim?.[0] === 'dep' ? (st.deposits ?? []).find((d) => d.good === lim[1]) ?? null : null;
    const c = all.find((x) => x.state === s) ?? null;
    let hold = null, u = null, pl = null;
    if (c) {
      u = c.perUnit; pl = c.place;
      hold = placeHold(c);
      if (!hold && pl?.staff && pl.staff.prof >= 0 && pl.staff.perCap > 0 && pl.staff.free / pl.staff.perCap < INVEST.MIN_SIZE) hold = 'no_staff';
    }
    states.push({
      state: st.id, candidate: !!c, hold,
      ret: u?.ret ?? null, raw: u?.raw ?? null, hurdle: u?.hurdle ?? null, signal: u?.signal ?? null, coming: u?.coming ?? null,
      exp: u?.exp ?? null, cost: u?.cost ?? null, ownRet: pl?.own?.ret ?? null,
      newLine: !!pl?.newLine, imports: pl ? !!pl.imports : null, buys: pl?.buys ?? null, makes: pl?.makes ?? null,
      staffFree: pl?.staff?.free != null && Number.isFinite(pl.staff.free) ? pl.staff.free : null, staffPerUnit: pl?.staff?.perCap ?? null,
      staffProf: pl?.staff?.prof >= 0 ? tables.professions?.rows?.[pl.staff.prof]?.name ?? null : null,   // night 3: whose jobless the column counts
      cap: Number.isFinite(cap) ? cap : null, room: Number.isFinite(room) ? room : null,
      deposit: dep ? { good: dep.good, known: dep.known ?? 0, potential: dep.potential ?? null } : null,
    });
  }
  return { type, public: !!row.public, unlockTechs: row.unlockTechs ?? [], limitKind, limitOf: lim?.[1] ?? null, minSize: INVEST.MIN_SIZE, states };
}

export function buildPlan({ sim, me, receipts, outcomes }, type, { size = 1, rate = .05, weeks = 260, receiptId } = {}) {
  const { tables, world: w } = sim;
  // Check helpers lazily initialise fiscal fields on old saves. Keep those writes local.
  const F = w.fiscal ? { ...w.fiscal } : null;
  const world = { ...w, fiscal: F };
  const ctx = { world, tables };
  const stateId = (s) => tables.states.rows[s].id;
  const row = tables.buildings?.rows[tables.buildings.index.get(type)];
  const crew = row ? crewPerUnit(row) : 0;
  const month = dateOf(w.week).month;
  const queue = (F?.queue ?? []).filter(q => q.nation === me).map(q => ({
    state: stateId(q.state), type: q.type, size: q.size, leg: q.leg ?? null, week: q.week,
  }));
  const funding = {
    queue, maxQueue: works.SB.MAX_QUEUE, allocation: F ? levelOf(w, me, LINE.STATE_WORKS) : 0,
    cap: F ? Math.min(capOf(w, me), F.forced[me] ? FISCAL.FORCED_CAP : Infinity) : 0,
    forced: !!F?.forced[me], room: F ? w.nations.treasury[me] - bufferOf(w, me, MONTH_WEEKS[month]) : 0,
  };
  if (type == null) return funding;
  const states = [];
  const rail = type === RAIL_TYPE && linesOn(w, tables);
  for (let s = 0; s < w.dims.nStates; s++) {
    if (w.states.nation[s] !== me) continue;
    const state = stateId(s);
    const reason = F ? works.check(ctx, me, { type, size, state }) : 'no_fiscal';
    const link = rail ? bestLegAt(w, tables, s) : null;
    const leg = link?.leg ?? null;
    const end = link ? stateId(link.end ? legGraph(tables).from[leg] : legGraph(tables).to[leg]) : null;
    const duration = crew > 0 ? buildWeeks(crew) : null;
    const cost = duration && size > 0 && (!rail || link)
      ? projectCost(ctx, type, s, size * (link?.size ?? 1)) : null;
    const need = cost == null ? null : works.firstMonth(cost, duration, MONTH_WEEKS[(month + 1) % 12]);
    const materials = row && cost != null ? matPerUnit(tables,row).map(m => ({
      good:m.id, shortage:goodShortage(w,tables,s,m.g), qty:m.q * size * (link?.size ?? 1),
    })) : [];
    const queued = queue.reduce((n,q) => q.state === state && q.type === type ? n + q.size : n, 0);
    let building = 0;
    const projects = [];
    for (const site of w.sites ?? []) {
      if (site.state !== s || site.type !== type || site.done || site.abandoned) continue;
      projects.push({
        shortages: siteShortages(w,tables,site), public: works.isStateSite(site), stalled: !!site.stall, stuck: site.stuck, limit: INVEST.STUCK_WEEKS,
        work: site.crewWeeks ? site.workDone / site.crewWeeks : null,
        materials: Object.entries(site.mat ?? {}).map(([good, total]) => ({good,total,got:site.got[good] ?? 0})),
      });
      building += site.size / (rail && site.leg >= 0 ? legSize(w, tables, site.leg) : 1);
    }
    states.push({ state, reason, leg, end, cost, weeks: duration, need, materials, queued, building, projects,
      outcome: outcomes?.get(type + '/' + s) ?? null });
  }
  const eligible = w.buildings.filter(b => b.type === type && !b.closed && w.states.nation[b.state] === me
    && (b.ownerType ?? HOLDER.OWNERS) === HOLDER.OWNERS);
  const weekly = eligible.reduce((sum,b) => sum + rate * Math.max(0, b.acct?.revenue ?? 0), 0);
  const active = (F?.nudges ?? []).filter(x => x.nation === me && ['licence','subsidy'].includes(x.kind));
  const reason = F ? checkNudge(ctx, me, { kind: 'subsidy', type, rate, weeks }) : 'no_fiscal';
  return {
    type, size, week: w.week, states, ...funding,
    subsidy: { rate, weeks, reason, active, eligible: eligible.length, weekly }, receipt: receipts?.get(receiptId) ?? null,
    investors: investorView(sim, me, type),
  };
}
