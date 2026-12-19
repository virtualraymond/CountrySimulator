// Construction queue (the dedicated panel): every project the player's states have under way, government and private,
// plus the government waiting queue and its funding. Read-only; the numbers are buildPlan's (state sites, stalls,
// shortages, work done, build weeks).
import * as works from '../core/fiscal/statebuild.js';
import { levelOf } from '../core/fiscal/budget.js';
import { LINE } from '../core/fiscal/consts.js';
import { dateOf, MONTH_WEEKS } from '../core/state.js';
import { ownerPlan, buildAudit } from '../core/finance/buildAudit.js';
import { buildWeeks, crewPerUnit, siteShortages, siteOrder, INVEST, candidates, privateQuote, queuedLevels, limitRoom, limitUse } from '../core/finance/investment.js';
import { serviceOf, cpBillOf } from '../core/finance/construction.js';
import { legSize } from '../core/trade/rail.js';
import { legGraph } from '../core/trade/legs.js';
import { recipeOf } from '../core/production.js';
import { switchesOf } from './snapshot.js';

/**
 * efficiency(sim, me) -> the nation's construction points this week, Victoria 3 style (points are national: one pool).
 * full: points a week at every level fully staffed and supplied; made: what the sector can make now (levels x staffed run x
 * input throughput); staff: made share lost to staffing; input: throughput from the scarcest input (50% floor, production.js);
 * shorts: [{ good, fill }] inputs delivered under 95%; used: points bought this week (the national market's sold, finished
 * sites included); offered: points the sector put on sale (what was wanted, at most made); dry: every offered point was
 * bought, so a project that got none was waiting for points; levels. sectors: one row per state's construction sector, most
 * points first: { id, state, levels, full, made, method, to (switch waiting for equipment, else null), got, shorts }.
 */
export function efficiency(sim, me) {
  const { tables, world: w } = sim;
  const k = serviceOf(tables);
  const out = { full: 0, made: 0, run: 1, input: 1, shorts: [], used: 0, offered: 0, dry: false, levels: 0, sectors: [] };
  if (k < 0) return out;
  const fill = new Map();
  let ranW = 0, inW = 0;
  const sw = switchesOf(w);
  for (let b = 0; b < w.buildings.length; b++) {
    const bd = w.buildings[b];
    if (bd.type !== 'construction' || w.states.nation[bd.state] !== me || !(bd.built > 0)) continue;
    const r = recipeOf(tables, bd), o = r.outputs.find((x) => x.item.kind === 'service' && x.item.idx === k);
    if (!o) continue;
    const full = o.perCap * bd.built, open = o.perCap * Math.max(0, bd.capacity) * (bd.run ?? 1), f = bd.inFactor ?? 1;
    out.levels += bd.built; out.full += full; out.made += open * f; ranW += open; inW += open * f;
    const s = sw.get(b), mine = [];
    out.sectors.push({ id: bd.id, state: tables.states.rows[bd.state].id, levels: bd.built, full, made: open * f, method: bd.method,
      to: s?.to ?? null, got: s?.got ?? 0, shorts: mine });
    r.inputs.forEach((x, i) => {
      if (x.item.kind !== 'good' || !(x.perCap > 0)) return;
      const id = tables.goods.rows[x.item.idx].id, d = bd.inFill?.[i] ?? 1, a = fill.get(id) ?? [0, 0];
      a[0] += open * d; a[1] += open; fill.set(id, a);
      if (d < 0.95) mine.push({ good: id, fill: d });
    });
  }
  out.run = out.full > 0 ? ranW / out.full : 1;
  out.input = ranW > 0 ? inW / ranW : 1;
  for (const [good, [d, n]] of fill) if (n > 0 && d / n < 0.95) out.shorts.push({ good, fill: d / n });
  out.shorts.sort((a, b) => a.fill - b.fill);
  out.sectors.sort((a, b) => b.made - a.made);
  const s0 = w.states.nation.indexOf(me);
  if (s0 >= 0) {   // services.clearConstruction writes the national figures to every state of the nation
    const i = s0 * (w.services.band.length / w.dims.nStates) + k;
    out.used = w.services.sold[i] ?? 0; out.offered = w.services.supply[i] ?? 0;
  }
  out.dry = out.offered > 0.05 && out.used >= out.offered - 0.05;
  return out;
}

