// Stamp duties (T-31 / T-36) and investment nudges (subsidy, licence fee, return guarantee). The subsidy is
// per building, as in Victoria 3: design/ownership-investment.md ("A subsidy works as in Victoria 3").
//
// Stamp duties (F.stamp, nation x 2: 0 share issues, 1 new building):
//   shares   0-5%, start 1%, open with T-31 (test model: never). P3 has no share issues yet, so its base is 0
//            (PROVISIONAL: the rate is kept, shown and set; it collects nothing until share issues exist).
//   building 0-10%, start 0, open with T-36 (test model: open). Charged once on every new private site (OWNERS-owned,
//            purpose 'private'), the week after it starts (site.age <= 1, not yet stamped):
//              due = rate x site.cost,  paid = min(due x collection(s), owners' cash)   OWNERS[owner] -> TREASURY[nation of s]
//            (payAcross when the owner is foreign). "Cools late booms and spares banks; it will not stop a crash."
//            PROVISIONAL: the investors' hurdle does not see the duty (P3 investment.js is not this package's file):
//            it is a cost after the decision, as the design's round 4 test found it acts.
//   set_stamp { kind: 'shares' | 'building', rate }: gate (locked), range, one change a quarter (quarter).
//   A building duty above 0 adds 1 collection need point per state (capital.md "stamp duties 1 per state").
//
// Nudges (F.nudges [] { id, nation, kind, type, state, building, rate, until }), weekly at 6.3b:
//   subsidy  { building, on? } | { type, on? }: not a nudge record. Per building (Victoria 3 SET_SUBSIDIZED): sets
//            bd.subsidyOrder. By type: sets bd.subsidyOrder on every building of the type in n AND switches the type in or
//            out of the nation's list (world.fiscal.fullSubsidy[n]), the default for buildings built later. on omitted =
//            toggle. See subsidisedOf / runFullSubsidies. An old save's rate subsidy record is turned into "type is in the
//            list" the first week it runs.
//   licence  { type, rate <= 0.10 }: each private building of the type in n -> TREASURY: rate x revenue (a levy). At
//            most 1 at a time.
//   guarantee { building }: a private building in n: TREASURY -> building max(0, 0.05 / 52 x book - profit this week)
//            for 20 years; line SUBSIDIES. Guaranteed book <= 2 years of revenue (tbl-ai 3.5).
//   No invitation to investors (19 Dec 2026): owners commit their whole pool, so a larger pool share did nothing, and
//            Victoria 3 has no such lever. An old save's 'invite' record and mod are dropped (ensureLevies).
//   cancel   { id }: ends a nudge.
//   Levies (stamp duties, licence fees) are booked in flows.levyWeek[n] and F.levyTotal (nation x 3: shares,
//   building, licence) and counted in the 52-week tax ring.

import { saleOffer } from './statebuild.js';
import { HOLDER, pay } from '../money.js';
import { payAcross } from '../trade/tariffs.js';
import { knows } from '../research/gates.js';
import { LINE } from './consts.js';
import { bookSpend } from './budget.js';
import { quarterOf } from './taxes.js';

export const STAMP = Object.freeze({
  SHARES: 0, BUILDING: 1, N: 2, IDS: Object.freeze(['shares', 'building']),
  TECH: Object.freeze(['T-31', 'T-36']),
  START: Object.freeze([0.01, 0]), MAX: Object.freeze([0.05, 0.10]),
});
export const LEVY = Object.freeze({ SHARES: 0, BUILDING: 1, LICENCE: 2, N: 3 });
export const NUDGE = Object.freeze({
  KINDS: Object.freeze(['privatize', 'subsidy', 'licence', 'guarantee']),
  RATE_MAX: 0.10, LICENCES: 1,
  GUARANTEE_RETURN: 0.05, GUARANTEE_WEEKS: 1040, GUARANTEE_YEARS_REVENUE: 2,
});

