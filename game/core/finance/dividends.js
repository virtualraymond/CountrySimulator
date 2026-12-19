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
// = 0.30, state_aristocrats_ = 0.20, times 1 + the economic law's investment_pool_efficiency_mult
// (common/laws/01_economic_system.txt: law_traditionalism -0.5 both, law_laissez_faire capitalists +0.25,
// law_interventionism and law_command_economy none). V3 loses the inefficient part; our money has named sinks only
// (design/money-credit.md), so it stays with the owners as income.
//
// Where the income goes: the owning profession's household group in the building's state; a state without that
// profession pays it nation-wide by heads; a nation without it pays the other owning profession; a nation with neither
// puts it all in the pool. The income is booked in flows.divG (per group) and flows.divHH (per nation) for the upper
// band income tax (fiscal/taxes.js); the pool's part in flows.divPool.
import { HOLDER, pay } from '../money.js';
import { labourParams } from '../labour/params.js';
import { payToGroup } from '../labour/market.js';

const GROUP = Object.freeze({
  farm: 'agriculture', stock: 'ranching',
  cottonp: 'plantations', sugarp: 'plantations', tobaccop: 'plantations', teap: 'plantations', coffeep: 'plantations',
  silkp: 'plantations', vineyard: 'plantations', rubberp: 'rubber', timbercamp: 'logging', fishery: 'fishing',
});
const GENTRY_SCORE = Object.freeze({ agriculture: 1, ranching: 1, plantations: 1, arts: 0.5, fishing: 0.25, whaling: 0.25, logging: 0.1, rubber: 0.1 });
const PROP_SCORE = Object.freeze({ agriculture: 0.5, ranching: 0.5, plantations: 0.75 });            // else 1
const PROP_TRAD = Object.freeze({ ranching: 0.5, plantations: 0.5, logging: 0.5, rubber: 0.5, fishing: 0.5, whaling: 0.5, arts: 0.5 });
export const CONTRIBUTION = Object.freeze({ PROPRIETORS: 0.30, GENTRY: 0.20 });
const ECON_TRADITIONAL = 0, ECON_MARKET = 1;   // state.js ECON (not imported: state.js imports the stages)

/** gentryShare(type, econ) -> the share of a building type's private levels the Gentry own (V3 investment scores). */
export function gentryShare(type, econ) {
  const grp = GROUP[type];
  const g = GENTRY_SCORE[grp] ?? 0;
  if (!(g > 0)) return 0;
  const c = (PROP_SCORE[grp] ?? 1) * (econ === ECON_TRADITIONAL ? (PROP_TRAD[grp] ?? 1) : 1);
  return g / (g + c);
}

/** contribution(gentry, econ) -> the share of a profession's dividend that goes to the investment pool. */
export function contribution(gentry, econ) {
  const base = gentry ? CONTRIBUTION.GENTRY : CONTRIBUTION.PROPRIETORS;
  const eff = econ === ECON_TRADITIONAL ? -0.5 : econ === ECON_MARKET && !gentry ? 0.25 : 0;
  return base * Math.max(0, 1 + eff);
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
 * the group in s, else every group of p in nation n by heads; [] when n has none.
 */
function payees(world, s, n, p, nP) {
  const H = world.households;
  if (H.heads[s * nP + p] > 0) return [[s, 1]];
  const nat = world.states.nation, out = [];
  let tot = 0;
  for (let t = 0; t < nat.length; t++) if (nat[t] === n && H.heads[t * nP + p] > 0) { out.push([t, H.heads[t * nP + p]]); tot += H.heads[t * nP + p]; }
  for (const x of out) x[1] /= tot;
  return out;
}

/**
 * split(world, tables, type, s, n) -> { pool, parts: [[g, share], ...] }: of one pound of dividend from a private
 * building of `type` in state s of nation n, the share for the pool and each household group's income share.
 */
export function split(world, tables, type, s, n) {
  const LP = labourParams(tables), nP = LP.nP, econ = world.nations.econ?.[n] ?? ECON_MARKET;
  const sg = gentryShare(type, econ);
  const prof = [[LP.pr, 1 - sg, false], [LP.ge, sg, true]].filter(([p, sh]) => p >= 0 && sh > 0);
  let pool = 0;
  const parts = [], spare = [];
  for (const [p, sh, gentry] of prof) {
    const r = contribution(gentry, econ);
    pool += sh * r;
    const to = payees(world, s, n, p, nP);
    if (to.length) for (const [t, w] of to) parts.push([t * nP + p, sh * (1 - r) * w]);
    else spare.push(sh * (1 - r));
  }
  for (const x of spare) {                          // a nation without this profession: the other owning profession
    const other = [LP.pr, LP.ge].filter((p) => p >= 0).map((p) => payees(world, s, n, p, nP).map(([t, w]) => [t * nP + p, w])).find((l) => l.length);
    if (other) for (const [g, w] of other) parts.push([g, x * w]); else pool += x;
  }
  if (!prof.length) pool = 1;                       // no owning professions in the tables: all to the pool
  return { pool, parts };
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
  const { pool, parts } = split(world, tables, bd.type, bd.state, n);
  let hh = 0;
  for (const [g, w] of parts) {
    const x = div * w;
    if (!(x > 0)) continue;
    payToGroup(world, HOLDER.BUILDING, b, Math.floor(g / nP), g % nP, x);
    F.divG[g] += x; hh += x;
  }
  const toPool = div - hh;
  if (toPool > 0) pay(world, HOLDER.BUILDING, b, HOLDER.OWNERS, n, toPool);
  F.divHH[n] += hh; F.divPool[n] += toPool;
  return div;
}
