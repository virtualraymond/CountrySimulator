// Victoria 3's dividend split (Raymond, 19 Dec 2026; design/ownership-investment.md "Where profit goes").
//
// A private building's dividend (production.settle, after tax, loan service and the reserve) belongs to the owning
// professions: Proprietors stand for V3's capitalists, Gentry for its aristocrats. Each profession puts its V3
// contribution share into the nation's investment pool (nations.ownersCash) and is paid the rest as income.
//
// Who owns the levels (V3 common/buildings/11_private_infrastructure.txt investment_scores): a new level goes to the
// ownership building with the better score for its building group; building_manor_house (aristocrats) scores
// bg_agriculture / bg_ranching / bg_plantations 1, bg_arts 0.5, bg_whaling / bg_fishing 0.25, bg_logging / bg_rubber 0.1,
// everything else 0; building_financial_district (capitalists) scores bg_agriculture / bg_ranching 0.5,
// bg_plantations 0.75, every other group 1, x 0.5 on ranching, plantations, logging, rubber, fishing and arts under
// law_traditionalism (x 0.1 manufacturing, x 0.25 mining). Ours has one building per type per state, so a type's private
// levels are split between the two by those scores: Gentry share = gentry score ÷ (gentry + proprietors).
//
// Contribution (V3 common/static_modifiers/00_code_static_modifiers.txt): state_capitalists_investment_pool_contribution_add
// = 0.30, state_aristocrats_ = 0.20 of the dividend leaves the owners; the pool gets it times 1 + the economic law's
// investment_pool_efficiency_mult (common/laws/01_economic_system.txt: law_traditionalism -0.5 both, law_laissez_faire
// capitalists +0.25, law_interventionism and law_command_economy none). The part lost to efficiency vanishes, as in V3
// (Raymond, 19 Dec 2026; loseMoney); a positive one (Laissez-Faire capitalists +25%) creates the extra, private minting
// (Raymond, 19 Dec 2026: "think of it as minting but from private people"; createMoney). The owners keep 1 - contribution.
//
// Government dividends (state-owned levels; V3 static_modifiers country_government_dividends_efficiency_add = 0.25,
// 01_economic_system.txt country_government_dividends_reinvestment_add / _efficiency_add): the law's reinvestment share
// goes to the nation's investment pool (Traditionalism 0.25, Laissez-Faire 1.0, Interventionism 0.5, Command 0); of the
// rest the treasury gets the efficiency share (0.25, Interventionism 0.5, Command 0.65) and the remainder vanishes.
// V3's tech bonuses (central_planning, modern_financial_instruments) and waste states (administrative_overburden,
// government_owned_debt) have no counterpart here yet.
//
// Where the income goes: the owning profession's household group in the building's state; a state without that
// profession pays it nation-wide by heads; a nation without it pays the other owning profession; a nation with neither
// puts it all in the pool. The income is booked in flows.divG (per group) and flows.divHH (per nation) for the upper
// band income tax (fiscal/taxes.js); the pool's part in flows.divPool.
import { HOLDER, pay } from '../money.js';
import { payAcross } from '../trade/tariffs.js';
import { labourParams } from '../labour/params.js';
import { payToGroup } from '../labour/market.js';
import { bankOp, OP } from './banks.js';
import { wasteOf } from '../politics/bureaucracy.js';

const GROUP = Object.freeze({
  farm: 'agriculture', stock: 'ranching',
  opiump: 'plantations', orchard: 'plantations', cottonp: 'plantations', sugarp: 'plantations', tobaccop: 'plantations', teap: 'plantations', coffeep: 'plantations',
  silkp: 'plantations', vineyard: 'plantations', rubberp: 'rubber', timbercamp: 'logging', fishery: 'fishing',
});
const GENTRY_SCORE = Object.freeze({ agriculture: 1, ranching: 1, plantations: 1, arts: 0.5, fishing: 0.25, whaling: 0.25, logging: 0.1, rubber: 0.1 });
const PROP_SCORE = Object.freeze({ agriculture: 0.5, ranching: 0.5, plantations: 0.75 });            // else 1
export const PROP_TRAD = Object.freeze({ ranching: 0.5, plantations: 0.5, logging: 0.5, rubber: 0.5, fishing: 0.5, whaling: 0.5, arts: 0.5 });
export const CONTRIBUTION = Object.freeze({ PROPRIETORS: 0.30, GENTRY: 0.20 });
const ECON_TRADITIONAL = 0, ECON_MARKET = 1;   // state.js ECON (not imported: state.js imports the stages)
// Victoria 3 static_modifiers/00_code_static_modifiers, investment_pool_contribution_add.
const WORKER_CONTRIBUTION = { operatives:.1, farmers:.1, mechanics:.15, bureaucrats:.15, merchants:.2, clergymen:.2 };

