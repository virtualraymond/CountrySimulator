// Construction queue (the dedicated panel): every project the player's states have under way, government and private,
// plus the government waiting queue and its funding. Read-only; the numbers are buildPlan's (state sites, stalls,
// shortages, work done, build weeks).
import * as works from '../core/fiscal/statebuild.js';
import { levelOf } from '../core/fiscal/budget.js';
import { LINE } from '../core/fiscal/consts.js';
import { dateOf, MONTH_WEEKS } from '../core/state.js';
import { buildWeeks, crewPerUnit, siteShortages, INVEST } from '../core/finance/investment.js';

// Keep both construction views on the same eligibility and site identity checks.
export function siteCancellation(sim, me, site) {
  if (!works.canCancelSite(sim.world, me, site)) return null;
  return { site: site.id, started: works.siteStart(sim.world, site), state: sim.tables.states.rows[site.state].id,
    type: site.type, size: site.size, cash: site.cash };
}

/**
 * worksQueue(sim, me) -> { week, queue (each with why: statebuild.waitReason or null), maxQueue, paused, autoPause, sites }
 * paused: the player paused government construction; autoPause: it pauses itself when the treasury reaches 0.
 * sites: { type, state, size, public, cancel, work (0..1 or null), weeksLeft (or null), stalled, stuck, shortages: [good ids] }
 */
export function worksQueue(sim, me) {
  const { tables, world: w } = sim;
  const stateId = (s) => tables.states.rows[s].id;
  const F = w.fiscal ?? null;
  // why each waiting item has not started (statebuild.waitReason; every item nothing holds starts at the next week's step)
  const ctx = { world: w, tables };
  const queue = (F?.queue ?? []).filter((q) => q.nation === me).map((q) => {
    let why = null;
    try { why = works.waitReason(ctx, me, q); } catch { why = null; }
    return { state: stateId(q.state), type: q.type, size: q.size, leg: q.leg ?? null, week: q.week, why };
  });
  const sites = [];
  for (const site of w.sites ?? []) {
    if (site.done || site.abandoned || w.states.nation[site.state] !== me) continue;
    const row = tables.buildings?.rows[tables.buildings.index.get(site.type)];
    const crew = row ? crewPerUnit(row) : 0;
    const weeks = crew > 0 ? buildWeeks(crew) : null;
    const work = site.crewWeeks ? site.workDone / site.crewWeeks : null;
    sites.push({
      type: site.type, state: stateId(site.state), size: site.size, public: works.isStateSite(site), cancel: siteCancellation(sim, me, site),
      // weeks left at this week's pace (construction points are national and fill the queue top down); a site the
      // pool did not reach this week is waiting for points (no estimate)
      work, weeksLeft: work == null || !weeks ? null : pace(site, weeks),
      waiting: work != null && work < 1 && !site.retool && !((site.cpLast ?? 0) > 0),
      stalled: !!site.stall, stuck: site.stuck ?? 0, limit: INVEST.STUCK_WEEKS,
      shortages: siteShortages(w, tables, site),
    });
  }
  return { week: w.week, queue, maxQueue: works.SB.MAX_QUEUE,
    paused: !!F?.worksPaused?.[me], autoPause: !!F?.worksAutoPause?.[me], sites };
}

/** pace(site, weeks) -> weeks left at this week's construction points (cpLast), never under the build time still to run; null when none came. */
function pace(site, weeks) {
  const left = Math.max(0, site.crewWeeks - site.workDone), cp = site.cpLast ?? 0;
  if (!(left > 0)) return Math.max(1, Math.ceil((site.weeks ?? weeks) - (site.age ?? 0)));
  if (!(cp > 0)) return null;
  return Math.max(1, Math.ceil(left / cp), Math.ceil((site.weeks ?? weeks) - (site.age ?? 0)));
}