// Keep both construction views on the same eligibility and site identity checks.
export function siteCancellation(sim, me, site) {
  if (!works.canCancelSite(sim.world, me, site)) return null;
  return { site: site.id, started: works.siteStart(sim.world, site), state: sim.tables.states.rows[site.state].id,
    type: site.type, size: site.size, cash: site.cash };
}

// A saved game has no decision history. Until the next monthly plan, quote the
// same candidates at current prices, without promising labour or spending money.
function returnsOf(ctx, me) {
  const { world: w } = ctx;
  let plan = ownerPlan(w, me);
  if (!plan) {
    const audit = buildAudit(ctx, me, 'preview');
    if (w.invest?.profitRing) for (const c of candidates(ctx, me, me, audit, true)) {
      if (c.place?.room !== undefined && c.leg === undefined)
        c.place.room = Math.max(0, c.place.room - queuedLevels(ctx, c.state, c.type));
      audit.record(c, privateQuote(ctx, me, c).why ?? 'forecast');
    }
    plan = audit.finish(w.invest?.banPrivate ? 'private_disabled' : null);
  }
  // A different hold can mask a full deposit. Check live room for both lists,
  // leaving the stored decisions and the diagnostic log intact.
  const used = limitUse(ctx);
  const fits = x => {
    if (x.leg != null) return true;
    const s = ctx.tables.states.index.get(x.state);
    return limitRoom(ctx, s, x.type, used) - queuedLevels(ctx, s, x.type) >= 1;
  };
  const ranking = [];
  for (const x of plan.ranking) {
    if (x.why !== 'limit' && fits(x)) ranking.push(x);
    else if (x.selected) ranking.push({ ...x, full: true }); // the chosen level can take the last slot
  }
  return { ...plan, ranking, excluded: plan.excluded.filter(fits), date: dateOf(plan.week, w.startYear) };
}

/**
 * worksQueue(sim, me) -> { week, queue (each with why: statebuild.waitReason or null), paused, autoPause, sites }
 * paused: government construction paused; cashHold: automatically for lack of cash; autoPause: it pauses itself when the treasury reaches 0.
 * sites: { type, state, size, public, cancel, work (0..1 or null), weeksLeft (or null), stalled, stuck, shortages: [good ids],
 *   cost: { paid (since it started), week (paid this week), left (still to pay at today's prices), payer: treasury | owners | bank } }
 * spend: { gov, priv } each { week, paid, left }: the same summed over the government's and the private projects
 * Every level is its own construction and its own row (buildings-construction.md): got = points it got this week, active = 1
 * when it got some, track = a railway site's track levels (its size / leg size), to = a railway's far end, left = points it still needs, allWeeks = weeksLeft; cancel.levels = the government's one-level sites of
 * that building in the state, so cancelling can take one level or all of them.
 * points: { made (a week, efficiency), queued (points every project under way and waiting still needs), weeks (queued / made) }
 */