// Local estates and workshops keep their founding levels. Later investments use the law's scores.
export function foundingShare(world, bd, n) {
  if (!bd?.foundingLevels || world.states.nation[bd.state] !== n) return 0;
  const levels = bd.shares?.length > 1 ? bd.shares.reduce((a,h)=>a+(h.type===HOLDER.OWNERS && h.id===n && h.heldBy==null ? h.lv : 0),0) : bd.levels;
  return levels ? Math.min(1,bd.foundingLevels / levels) : 0;
}

export function ownership(world, bd, n, type, econ) {
  const old = foundingShare(world,bd,n), sg = gentryShare(type,econ);
  const capital = (1-old)*(1-sg), land = (1-old)*sg;
  if (old && !['agriculture','ranching','plantations','rubber'].includes(GROUP[type])) {
    const staff = new Map();
    let total = 0;
    for (let i=0;i<(bd.emp?.length ?? 0);i++) {
      const p = bd.empP?.[i], count = bd.emp[i];
      if (!(count>0 && p>=0)) continue;
      staff.set(p,(staff.get(p) ?? 0)+count);
      total += count;
    }
    return {capital, land, workers:Array.from(staff,([p,x])=>[p,old*x/total]), vacant:total ? 0 : old};
  }
  return {capital, land:land+old};
}
// by state.js ECON index: Traditionalism, Laissez-Faire, Interventionism, Command Economy
export const GOV = Object.freeze({ REINVEST: [0.25, 1.0, 0.5, 0], EFF_BASE: 0.25, EFF_LAW: [0, 0, 0.25, 0.4] });

/** gentryShare(type, econ) -> the share of a building type's private levels the Gentry own (V3 investment scores). */
export function gentryShare(type, econ) {
  const grp = GROUP[type];
  const g = GENTRY_SCORE[grp] ?? 0;
  if (!(g > 0)) return 0;
  const c = (PROP_SCORE[grp] ?? 1) * (econ === ECON_TRADITIONAL ? (PROP_TRAD[grp] ?? 1) : 1);
  return g / (g + c);
}

/** contribution(gentry, econ) -> the share of a profession's dividend that reaches the investment pool. */
export function contribution(gentry, econ) {
  const base = gentry ? CONTRIBUTION.GENTRY : CONTRIBUTION.PROPRIETORS;
  return base * Math.max(0, 1 + poolEfficiency(gentry, econ));
}

/** createdShare(gentry, econ) -> the share of a profession's dividend the pool gets on top of the contribution (new money). */
export function createdShare(gentry, econ) {
  const base = gentry ? CONTRIBUTION.GENTRY : CONTRIBUTION.PROPRIETORS;
  return base * Math.max(0, poolEfficiency(gentry, econ));
}

/**
 * createMoney(ctx, n, x) -> true when x of new money was paid into n's investment pool: private minting (bank op PMINT:
 * deposits and the banks' base money rise together, as the treasury's mint). Without banks (test maps): false, none made.
 */
export function createMoney(ctx, n, x) {
  const w = ctx.world;
  if (!(x > 0) || !w.fin || !w.banks?.deposits) return false;
  bankOp(ctx, n, OP.PMINT, HOLDER.OWNERS, n, x);
  const F = w.flows;
  if (!F.divMade || F.divMade.length !== w.dims.nNations) F.divMade = new Float64Array(w.dims.nNations);
  F.divMade[n] += x;
  return true;
}