const nid = (ctx, n) => ctx.tables.nations.rows[n]?.id ?? n;

/** Carriers every nation subsidises from the start (17 Dec 2026): transport must not fail for want of profit. */
export const CARRIERS = Object.freeze(['wagonyard', 'railway', 'port']);
/** Subsidised from the start: the carriers (the construction sector is the treasury's own, so needs no subsidy). */
export const SUBSIDISED = Object.freeze([...CARRIERS]);

/** fullSubsidyOf(world, n) -> the building types nation n subsidises in full, as in Victoria 3: world.fiscal.fullSubsidy[n]
 *  once a nation has changed its list, else the carriers (no field in a new game, so old saves load unchanged). */
export const fullSubsidyOf = (world, n) => world.fiscal?.fullSubsidy?.[n] ?? SUBSIDISED;

/** subsidisedOf(world, n, bd) -> whether building bd (in nation n) is subsidised: its own order (bd.subsidyOrder), else its
 *  type's place in the nation's list. Plots, closed buildings and the construction sector never are. */
export function subsidisedOf(world, n, bd) {
  if (bd.plot || bd.closed || bd.type === 'construction') return false;
  return bd.subsidyOrder ?? fullSubsidyOf(world, n).includes(bd.type);
}

/** setBuildingSubsidy(world, n, a) -> buildings changed. a = { building: id, on? } (that building) or { type, on? } (every
 *  building of the type in nation n, and the type's place in the list). on omitted = toggle (from the first building's state). */
export function setBuildingSubsidy(world, n, a) {
  const nat = world.states.nation;
  if (a.building !== undefined) {
    const bd = world.buildings.find((x) => x.id === a.building);
    if (!bd || nat[bd.state] !== n) return 0;
    bd.subsidyOrder = a.on ?? !subsidisedOf(world, n, bd);
    return 1;
  }
  const on = a.on ?? !fullSubsidyOf(world, n).includes(a.type);
  setFullSubsidy(world, n, a.type, on);
  let c = 0;
  for (const bd of world.buildings) if (bd.type === a.type && nat[bd.state] === n) { bd.subsidyOrder = on; c++; }
  return c;
}

/** setFullSubsidy(world, n, type, on) -> the list after the change. Creates world.fiscal.fullSubsidy (one array a nation,
 *  each a copy of CARRIERS) only the first time any nation changes its list. */
export function setFullSubsidy(world, n, type, on) {
  const F = world.fiscal;
  if (!F.fullSubsidy) F.fullSubsidy = Array.from({ length: world.dims.nNations }, () => [...SUBSIDISED]);
  const list = F.fullSubsidy[n] ?? (F.fullSubsidy[n] = [...SUBSIDISED]), i = list.indexOf(type);
  if (on && i < 0) list.push(type); else if (!on && i >= 0) list.splice(i, 1);
  return list;
}

/** ensureLevies(world): fields on world.fiscal (lazy, so saves made before Phase 10 load). */
export function ensureLevies(world) {
  const F = world.fiscal, nN = world.dims.nNations;
  if (!F.stamp || F.stamp.length !== nN * STAMP.N) {
    F.stamp = new Float64Array(nN * STAMP.N);
    for (let n = 0; n < nN; n++) for (let k = 0; k < STAMP.N; k++) F.stamp[n * STAMP.N + k] = STAMP.START[k];
  }
  if (!F.stampQ || F.stampQ.length !== nN * STAMP.N) F.stampQ = new Int32Array(nN * STAMP.N).fill(-1);
  if (!F.levyTotal || F.levyTotal.length !== nN * LEVY.N) F.levyTotal = new Float64Array(nN * LEVY.N);
  if (!F.subsidyTotal || F.subsidyTotal.length !== nN) F.subsidyTotal = new Float64Array(nN);
  F.nudges ??= [];
  F.nudgeId ??= 1;
  if (F.invited) {                                   // an old save's invitations (the lever is gone)
    delete F.invited;
    F.nudges = F.nudges.filter((x) => x.kind !== 'invite');
    if (world.politics?.mods) world.politics.mods = world.politics.mods.filter((m) => m.code !== 'invite');
  }
  if (!world.flows.levyWeek || world.flows.levyWeek.length !== nN) world.flows.levyWeek = new Float64Array(nN);
  return F;
}

