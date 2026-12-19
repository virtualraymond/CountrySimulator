// Public works programme (P5-budget s.5.2): auto switch on the 3-month unemployment average, crews target per state,
// new TREASURY works sites (railway when open, else wagon yards), monthly works bonds and site cash.
// Money: works bonds through bonds.issue (buyers pay the treasury), then pay(TREASURY -> SITE) in full; crews and
// materials are paid by the site in the investment stage like any site.

import { HOLDER, pay } from '../money.js';
import { MONTH_WEEKS } from '../state.js';
import * as people from '../people.js';
import * as bonds from '../finance/bonds.js';
import * as investment from '../finance/investment.js';
import { buildingOpen } from '../research/gates.js';
import * as rail from '../trade/rail.js';
import { LINE, FISCAL } from './consts.js';
import { levelOf, unemp, avgU, bookSpend, monthTax, monthInterest } from './budget.js';

const nid = (ctx, n) => ctx.tables.nations.rows[n]?.id ?? n;

/** isWorksSite(site) -> a live TREASURY site of the works programme. */
export const isWorksSite = (site) => !site.done && !site.abandoned && site.ownerType === HOLDER.TREASURY && site.purpose === 'works';

/** crewSize(tables) -> staff units per crew: 1 job on the test model, 20 Hands on full tables. */
export const crewSize = (tables) => (tables.methods ? FISCAL.CREW_FULL : FISCAL.CREW_TEST);

/** liveCrews(world, s) -> Σ live works sites in s of crewWeeks / weeks; and their count. */
export function liveCrews(world, s) {
  let c = 0, k = 0;
  for (const site of world.sites ?? []) {
    if (site.state !== s || !isWorksSite(site)) continue;
    c += site.crewWeeks / Math.max(1, site.weeks); k += 1;
  }
  return { crews: c, count: k };
}

/**
 * aiSwitch(ctx, n): month end. auto: on when avg3 > 0.07, off when avg3 < 0.055 (reason 'budget' works_on / works_off).
 * Player (auto 0): alert 'works-advice' when avg3 crosses 0.07 upward. Forced budget: off.
 */
export function aiSwitch(ctx, n) {
  const { world } = ctx, F = world.fiscal;
  const a3 = avgU(world, n, 3), prev = F.avg3Prev[n];
  F.avg3Prev[n] = a3;
  if (F.forced[n]) { F.works[n] = 0; return; }
  if (!F.auto[n]) {
    if (a3 > FISCAL.WORKS_ON && !(prev > FISCAL.WORKS_ON)) ctx.alert({ kind: 'works-advice', nation: nid(ctx, n), avg3: a3 });
    return;
  }
  let next = F.works[n];
  if (!F.works[n] && a3 > FISCAL.WORKS_ON) next = 1;
  else if (F.works[n] && a3 < FISCAL.WORKS_OFF) next = 0;
  if (next === F.works[n]) return;
  F.works[n] = next;
  ctx.reason({ kind: 'budget', actor: { type: 'nation', id: nid(ctx, n) }, act: next ? 'works_on' : 'works_off', amount: a3,
    because: [{ factor: 'unemployment_avg3', value: a3 }, { factor: 'threshold', value: next ? FISCAL.WORKS_ON : FISCAL.WORKS_OFF }] });
}

/** worksType(ctx, n, s) -> 'railway' when open (test model fromYear; full tables gates + a leg at s whose traffic exceeds its
 *  rail lines, P10 rail lines), else the wagon yard type. */
export function worksType(ctx, n, s) {
  const { world, tables } = ctx, B = tables.buildings;
  if (B?.index?.has('railway') && buildingOpen(world, tables, n, 'railway')) {
    if (!tables.methods) return 'railway';
    if (rail.linesOn(world, tables)) {
      if (rail.bestLegAt(world, tables, s)?.gap > 0) return 'railway';
    } else {
      const id = tables.states.rows[s].id;
      if ((tables.legs?.rows ?? []).some((l) => (l.from === id || l.to === id) && (l.modes ?? []).includes('rail'))) return 'railway';
    }
  }
  if (B?.index?.has('wagons')) return 'wagons';
  if (B?.index?.has('wagonyard')) return 'wagonyard';
  return null;
}

/**
 * target(ctx, n): month end, each state of n: J* = level_works x 0.6 x max(0, u(s) - 0.03) x L(s) / CREW (works off: 0);
 * jobs += 0.25 x (J* - jobs). Then (works on) a new site when gap = jobs - live >= max(1, 0.05 x jobs):
 * size = gap x buildWeeks(cpu) / cpu, cost = projectCost, TREASURY-owned, purpose 'works', no equity, no loan.
 */
