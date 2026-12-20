// Read-only counterpart to state_build and nudge. Reuse the simulation's checks and
// estimate funding at today's prices, before any competing projects are started.
import { MONTH_WEEKS, dateOf } from '../core/state.js';
import * as works from '../core/fiscal/statebuild.js';
import { checkNudge, fullSubsidyOf } from '../core/fiscal/levies.js';
import { levelOf, bufferOf, capOf } from '../core/fiscal/budget.js';
import { goodShortage } from '../core/market/shortage.js';
import { HOLDER } from '../core/money.js';
import { FISCAL, LINE } from '../core/fiscal/consts.js';
import { projectCost, projectRate, buildWeeks, crewPerUnit, matPerUnit, siteShortages, INVEST, candidates, privateQuote, minSizeOf, LIMIT, levelLimit, limitRoom, queuedLevels } from '../core/finance/investment.js';
import { RAIL_TYPE, linesOn, bestLegAt, legSize } from '../core/trade/rail.js';
import { siteCancellation, projectForecast } from './works-queue.js';
import { legGraph } from '../core/trade/legs.js';
import { queuedNote } from '../core/finance/forecast.js';
import { listServices } from '../core/state.js';
import { isFixedType } from '../core/trade/centre.js';
import { buildMult, fxTexts, buildCostKey } from '../core/politics/principles.js';

/**
 * investorView(sim, me, type) -> what private investors make of this type in each of your states (the same numbers
 * the monthly plan uses: candidates + privateQuote): return, hurdle, the hold code, room under the level limit and what
 * limits it (a deposit, a land slot, the harbour), whether the state imports the good, free workers. States where
 * investors may not build it at all carry no candidate (public type, missing technology).
 */
/** pendingOf(sim, me) -> [{ state, type, size }] the nation's Build orders given since the last week ran (still in the inbox, checked as
 *  the week will check them), so the forecast counts them at once (core/finance/forecast.js queuedOf). */
export function pendingOf(sim, me) {
  const { tables, world } = sim, ctx = { world: { ...world, fiscal: world.fiscal ? { ...world.fiscal } : null }, tables }, out = [];
  for (const c of sim.inbox ?? []) {
    if (c?.kind !== 'state_build' || c.src === 'ai' || c.args?.leg != null || tables.nations.index.get(c.nation) !== me) continue;
    const a = c.args ?? {}, s = typeof a.state === 'number' ? a.state : tables.states.index.get(a.state);
    if (s === undefined || works.check(ctx, me, a)) continue;
    out.push({ state: s, type: a.type, size: a.size ?? 1 });
  }
  return out;
}

/** expandOf(tables, d) -> the hover of a + (Victoria 3 CAN_EXPAND_BUILDING_TOOLTIP) for one level from candidate.detail():
 *  bal / balNo its weekly Balance at forecast prices with and without itself (the forecast includes the impact on levels already
 *  there after settlement), productivity (V3 concept_productivity:
 *  (revenue - input costs) x 52 / workforce, here per 1,000 workers, the wage unit) at forecast and at today's prices,
 *  and its goods and jobs. */
function expandOf(tables, d) {
  const name = (it) => it.kind === 'good' ? { id: tables.goods.rows[it.idx]?.id, name: tables.goods.rows[it.idx]?.name ?? tables.goods.rows[it.idx]?.id }
    : { id: listServices(tables)[it.idx]?.id ?? listServices(tables)[it.idx], name: listServices(tables)[it.idx]?.name ?? listServices(tables)[it.idx]?.id ?? listServices(tables)[it.idx] };
  const staff = d.at.staff.reduce((a, x) => a + x.n, 0);
  const prod = (v) => staff > 0 ? 52 * (v.rev - v.in.reduce((a, x) => a + x.value, 0)) / staff : null;
  return {
    bal: d.at.bal, impact: d.at.impact, run: d.at.run, balNo: d.no?.bal ?? d.at.bal, prod: prod(d.at), prodNow: prod(d.now),
    out: d.at.out.map((x) => ({ ...name(x.item), kind: x.item.kind, qty: x.qty, value: x.value })),
    in: d.at.in.map((x) => ({ ...name(x.item), kind: x.item.kind, qty: x.qty, value: x.value })),
    jobs: d.at.staff.map((x) => ({ prof: tables.professions?.rows?.[x.prof]?.name ?? 'Workers', n: x.n, wage: x.wage })),
  };
}