/** stampOpen(world, tables, n, k) -> the duty's tech is known (test model, no techs table: building open, shares shut). */
export function stampOpen(world, tables, n, k) {
  if (!tables.techs) return k === STAMP.BUILDING;
  return knows(world, tables, n, STAMP.TECH[k]);
}

/** stampRate(world, tables, n, k) -> the duty in force (0 when its tech is unknown). */
export function stampRate(world, tables, n, k) {
  const F = world.fiscal;
  if (!F?.stamp) return 0;
  return stampOpen(world, tables, n, k) ? F.stamp[n * STAMP.N + k] : 0;
}

/** stampNeed(world, n) -> 1 collection need point when the building duty is above 0 (no tables here: rate only). */
export const stampNeed = (world, n) => ((world.fiscal?.stamp?.[n * STAMP.N + STAMP.BUILDING] ?? 0) > 0 ? 1 : 0);

const isPrivate = (o) => (o.ownerType ?? HOLDER.OWNERS) === HOLDER.OWNERS;

function bookLevy(world, n, k, amount) {
  const F = world.fiscal;
  F.levyTotal[n * LEVY.N + k] += amount;
  world.flows.levyWeek[n] += amount;
}

/** chargeStamps(ctx): weekly, 6.3b. New private sites (age <= 1, not stamped) pay the building duty once. */
export function chargeStamps(ctx) {
  const { world, tables } = ctx, F = ensureLevies(world), sites = world.sites ?? [];
  for (let i = 0; i < sites.length; i++) {
    const site = sites[i];
    if (site.stamp || site.done || site.abandoned) continue;
    if (!isPrivate(site) || (site.purpose ?? 'private') !== 'private' || site.age > 1) { site.stamp = 1; continue; }
    site.stamp = 1;
    const n = world.states.nation[site.state];
    const rate = stampRate(world, tables, n, STAMP.BUILDING);
    if (!(rate > 0)) continue;
    const due = rate * (site.cost ?? 0) * (F.collect?.[site.state] ?? 1);
    const paid = Math.min(due, Math.max(0, world.nations.ownersCash[site.owner]));
    if (!(paid > 0)) continue;
    const got = payAcross(ctx, HOLDER.OWNERS, site.owner, HOLDER.TREASURY, n, paid);
    bookLevy(world, n, LEVY.BUILDING, got);
    ctx.reason({ kind: 'budget', actor: { type: 'nation', id: nid(ctx, n) }, act: 'stamp', target: { type: 'site', id: i },
      amount: got, because: [{ factor: 'rate', value: rate }, { factor: 'cost', value: site.cost ?? 0 }] });
  }
}

/** checkStamp(ctx, n, a) -> reject code or null for set_stamp { kind, rate }. */
export function checkStamp(ctx, n, a) {
  const { world, tables } = ctx, F = ensureLevies(world);
  const k = STAMP.IDS.indexOf(a.kind);
  if (k < 0) return 'unknown_kind';
  if (!stampOpen(world, tables, n, k)) return 'locked';
  if (!(typeof a.rate === 'number' && Number.isFinite(a.rate)) || a.rate < 0 || a.rate > STAMP.MAX[k]) return 'range';
  return null;
}

/** setStamp(ctx, n, a): after checkStamp. */
export function setStamp(ctx, n, a) {
  const F = ensureLevies(ctx.world), k = STAMP.IDS.indexOf(a.kind), i = n * STAMP.N + k;
  F.stampQ[i] = quarterOf(ctx.world);
  F.stamp[i] = a.rate;
}

// ---------------------------------------------------------------- nudges