export function target(ctx, n) {
  const { world, tables } = ctx, F = world.fiscal, nat = world.states.nation;
  const crew = crewSize(tables), on = F.works[n] === 1, lv = levelOf(world, n, LINE.WORKS);
  for (let s = 0; s < world.dims.nStates; s++) {
    if (nat[s] !== n) continue;
    const L = Math.max(0, people.labourForce(world, s));
    const u = unemp(world, s);
    const jStar = on ? lv * FISCAL.WORKS_SHARE * Math.max(0, u - FISCAL.WORKS_FLOOR) * L / crew : 0;
    F.jobs[s] += FISCAL.JOBS_RAMP * (jStar - F.jobs[s]);
    if (!on) continue;
    const live = liveCrews(world, s);
    const gap = F.jobs[s] - live.crews;
    if (!(gap >= Math.max(FISCAL.GAP_MIN, FISCAL.GAP_SHARE * F.jobs[s])) || live.count >= FISCAL.MAX_WORKS_SITES) continue;
    const type = worksType(ctx, n, s);
    if (!type) continue;
    const row = tables.buildings.rows[tables.buildings.index.get(type)];
    const cpu = investment.crewPerUnit(row);
    if (!(cpu > 0)) continue;
    let size = gap * investment.buildWeeks(cpu) / cpu, line = null;
    if (type === rail.RAIL_TYPE && rail.linesOn(world, tables)) {   // P10 rail lines: the leg with the most unmet traffic
      line = rail.bestLegAt(world, tables, s);
      if (!line) continue;
      size = Math.min(size, line.size * line.gap / rail.bulkPerLevel(tables));
      if (!(size > 0)) continue;
    }
    const cost = investment.projectCost(ctx, type, s, size);
    const i = investment.startSite(ctx, { state: s, type, owner: n, ownerType: HOLDER.TREASURY, purpose: 'works', size, cost,
      equity: 0, loan: 0, bank: -1, priority: false, leg: line?.leg, end: line?.end });
    ctx.reason({ kind: 'invest', actor: { type: 'nation', id: nid(ctx, n) }, act: 'build', target: { type: 'building', id: type },
      where: { state: s }, amount: size, site: i,
      because: [{ factor: 'crews_target', value: F.jobs[s] }, { factor: 'crews_live', value: live.crews }, { factor: 'unemployment', value: u }] });
  }
}

/**
 * fund(ctx, n, nextMonth): month end, after new sites. want_i = max(0, 1.2 x weeks of next month x cost_i / weeks_i - cash_i);
 * one 20-year works bond for Σ want (worksIssued += sold), then TREASURY -> SITE want_i in full (worksPaid; line WORKS).
 * The unsold part leaves the treasury short: the deficit issue at 6.4 the same week.
 */
export function fund(ctx, n, nextMonth) {
  const { world } = ctx, F = world.fiscal, sites = world.sites ?? [];
  const wk = MONTH_WEEKS[nextMonth];
  const wants = [];
  let tot = 0;
  for (let i = 0; i < sites.length; i++) {
    const site = sites[i];
    if (site.owner !== n || !isWorksSite(site)) continue;
    const w = Math.max(0, FISCAL.FUND_MARGIN * wk * (site.cost ?? 0) / Math.max(1, site.weeks) - site.cash);
    if (w > 0) { wants.push([i, w]); tot += w; }
  }
  if (!(tot > 0)) return;
  if (bonds.inSpell(world, n)) {
    // Default spell (owner answer K (a), 16 Dec 2026): no bond sells; the works programme is paid first within revenue:
    // at most the month's taxes less the overdraft and the month's interest; each site gets the same share of its want.
    const mw = MONTH_WEEKS[(nextMonth + 11) % 12];
    const avail = Math.max(0, monthTax(world, n, mw) + Math.min(0, world.nations.treasury[n]) - monthInterest(world, n, mw));
    const f = Math.min(1, avail / tot);
    let paid = 0;
    for (const [i, w] of wants) {
      const x = w * f;
      if (!(x > 0)) continue;
      pay(world, HOLDER.TREASURY, n, HOLDER.SITE, i, x);
      bookSpend(world, n, LINE.WORKS, x, world.sites[i]?.state ?? -1);
      paid += x;
    }
    F.worksPaid[n] += paid;
    return;
  }
  const before = world.nations.debt[n];
  bonds.issue(ctx, n, { face: tot, kind: FISCAL.WORKS_BOND, purpose: 'works' });
  // sold = the debt delta; a full sale is booked as exactly tot (the delta of a large debt carries float noise, which
  // made worksPaid >= worksIssued fail by 1e-11; Phase 10)
  const sold = Math.max(0, world.nations.debt[n] - before);
  F.worksIssued[n] += sold >= tot * (1 - 1e-9) ? tot : sold;
  for (const [i, w] of wants) {
    pay(world, HOLDER.TREASURY, n, HOLDER.SITE, i, w);
    bookSpend(world, n, LINE.WORKS, w, world.sites[i]?.state ?? -1);
  }
  F.worksPaid[n] += tot;                                   // Σ w in the same order as tot (no float drift vs worksIssued)
}