export function investorView(sim, me, type) {
  const { tables, world: w } = sim;
  const row = tables.buildings?.rows[tables.buildings.index.get(type)];
  if (!row) return null;
  const ctx = { world: w, tables, pending: pendingOf(sim, me) };
  let all = [];
  try { all = w.invest?.profitRing ? candidates(ctx, me).filter((c) => c.type === type) : []; } catch { all = []; }
  const lim = LIMIT[type] ?? null;
  const limitKind = type === 'port' || type === 'shipyard' ? 'harbour' : lim ? (lim[0] === 'dep' ? 'deposit' : lim[0] === 'slot' ? 'land' : 'none') : null;
  const states = [];
  for (let s = 0; s < w.dims.nStates; s++) {
    if (w.states.nation[s] !== me) continue;
    const st = tables.states.rows[s];
    const cap = levelLimit(tables, { type, state: s });
    const room = works.orderRoom(ctx, s, type);   // waiting state projects take room; private sites under construction do not block an order
    const dep = lim?.[0] === 'dep' ? (st.deposits ?? []).find((d) => d.good === lim[1]) ?? null : null;
    const c = all.find((x) => x.state === s) ?? null;
    let hold = null, u = null, pl = null;
    if (c) {
      u = c.perUnit; pl = c.place;
      hold = privateQuote(ctx, me, c).why;
    }
    states.push({
      state: st.id, candidate: !!c, hold, funding: c?.funding,
      ret: u?.ret ?? null, raw: u?.raw ?? null, rev: u?.rev ?? null, bal: u?.bal ?? null, hurdle: u?.hurdle ?? null, signal: u?.signal ?? null, coming: u?.coming ?? null,
      exp: u?.exp ?? null, cost: u?.cost ?? null, ownRet: pl?.own?.ret ?? null,
      newLine: !!pl?.newLine, imports: pl ? !!pl.imports : null, buys: pl?.buys ?? null, makes: pl?.makes ?? null,
      staffPool: pl?.staff?.pool ?? 0, staffFree: pl?.staff?.free != null && Number.isFinite(pl.staff.free) ? pl.staff.free : null, staffPerUnit: pl?.staff?.perCap ?? null,
      staffProf: pl?.staff?.prof >= 0 ? tables.professions?.rows?.[pl.staff.prof]?.name ?? null : null,
      cap: Number.isFinite(cap) ? cap : null, room: Number.isFinite(room) ? room : null,
      deposit: dep ? { good: dep.good, known: dep.known ?? 0, potential: dep.potential ?? null } : null,
      expand: c?.detail ? expandOf(tables, c.detail()) : null,
    });
  }
  return { type, public: !!row.public, fixed: isFixedType(type), unlockTechs: row.unlockTechs ?? [], limitKind, limitOf: lim?.[1] ?? null, minSize: minSizeOf(all[0]), states,
    queued: all.length ? queuedNote(ctx, me, type, all[0].state) : [] };   // levels queued or building in your nation that the forecast counts (core/finance/forecast.js)
}

export function buildPlan({ sim, me, receipts, outcomes, hist }, type, { size = 1, rate = .05, weeks = 260, receiptId } = {}) {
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
    queue,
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
    const k = buildMult(w, type, s);   // Trade League principles: a port, wagon yard, railway or university site needs fewer materials and points (as startSite)
    const duration = crew > 0 ? buildWeeks(crew * k, projectRate(w, tables, s)) : null;
    const cost = duration && size > 0 && (!rail || link)
      ? projectCost(ctx, type, s, size * (link?.size ?? 1)) : null;   // the principle cut is in it
    const materials = row && cost != null ? matPerUnit(tables,row).map(m => ({
      good:m.id, shortage:goodShortage(w,tables,s,m.g), qty:m.q * size * (link?.size ?? 1) * k,
    })) : [];
    const queued = queue.reduce((n,q) => q.state === state && q.type === type ? n + q.size : n, 0);
    let building = 0;
    const projects = [];
    for (const site of w.sites ?? []) {
      if (site.state !== s || site.type !== type || site.done || site.abandoned) continue;
      // every level is its own construction: the government's one-level sites of this building here are one line (levels),
      // showing the level at the front; cancel names the last one (worker/works-queue.js does the same for the queue)
      const lead = works.isStateSite(site) && !site.retool && !(site.leg >= 0) && site.size === 1 && !(site.sizeAll > 1)
        ? projects.find((p) => p.levels && p.priority === !!site.priority) : null;
      if (lead) {
        lead.levels += 1;
        const c = siteCancellation(sim, me, site);
        if (c) lead.cancel = { ...c, levels: lead.levels };
        building += site.size;
        continue;
      }
      projects.push({
        ...(works.isStateSite(site) && !site.retool && !(site.leg >= 0) && site.size === 1 && !(site.sizeAll > 1) ? { levels: 1, priority: !!site.priority } : {}),
        cancel: siteCancellation(sim, me, site),
        shortages: siteShortages(w,tables,site), public: works.isStateSite(site), stalled: !!site.stall, stuck: site.stuck, limit: INVEST.STUCK_WEEKS,
        ...projectForecast(site, hist),
        work: site.crewWeeks ? site.workDone / site.crewWeeks : null,
        cp: site.crewWeeks > 0 ? { bought: site.cpLast ?? 0, own: site.ownLast ?? 0 } : null,   // construction points this week: from the sector / by the site's own crews
        materials: Object.entries(site.mat ?? {}).map(([good, total]) => ({good,total,got:site.got[good] ?? 0})),
      });
      building += site.size / (rail && site.leg >= 0 ? legSize(w, tables, site.leg) : 1);
    }
    states.push({ state, reason, leg, end, cost, weeks: duration, materials, queued, building, projects,
      outcome: outcomes?.get(type + '/' + s) ?? null });
  }
  const eligible = w.buildings.filter(b => b.type === type && !b.closed && w.states.nation[b.state] === me);   // any owner: the subsidy is per building
  const weekly = eligible.reduce((sum,b) => sum - Math.min(0, b.acct?.profit ?? 0), 0);   // this week's losses the treasury would cover
  const active = (F?.nudges ?? []).filter(x => x.nation === me && x.kind === 'licence');
  if (F && fullSubsidyOf(w, me).includes(type)) active.push({ kind: 'subsidy', type });
  const reason = F ? checkNudge(ctx, me, { kind: 'subsidy', type }) : 'no_fiscal';
  return {
    type, size, week: w.week, states, ...funding,
    principles: fxTexts(w, me, [buildCostKey(type), 'buildSpeed'].filter(Boolean)),   // hover lines of the cost and the time ("Trade League principle: Construction +10%")
    subsidy: { reason, active, eligible: eligible.length, weekly }, receipt: receipts?.get(receiptId) ?? null,
    investors: investorView(sim, me, type),
  };
}