export function worksQueue(sim, me, hist = null, returns = false) {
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
  // the pool's order (investment.queueSiteService): government and private queues each priority first, then the oldest;
  // 'ahead' = points the sites above it in its own queue took
  const mine = [];
  (w.sites ?? []).forEach((site, i) => { if (!site.done && !site.abandoned && w.states.nation[site.state] === me) mine.push([site, i]); });
  mine.sort((a, b) => siteOrder(a[0], b[0]) || a[1] - b[1]);
  const eff = efficiency(sim, me);
  const k = serviceOf(tables), nK = w.services.band.length / w.dims.nStates, nG = w.dims.nGoods;
  // what is left to pay at today's prices: the points still to buy at their cost, plus the materials not yet delivered
  const leftOf = (site) => {
    let v = k >= 0 ? Math.max(0, site.crewWeeks - site.workDone) * (w.services.price[site.state * nK + k] || 0) : 0;
    for (const id of Object.keys(site.mat ?? {})) {
      const g = tables.goods.index.get(id);
      if (g != null) v += Math.max(0, site.mat[id] - (site.got?.[id] ?? 0) - (site.skip?.[id] ?? 0)) * (w.markets.price[site.state * nG + g] || 0);
    }
    return v;
  };
  const spend = { gov: { week: 0, paid: 0, left: 0 }, priv: { week: 0, paid: 0, left: 0 } };
  const ahead2 = { gov: 0, priv: 0 };
  for (const [site] of mine) {
    const side = works.isStateSite(site) ? 'gov' : 'priv', ahead = ahead2[side];
    const row = tables.buildings?.rows[tables.buildings.index.get(site.type)];
    const crew = row ? crewPerUnit(row) : 0;
    const weeks = crew > 0 ? buildWeeks(crew, site.rate) : null;
    const work = site.crewWeeks ? site.workDone / site.crewWeeks : null;
    const cost = { paid: site.paid ?? 0, week: site.payLast ?? 0, left: site.retool ? 0 : leftOf(site),
      payer: works.isStateSite(site) ? 'treasury' : site.foreclosed ? 'bank' : 'owners' };
    for (const x of ['paid', 'left']) spend[side][x] += cost[x];
    // railway: a stretch of a line, size = its track levels x leg size (buildings-construction.md)
    const leg = site.leg >= 0 ? { n: legSize(w, tables, site.leg), G: legGraph(tables) } : null;
    const rail = leg ? { levels: 1, track: leg.n > 0 ? site.size / leg.n : 0, to: stateId(site.end === 1 ? leg.G.from[site.leg] : leg.G.to[site.leg]) } : {};
    sites.push({ ...rail, cost, left: site.retool ? 0 : Math.max(0, (site.crewWeeks ?? 0) - (site.workDone ?? 0)), 
      type: site.type, state: stateId(site.state), size: site.size, all: site.sizeAll ?? site.size, public: works.isStateSite(site), cancel: siteCancellation(sim, me, site),
      // weeks left at this week's pace (construction points are national and fill the queue top down); a site the
      // pool did not reach this week is waiting for points (no estimate)
      work, weeksLeft: work == null || !weeks ? null : pace(site, weeks),
      // waiting for points: it got none and the projects above it used every point the nation made (its own materials,
      // if short, are named in the hover, not as the cause)
      waiting: work != null && work < 1 && !site.retool && !((site.cpLast ?? 0) > 0) && (site.cpPostLast ?? 0) > 0 && eff.dry,
      // held by its own materials: it ordered no points this week because none of its next week's materials had arrived
      needs: work != null && work < 1 && !site.retool && !((site.cpLast ?? 0) > 0) && !((site.cpPostLast ?? 0) > 0) && !site.stall
        ? Object.keys(site.want ?? {}).filter((id) => site.want[id] > 1e-9) : [],
      cp: site.crewWeeks > 0 ? { got: site.cpLast ?? 0, rate: site.rate ?? INVEST.SITE_RATE, ahead, priority: !!site.priority } : null,
      stalled: !!site.stall, stuck: site.stuck ?? 0, limit: INVEST.STUCK_WEEKS,
      shortages: siteShortages(w, tables, site),
    });
    ahead2[side] += site.cpLast ?? 0;
  }
  let queued = 0;
  for (const s of sites) queued += s.left;
  for (const q of (F?.queue ?? [])) {
    if (q.nation !== me) continue;
    const row = tables.buildings?.rows[tables.buildings.index.get(q.type)];
    queued += (row ? crewPerUnit(row) : 0) * q.size * (q.leg >= 0 ? legSize(w, tables, q.leg) : 1);
  }
  const points = { made: eff.made, queued, weeks: queued > 0.05 && eff.made > 0.05 ? Math.ceil(queued / eff.made) : null };
  const receipts = w.invest?.constructionReceipts?.filter(s => w.states.nation[s.state] === me);
  const goods = goodsFor(sim, me, receipts ?? mine.map(([s]) => s), hist);
  for (const side of ['gov', 'priv']) spend[side].week = goods[side].total;
  return { week: w.week, ...(returns ? { returns: returnsOf(ctx, me) } : {}), eff, points, queue, spend, goods, pool: poolOf(w, me, hist),
    treasuryEmpty: w.nations.treasury[me] <= 0, paused: works.worksPaused(w, me), cashHold: F?.worksPaused?.[me] !== 1 && works.worksPaused(w, me),
    autoPause: !!F?.worksAutoPause?.[me], autoBuild: !!w.ai?.autoBuild?.[me], privateBan: !!w.invest?.banPrivate, sites: perLevel(sites) };
}