/** revenueYear(world, n) -> 52 x the 13-week average of taxes (fiscal.taxYear), or nations.revenueYear without a budget. */
const revenueYear = (world, n) => (world.fiscal?.taxYear ? world.fiscal.taxYear[n] : world.nations.revenueYear?.[n] ?? 0);

/** checkNudge(ctx, n, a) -> reject code or null. */
export function checkNudge(ctx, n, a) {
  const { world, tables } = ctx, F = ensureLevies(world), mine = F.nudges.filter((x) => x.nation === n);
  if (a.cancel !== undefined) return mine.some((x) => x.id === a.cancel) ? null : 'unknown_nudge';
  if (!NUDGE.KINDS.includes(a.kind)) return 'unknown_kind';
  if (a.kind === 'privatize') {
    if (typeof a.on !== 'boolean') return 'range';
    const bd = world.buildings.find((x) => x.id === a.building);
    if (!bd) return 'unknown_building';
    if (world.states.nation[bd.state] !== n) return 'not_own_building';
    const offer = saleOffer(world, tables, bd, n);
    if (!offer) return 'not_for_sale';
    return offer.forced || offer.blocked ? 'law' : null;
  }
  const rateOk = (r) => typeof r === 'number' && Number.isFinite(r) && r > 0 && r <= NUDGE.RATE_MAX;
  if (a.kind === 'subsidy') {      // full subsidy: on / off for one building or for the type; no rate, no limit
    if (a.building !== undefined) {
      const bd = world.buildings.find((x) => x.id === a.building);
      if (!bd) return 'unknown_building';
      if (world.states.nation[bd.state] !== n) return 'not_own_building';
      if (bd.plot || bd.closed || bd.type === 'construction') return 'closed';
    } else if (!tables.buildings?.index?.has(a.type)) return 'unknown_type';
    if (a.on !== undefined && typeof a.on !== 'boolean') return 'range';
    return null;
  }
  if (a.kind === 'licence') {
    if (!tables.buildings?.index?.has(a.type)) return 'unknown_type';
    if (!rateOk(a.rate)) return 'range';
    if (mine.some((x) => x.kind === 'licence' && x.type === a.type)) return 'duplicate';
    if (mine.filter((x) => x.kind === 'licence').length >= NUDGE.LICENCES) return 'limit';
    if (mine.some((x) => x.kind === 'subsidy' && x.type === a.type)) return 'duplicate';
    return null;
  }
  if (a.kind === 'guarantee') {
    const b = world.buildings.findIndex((x) => x.id === a.building);
    if (b < 0) return 'unknown_building';
    const bd = world.buildings[b];
    if (world.states.nation[bd.state] !== n || !isPrivate(bd)) return 'not_own';
    if (mine.some((x) => x.kind === 'guarantee' && x.building === bd.id)) return 'duplicate';
    let held = bd.book ?? 0;
    for (const x of mine) if (x.kind === 'guarantee') held += world.buildings.find((y) => y.id === x.building)?.book ?? 0;
    if (held > NUDGE.GUARANTEE_YEARS_REVENUE * revenueYear(world, n)) return 'limit';
    return null;
  }
  return null;
}

/** addNudge(ctx, n, a) -> nudge id (after checkNudge); cancel removes. */
export function addNudge(ctx, n, a) {
  const { world } = ctx, F = ensureLevies(world);
  if (a.cancel !== undefined) { F.nudges = F.nudges.filter((x) => !(x.nation === n && x.id === a.cancel)); return a.cancel; }
  if (a.kind === 'privatize') {
    const bd = world.buildings.find((x) => x.id === a.building);
    if (a.on) bd.saleNation = n;
    else delete bd.saleNation;
    return null;
  }
  if (a.kind === 'subsidy') { setBuildingSubsidy(world, n, a); return null; }
  const id = F.nudgeId++;
  const rec = { id, nation: n, kind: a.kind, type: a.type ?? null, state: -1, building: a.building ?? null, rate: a.rate ?? 0,
    until: world.week + (a.kind === 'guarantee' ? NUDGE.GUARANTEE_WEEKS : (a.weeks > 0 ? a.weeks : 1e9)) };
  F.nudges.push(rec);
  return id;
}