/** lostShare(gentry, econ) -> the share of a profession's dividend contributed but lost to pool efficiency (vanishes). */
export function lostShare(gentry, econ) {
  const base = gentry ? CONTRIBUTION.GENTRY : CONTRIBUTION.PROPRIETORS;
  return base * Math.min(1, Math.max(0, -poolEfficiency(gentry, econ)));
}

/** poolEfficiency(gentry, econ) -> the economic law's investment_pool_efficiency_mult for Gentry (aristocrats) or Proprietors. */
export function poolEfficiency(gentry, econ) {
  return econ === ECON_TRADITIONAL ? -0.5 : econ === ECON_MARKET && !gentry ? 0.25 : 0;
}

/** govSplit(econ) -> { pool, treasury, lost } shares of a government dividend. */
export function govSplit(econ) {
  const r = GOV.REINVEST[econ] ?? 0, e = Math.min(1, GOV.EFF_BASE + (GOV.EFF_LAW[econ] ?? 0));
  return { pool: r, treasury: (1 - r) * e, lost: (1 - r) * (1 - e) };
}

/**
 * loseMoney(ctx, type, id, n, x) -> true when x of holder (type, id)'s money vanished (Victoria 3: dividends lost to
 * efficiency; Raymond, 19 Dec 2026, design/money-credit.md): bank op WASTE (deposits and the banks' base money fall).
 * Without banks (test maps) there is no deposit to cut: false, and the caller leaves the money with its recipient.
 */
export function loseMoney(ctx, type, id, n, x) {
  const w = ctx.world;
  if (!(x > 0) || !w.fin || !w.banks?.deposits) return false;
  bankOp(ctx, n, OP.WASTE, type, id, x);
  const F = w.flows;
  if (!F.divLost || F.divLost.length !== w.dims.nNations) F.divLost = new Float64Array(w.dims.nNations);
  F.divLost[n] += x;
  return true;
}

function flowsOf(world) {
  const F = world.flows, nN = world.dims.nNations, G = world.households.cash.length;
  if (!F.divHH || F.divHH.length !== nN) F.divHH = new Float64Array(nN);
  if (!F.divPool || F.divPool.length !== nN) F.divPool = new Float64Array(nN);
  if (!F.divG || F.divG.length !== G) F.divG = new Float64Array(G);
  return F;
}

/**
 * payees(world, tables, s, n, p) -> [[state, share], ...] where profession p's income from a building in state s goes:
 * the group in s, else every group of p in nation n by heads; [] when n has none. A building abroad (foreign investment) pays its owners'
 * nation's groups by heads, never the host's.
 */
function payees(world, s, n, p, nP) {
  const H = world.households, nat = world.states.nation, out = [];
  if (nat[s] === n && H.heads[s * nP + p] > 0) return [[s, 1]];
  let tot = 0;
  for (let t = 0; t < nat.length; t++) if (nat[t] === n && H.heads[t * nP + p] > 0) { out.push([t, H.heads[t * nP + p]]); tot += H.heads[t * nP + p]; }
  for (const x of out) x[1] /= tot;
  return out;
}

/**
 * split(world, tables, type, s, n) -> { pool, lost, made, parts: [[g, share], ...] }: of one pound of dividend from a
 * private building of `type` in state s of nation n, the share the building pays the pool, the share lost to pool
 * efficiency, the new money the pool gets on top (private minting) and each household group's income share.
 */
export function split(world, tables, type, s, n, bd) {
  const LP = labourParams(tables), nP = LP.nP, econ = world.nations.econ?.[n] ?? ECON_MARKET;
  const {land, capital, workers, vacant} = ownership(world, bd, n, type, econ);
  const prof = [[LP.pr, capital, false], [LP.ge, land, true]].filter(([p, sh]) => p >= 0 && sh > 0);
  let pool = vacant ?? 0;
  let lost = 0, made = 0;
  const parts = [], spare = [];
  for (const [p,f] of workers ?? []) {
    const r = WORKER_CONTRIBUTION[tables.professions.rows[p].id] ?? 0;
    pool += f*r;
    parts.push([s*nP+p,f*(1-r)]);
  }
  for (const [p, sh, gentry] of prof) {
    const r = contribution(gentry, econ), l = lostShare(gentry, econ), c = createdShare(gentry, econ), keep = 1 - r - l + c;
    pool += sh * (r - c); lost += sh * l; made += sh * c;
    const to = payees(world, s, n, p, nP);
    if (to.length) for (const [t, w] of to) parts.push([t * nP + p, sh * keep * w]);
    else spare.push(sh * keep);
  }
  for (const x of spare) {                          // a nation without this profession: the other owning profession
    const other = [LP.pr, LP.ge].filter((p) => p >= 0).map((p) => payees(world, s, n, p, nP).map(([t, w]) => [t * nP + p, w])).find((l) => l.length);
    if (other) for (const [g, w] of other) parts.push([g, x * w]); else pool += x;
  }
  if (!prof.length && !workers) { pool = 1; lost = 0; made = 0; }
  return { pool, lost, made, parts };
}