/**
 * goodsFor(sim, me, sites, hist) -> Victoria 3's Goods for Construction: what government and private construction paid this
 * week, by good. { gov, priv } each { total, lines: [{ good, value }] (most first), wage }: a site's own goods (fittings,
 * materials) as it bought them, its construction points split by what one point cost (construction.cpBillOf: the goods
 * of a point, which add up to its price). total = everything the side's sites paid (site.payLast).
 * chart: { fromWeek, values } the last 52 weeks of both sides together (history rings conGov + conPriv), or null.
 */
export function goodsFor(sim, me, sites, hist) {
  const { world: w } = sim;
  const bill = cpBillOf(w, me);
  const per = bill ? bill.wage + Object.values(bill.goods).reduce((a, x) => a + x, 0) : 0;
  const side = () => ({ total: 0, wage: 0, by: new Map() });
  const out = { gov: side(), priv: side() };
  for (const site of sites) {
    const o = out[works.isStateSite(site) ? 'gov' : 'priv'], paid = site.payLast ?? 0;
    if (!(paid > 0)) continue;
    o.total += paid;
    let own = 0;
    for (const [id, v] of Object.entries(site.payLastG ?? {})) { own += v; o.by.set(id, (o.by.get(id) ?? 0) + v); }
    const pts = Math.max(0, paid - own);   // the rest paid its construction points
    if (!(pts > 0)) continue;
    if (!(per > 0)) { o.wage += pts; continue; }
    o.wage += pts * bill.wage / per;
    for (const [id, v] of Object.entries(bill.goods)) o.by.set(id, (o.by.get(id) ?? 0) + pts * v / per);
  }
  const fin = (o) => ({ total: o.total, wage: o.wage, lines: [...o.by].filter(([, v]) => v > 0.005).map(([good, value]) => ({ good, value })).sort((a, b) => b.value - a.value) });
  let chart = null;
  if (hist) {
    try {
      const g = hist.series({ field: 'conGov', index: me, weeks: 52 }), p = hist.series({ field: 'conPriv', index: me, weeks: 52 });
      const a = g?.values?.[0] ?? [], b = p?.values?.[0] ?? [];
      chart = { fromWeek: g.fromWeek, values: a.map((x, i) => (Number.isFinite(x) || Number.isFinite(b[i]) ? (Number.isFinite(x) ? x : 0) + (Number.isFinite(b[i]) ? b[i] : 0) : null)) };
    } catch { chart = null; }
  }
  return { gov: fin(out.gov), priv: fin(out.priv), chart };
}

/** poolOf(w, me, hist) -> Victoria 3's Investment Pool line: { cash: the owners' money, change: since last week (null before a week) }. */
function poolOf(w, me, hist) {
  const cash = w.nations.ownersCash?.[me] ?? 0;
  let change = null;
  try {
    const v = hist?.series({ field: 'ownersCash', index: me, weeks: 2 })?.values?.[0] ?? [];
    if (v.length === 2 && Number.isFinite(v[0]) && Number.isFinite(v[1])) change = v[1] - v[0];
  } catch { change = null; }
  return { cash, change };
}

/** perLevel(rows) -> one row per site; a one-level government site's cancel carries how many of its building the state builds. */
function perLevel(rows) {
  const n = new Map();
  for (const r of rows) if (r.public && r.to == null && r.size === 1 && r.all === 1) n.set(`${r.type}|${r.state}`, (n.get(`${r.type}|${r.state}`) ?? 0) + 1);
  return rows.map((r) => {
    const k = r.public && r.to == null && r.size === 1 && r.all === 1 ? n.get(`${r.type}|${r.state}`) : 0;
    return { ...r, got: r.cp?.got ?? 0, active: (r.cp?.got ?? 0) > 0 ? 1 : 0, allWeeks: r.weeksLeft, cancel: r.cancel && k > 1 ? { ...r.cancel, levels: k } : r.cancel };
  });
}

/** pace(site, weeks) -> weeks left at this week's construction points (cpLast), null when none came. */
function pace(site, weeks) {
  const left = Math.max(0, site.crewWeeks - site.workDone), cp = site.cpLast ?? 0;
  if (!(left > 0)) return Math.max(1, Math.ceil((site.weeks ?? weeks) - (site.age ?? 0)));
  if (!(cp > 0)) return null;
  return Math.max(1, Math.ceil(left / cp));
}