/**
 * runFullSubsidies(ctx): weekly at 6.3b, the Victoria 3 subsidy. A building (any owner: private, state or bank-held) that
 * subsidisedOf() says is subsidised (its own order, else its type in fullSubsidyOf(nation)) is
 * flagged bd.subsidised and the TREASURY pays its loss of the week (line SUBSIDIES; acct.profit += the payment). The
 * labour market reads the flag: a subsidised building never cuts wages or lays off for a loss and keeps hiring to full.
 */
export function runFullSubsidies(ctx) {
  const { world } = ctx, F = ensureLevies(world), nat = world.states.nation, B = world.buildings;
  for (let b = 0; b < B.length; b++) {
    const bd = B[b];
    const on = subsidisedOf(world, nat[bd.state], bd);
    if (!on) { if (bd.subsidised) { bd.subsidised = false; bd.subsidyWeek = 0; } continue; }
    bd.subsidised = true;
    const loss = -(bd.acct?.profit ?? 0);
    bd.subsidyWeek = loss > 0 ? loss : 0;   // this week's payment, for the Budget tab's breakdown (worker/detail.js levies)
    if (!(loss > 0)) continue;
    const n = nat[bd.state];
    pay(world, HOLDER.TREASURY, n, HOLDER.BUILDING, b, loss); bookSpend(world, n, LINE.SUBSIDIES, loss, bd.state); F.subsidyTotal[n] += loss;
    bd.acct.profit += loss;
  }
}

/** runNudges(ctx): weekly at 6.3b. Full subsidies, licence fees, guarantees; expired nudges dropped. */
export function runNudges(ctx) {
  const { world } = ctx, F = ensureLevies(world), w = world.week;
  // old saves: a rate subsidy record becomes "the type is in the nation's full-subsidy list" (the record is dropped)
  if (F.nudges.some((x) => x.kind === 'subsidy')) {
    for (const x of F.nudges) if (x.kind === 'subsidy') setFullSubsidy(world, x.nation, x.type, true);
    F.nudges = F.nudges.filter((x) => x.kind !== 'subsidy');
  }
  runFullSubsidies(ctx);
  if (!F.nudges.length) return;
  F.nudges = F.nudges.filter((x) => x.until > w);
  const nat = world.states.nation, B = world.buildings;
  for (const x of F.nudges) {
    const n = x.nation;
    if (x.kind === 'licence') {
      for (let b = 0; b < B.length; b++) {
        const bd = B[b];
        if (bd.type !== x.type || nat[bd.state] !== n || !isPrivate(bd) || bd.closed) continue;
        const amt = x.rate * Math.max(0, bd.acct?.revenue ?? 0);
        if (!(amt > 0)) continue;
        // acct.profit carries the nudge, so P3 recordProfits (stage 7.1, after 6.3b) and the investors see it.
        pay(world, HOLDER.BUILDING, b, HOLDER.TREASURY, n, amt); bookLevy(world, n, LEVY.LICENCE, amt); bd.acct.profit -= amt;
      }
    } else if (x.kind === 'guarantee') {
      const b = B.findIndex((y) => y.id === x.building);
      if (b < 0 || nat[B[b].state] !== n) { x.until = w; continue; }
      const bd = B[b], short = NUDGE.GUARANTEE_RETURN / 52 * (bd.book ?? 0) - (bd.acct?.profit ?? 0);
      if (short > 0) {
        pay(world, HOLDER.TREASURY, n, HOLDER.BUILDING, b, short); bookSpend(world, n, LINE.SUBSIDIES, short, bd.state); F.subsidyTotal[n] += short;
        if (bd.acct) bd.acct.profit += short;
      }
    }
  }
}