/**
 * payDividend(ctx, b, n, div): pay a private dividend `div` of building b (held by OWNERS[n]): the pool share to
 * OWNERS[n], the rest as income to the owning professions' groups (payToGroup: incomeAcc +=). Books flows.divPool,
 * divHH and divG. Returns the amount paid (div).
 */
export function payDividend(ctx, b, n, div) {
  if (!(div > 0)) return 0;
  const { world, tables } = ctx, bd = world.buildings[b], F = flowsOf(world);
  const nP = world.households.cash.length / world.dims.nStates;
  const { lost, made, parts } = split(world, tables, bd.type, bd.state, n, bd);
  // a building abroad (foreign investment, politics/rank.js): the whole dividend goes home through the exchange first, then splits in n's money
  let from = HOLDER.BUILDING, id = b, d = div;
  if (world.states.nation[bd.state] !== n) { d = payAcross(ctx, HOLDER.BUILDING, b, HOLDER.OWNERS, n, div); from = HOLDER.OWNERS; id = n; }
  let hh = 0;
  for (const [g, w] of parts) {
    const x = d * w;
    if (!(x > 0)) continue;
    payToGroup(world, from, id, Math.floor(g / nP), g % nP, x);
    F.divG[g] += x; hh += x;
  }
  const gone = loseMoney(ctx, from, id, n, d * lost) ? d * lost : 0;   // without banks: to the pool
  const toPool = d - hh - gone;
  if (toPool > 0 && from === HOLDER.BUILDING) pay(world, HOLDER.BUILDING, b, HOLDER.OWNERS, n, toPool);
  const minted = createMoney(ctx, n, d * made) ? d * made : 0;
  F.divHH[n] += hh; F.divPool[n] += toPool + minted;
  return d;
}

/**
 * payGovDividend(ctx, b, n, div): a dividend of building b's state-owned levels (treasury n): the law's reinvestment
 * share to the investment pool (OWNERS[n]), the efficiency share of the rest to the treasury, the remainder vanishes
 * (loseMoney; without banks it goes to the treasury). Books flows.govPool, govTreasury per nation.
 */
export function payGovDividend(ctx, b, n, div) {
  if (!(div > 0)) return 0;
  const w = ctx.world, F = w.flows, nN = w.dims.nNations;
  // administrative_overburden (V3 state_tax_waste_add: tax and government dividends): the share Bureaucracy cannot administer vanishes first
  const waste = div * wasteOf(w, n), wasted = waste > 0 && loseMoney(ctx, HOLDER.BUILDING, b, n, waste) ? waste : 0;
  div -= wasted;
  if (!(div > 0)) return wasted;
  const g = govSplit(w.nations.econ?.[n] ?? ECON_MARKET);
  if (!F.govPool || F.govPool.length !== nN) { F.govPool = new Float64Array(nN); F.govTreasury = new Float64Array(nN); }
  const pool = div * g.pool, gone = loseMoney(ctx, HOLDER.BUILDING, b, n, div * g.lost) ? div * g.lost : 0;
  if (pool > 0) pay(w, HOLDER.BUILDING, b, HOLDER.OWNERS, n, pool);
  const tr = div - pool - gone;
  if (tr > 0) pay(w, HOLDER.BUILDING, b, HOLDER.TREASURY, n, tr);
  F.govPool[n] += pool; F.govTreasury[n] += tr;
  return div + wasted;
}
