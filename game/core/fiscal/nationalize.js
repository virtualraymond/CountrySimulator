// Nationalisation, as Victoria 3 (design/ownership-investment.md "Owners"; Raymond, 19 Dec 2026): the government of the state a
// building stands in buys privately held levels out. Only owners' shares count (a bank-held share is the bank's collateral, not
// an owner's level), and never a public building, a plot or a trade centre.
//
// Price per level (V3 common/defines/00_defines.txt NATIONALIZATION_PER_LEVEL_COST = 500 a construction point,
// MIN_FAKE_CONSTRUCTION_COST = 100 points at least): twice the privatisation price (PRIVATIZATION_PER_LEVEL_COST = 250,
// fiscal/statebuild.js privatizationPrice), so half the level's build cost at base prices. Times 1 + the Economic System's
// building_nationalization_cost_mult (common/laws/01_economic_system.txt: law_traditionalism +1.0, law_command_economy -0.5),
// times 1 + the Trade League principle country_nationalization_cost_non_members_mult (-0.5, common/power_bloc_principles
// principle_foreign_investment_2 / _3) on levels whose owners' nation is outside the nationaliser's bloc.
//
// Who may: law_laissez_faire country_disable_nationalization_bool; every other law we have but law_command_economy sets
// country_disable_nationalization_without_compensation_bool, so only Command Economy may take levels without paying.
//
// Where the money goes: building_nationalization_investment_return_add of the law (Traditionalism 0.1, Interventionism 0.5)
// of the compensation goes to the owners' investment pool; the rest is income to the owning professions (finance/dividends.js
// split: Proprietors and Gentry by V3 investment scores), in the owners' own nation. Ours alone (Raymond, 19 Dec 2026): a
// share's bank loans pass to the state when its last level is taken, and the compensation is cut by that debt, never below 0.
//
// Radicals (00_defines.txt NATIONALIZE_BUILDING_PRIVATELY_OWNED_RADICALIZATION_FACTOR = 0.01 per level, at most
// _MAX_MULTIPLIER = 20 levels; NATIONALIZE_BUILDING_NO_COMPENSATION_IMPACT_MULT = 3): that share of the owning professions of
// the owners' nation turn radical, each by its ownership share of the type, times 1 + building_nationalization_radicals_mult
// (Command Economy -0.75). V3's worker-owned radicals have no counterpart (no worker-owned levels here). Levels owned abroad:
// relations -1 a level (NATIONALIZE_BUILDING_OTHER_COUNTRY_POP_OWNED_RELATIONS_IMPACT), x 3 unpaid.
//
// The AI (V3 common/ai_strategies/00_default_strategy.txt nationalization_desire: 0, +100 under law_command_economy; 00_ai.txt
// NATIONALIZATION_*): under Command Economy only, at most 5 levels of a building an update, unpaid while the nation's radicals
// stay under 10%, paid from 10% while the treasury keeps half its cash, none from 30%. Command Economy no longer buys out on
// its own (Raymond, 19 Dec 2026: the V3 way replaces the 10-year buyout at book).

import { HOLDER, pay } from '../money.js';
import { bookSpend } from './budget.js';
import { LINE } from './consts.js';
import { privatizationPrice, PRIVATIZE } from './statebuild.js';
import { normShares, findShare, newShare, syncOwner, levelsOfBuilding } from '../finance/shares.js';
import { loanById } from '../finance/firms.js';
import { split, ownership } from '../finance/dividends.js';
import { labourParams } from '../labour/params.js';
import { payToGroup } from '../labour/market.js';
import { payAcross } from '../trade/tariffs.js';
import { addUnrest } from '../politics/unrest.js';
import { fx, fxLines, sameBloc, principleLine } from '../politics/principles.js';
import { isFixedType } from '../trade/centre.js';

// by state.js ECON index: Traditionalism, Laissez-Faire, Interventionism, Command Economy
export const NATIONALIZE = Object.freeze({
  PER_POINT: 500, ALLOWED: [1, 0, 1, 1], UNPAID: [0, 0, 0, 1],
  COST_MULT: [1.0, 0, 0, -0.5], RETURN: [0.1, 0, 0.5, 0], RAD_MULT: [0, 0, 0, -0.75],
  RAD_PER_LEVEL: 0.01, RAD_MAX_LEVELS: 20, UNPAID_MULT: 3, REL_PER_LEVEL: -1,
  AI_MAX_LEVELS: 5, AI_PAY_FROM: 0.1, AI_AVOID_FROM: 0.3, AI_KEEP: 0.5,
});
const LAW_NAME = ['Traditional Order', 'Market Economy', 'Mixed Economy', 'Command Economy'];
const ECON_MARKET = 1;
const econOf = (world, n) => world.nations.econ?.[n] ?? ECON_MARKET;
const isPublicRow = (tables, bd) => !!tables.buildings?.rows[tables.buildings.index.get(bd.type)]?.public;
const debtOf = (world, sh) => { let d = 0; for (const id of sh.loanIds ?? []) { const l = loanById(world, id); if (l) d += (l.principal ?? 0) + (l.arrears ?? 0); } return d; };

/** basePrice(world, tables, bd) -> V3 price of one level before laws and principles (our money, base prices). */
export const basePrice = (world, tables, bd) => privatizationPrice(world, tables, bd) * NATIONALIZE.PER_POINT / PRIVATIZE.PER_POINT;

/** sharesOf(world, bd, write) -> the building's shares; read-only (write false: snapshot, quote) a one-share building is mirrored, never made. */
function sharesOf(world, bd, write) {
  if (write) return normShares(world, bd);
  if (Array.isArray(bd.shares) && bd.shares.length > 1) return bd.shares;
  return [{ type: bd.ownerType ?? HOLDER.OWNERS, id: bd.ownerNation ?? world.states.nation[bd.state], lv: levelsOfBuilding(bd), book: bd.book ?? 0,
    cash: bd.cash ?? 0, loanIds: bd.loanIds ?? [], heldBy: bd.bankHeld ? bd.heldBy : undefined }];
}

/** ownerShares(world, tables, bd, n, owner, write) -> the private owners' shares nation n may nationalise in bd, no-loan shares first, larger first. */
export function ownerShares(world, tables, bd, n, owner = null, write = false) {
  if (bd.plot || bd.closed || bd.into != null || world.states.nation[bd.state] !== n || isPublicRow(tables, bd) || isFixedType(bd.type)) return [];
  return sharesOf(world, bd, write).filter((s) => s.type === HOLDER.OWNERS && s.heldBy == null && s.lv > 0 && (owner == null || s.id === owner))
    .sort((a, b) => (a.loanIds.length ? 1 : 0) - (b.loanIds.length ? 1 : 0) || b.lv - a.lv || a.id - b.id);
}

/** levelMult(world, n, m) -> [mult, principle cut] for a level of nation n's state owned by nation m's owners. */
function levelMult(world, n, m) {
  const law = 1 + NATIONALIZE.COST_MULT[econOf(world, n)];
  const cut = m !== n && !sameBloc(world, n, m) ? fx(world, n, 'natNonMember') : 0;
  return [law * (1 + cut), cut];
}

/**
 * quote(world, tables, n, bd, levels, paid, owner) -> what nationalising `levels` private levels of bd costs and does:
 * { code, levels, total (paid by the treasury), debt (loans taken over), picks: [{ share, k, price, debt }], owners: Map(m ->
 * { levels, pay, pool, rad }), lines: [{ label, value, fmt }] }. code: law, unpaid_law, nothing (no private levels), range.
 */
export function quote(world, tables, n, bd, levels = Infinity, paid = true, owner = null, write = false) {
  const econ = econOf(world, n), out = { code: null, levels: 0, total: 0, debt: 0, picks: [], owners: new Map(), lines: [] };
  if (!NATIONALIZE.ALLOWED[econ]) { out.code = 'law'; return out; }
  if (!paid && !NATIONALIZE.UNPAID[econ]) { out.code = 'unpaid_law'; return out; }
  const S = ownerShares(world, tables, bd, n, owner, write);
  if (!S.length) { out.code = 'nothing'; return out; }
  if (!(levels >= 1)) { out.code = 'range'; return out; }
  const base = basePrice(world, tables, bd);
  let left = Math.floor(levels);
  for (const sh of S) {
    if (!(left > 0)) break;
    const k = Math.min(left, sh.lv), [mult] = levelMult(world, n, sh.id), price = paid ? base * mult : 0;
    const debt = k === sh.lv ? debtOf(world, sh) : 0;   // loans pass only with the share's last level
    out.picks.push({ share: sh, k, price, debt });
    left -= k; out.levels += k; out.debt += debt;
    const o = out.owners.get(sh.id) ?? { levels: 0, gross: 0, pay: 0, pool: 0, rad: 0 };
    o.levels += k; o.gross += k * price; o.pay += Math.max(0, k * price - debt);
    out.owners.set(sh.id, o);
  }
  const ret = NATIONALIZE.RETURN[econ], radMult = (paid ? 1 : NATIONALIZE.UNPAID_MULT) * (1 + NATIONALIZE.RAD_MULT[econ]);
  for (const o of out.owners.values()) {
    out.total += o.pay; o.pool = o.pay * ret;
    o.rad = NATIONALIZE.RAD_PER_LEVEL * Math.min(o.levels, NATIONALIZE.RAD_MAX_LEVELS) * radMult;
  }
  // hover lines: price per level and what moves it, then the totals
  const L = out.lines;
  L.push({ label: 'Price per level: half its build cost (500 a construction point)', value: base, fmt: 'money' });
  if (NATIONALIZE.COST_MULT[econ]) L.push({ label: `Economic System: ${LAW_NAME[econ]}`, value: NATIONALIZE.COST_MULT[econ], fmt: 'pct' });
  if ([...out.owners.keys()].some((m) => levelMult(world, n, m)[1])) for (const l of fxLines(world, n, 'natNonMember')) L.push({ label: principleLine(l, 'natNonMember') + ' (levels owned outside the bloc)', value: l.value, fmt: 'pct' });
  if (!paid) L.push({ label: 'Without compensation: owners are paid nothing', value: 0, fmt: 'money' });
  if (out.debt > 0) L.push({ label: 'Bank loans the state takes over (cut from the compensation)', value: -out.debt, fmt: 'money' });
  L.push({ label: `Total for ${out.levels} level${out.levels === 1 ? '' : 's'}`, value: out.total, fmt: 'money' });
  if (out.total > 0 && ret) L.push({ label: `Returned to the owners' investment pool (${LAW_NAME[econ]})`, value: ret, fmt: 'pct' });
  for (const [m, o] of out.owners) {
    L.push({ label: `Owners${m !== n ? ' abroad' : ''} turned radical${paid ? '' : ' (x3 without compensation)'}`, value: o.rad, fmt: 'pct', nation: m });
    if (m !== n) L.push({ label: 'Relations with the owners\' nation', value: NATIONALIZE.REL_PER_LEVEL * o.levels * (paid ? 1 : NATIONALIZE.UNPAID_MULT), fmt: 'add', nation: m });
  }
  return out;
}

/** offer(world, tables, bd, n) -> the snapshot's nationalisation offer for a building of nation n's state, or undefined. */
export function offer(world, tables, bd, n) {
  if (!world.politics || !(n >= 0)) return;
  const S = ownerShares(world, tables, bd, n);
  if (!S.length) return;
  const q = quote(world, tables, n, bd, Infinity, true);
  const one = quote(world, tables, n, bd, 1, true);
  return { levels: S.reduce((a, s) => a + s.lv, 0), code: q.code, perLevel: one.total, total: q.total, unpaid: NATIONALIZE.UNPAID[econOf(world, n)] === 1, lines: q.lines };
}

/** pushRadicals(world, tables, m, type, frac): frac of the owning professions of nation m turn radical, by their ownership share of type. */
function pushRadicals(world, tables, m, bd, frac) {
  const P = world.politics;
  if (!P?.unrest || !(frac > 0)) return;
  const LP = labourParams(tables), nP = LP.nP;
  const {capital,land,workers} = ownership(world,bd,m,bd.type,econOf(world,m));
  const fr = new Float64Array(nP);
  if (LP.pr >= 0) fr[LP.pr] = capital;
  if (LP.ge >= 0) fr[LP.ge] = land;
  for (let s = 0; s < world.dims.nStates; s++) if (world.states.nation[s] === m) addUnrest(P, s, 100 * Math.min(1, frac), fr);
  if (workers?.length) {
    fr.fill(0);
    for (const [p,f] of workers) fr[p]=f;
    addUnrest(P,bd.state,100*Math.min(1,frac),fr);
  }
}

/** payOwners(ctx, n, m, bd, amount, toPool): the treasury of n pays nation m's owners: toPool to their pool, the rest as income. */
function payOwners(ctx, n, m, bd, amount, toPool) {
  const { world, tables } = ctx;
  if (!(amount > 0)) return;
  let from = HOLDER.TREASURY, id = n, a = amount, pool = toPool;
  if (m !== n) { a = payAcross(ctx, HOLDER.TREASURY, n, HOLDER.OWNERS, m, amount); pool = a * toPool / amount; from = HOLDER.OWNERS; id = m; }
  const nP = world.households.cash.length / world.dims.nStates;
  const { parts } = split(world, tables, bd.type, bd.state, m, bd);
  const w = parts.reduce((x, [, v]) => x + v, 0), income = a - pool;
  let paidOut = 0;
  if (w > 0) for (const [g, v] of parts) {
    const x = income * v / w;
    if (!(x > 0)) continue;
    payToGroup(world, from, id, Math.floor(g / nP), g % nP, x);
    paidOut += x;
  }
  const rest = a - paidOut;   // the pool's share, and all of it when the nation has no owning professions
  if (rest > 0 && from === HOLDER.TREASURY) pay(world, HOLDER.TREASURY, n, HOLDER.OWNERS, m, rest);
}

/**
 * nationalize(ctx, n, id, levels, paid, owner) -> reject code or null. The treasury of n takes `levels` private levels of building id
 * (quote), pays the owners, takes their loans with a share's last level, radicalises the owners and costs relations abroad.
 * Rejects: unknown_building, not_own_building, law, unpaid_law, nothing, range, no_funds (treasury below the total).
 */
export function nationalize(ctx, n, id, levels = Infinity, paid = true, owner = null) {
  const { world, tables } = ctx;
  const b = world.buildings.findIndex((x) => x.id === id);
  if (b < 0) return 'unknown_building';
  const bd = world.buildings[b];
  if (bd.plot || world.states.nation[bd.state] !== n) return 'not_own_building';
  const q = quote(world, tables, n, bd, levels, paid, owner, true);   // the real shares: they change below
  if (q.code) return q.code;
  if (q.total > 0 && !(world.nations.treasury[n] >= q.total)) return 'no_funds';
  const S = bd.shares;
  // Buy the oldest domestic levels first. Price and compensate the ownership
  // actually bought, before changing the building's remaining private shares.
  const bought = Math.min(q.owners.get(n)?.levels ?? 0,bd.foundingLevels ?? 0);
  const purchase = bought ? {...bd, shares:[], levels:q.owners.get(n).levels, foundingLevels:bought} : bd;
  if (bought) bd.foundingLevels -= bought;
  let T = findShare(bd, HOLDER.TREASURY, n);
  if (!T) { T = newShare(HOLDER.TREASURY, n, 0); S.push(T); }
  for (const { share: O, k } of q.picks) {
    const f = k / O.lv, c = O.cash * f, bk = O.book * f;
    O.lv -= k; O.cash -= c; O.book -= bk;
    T.lv += k; T.cash += c; T.book += bk;
    if (O.lv === 0) { for (const lid of O.loanIds) T.loanIds.push(lid); O.loanIds = []; S.splice(S.indexOf(O), 1); }
  }
  syncOwner(bd, world.week);
  const econ = econOf(world, n), nN = world.dims.nNations, D = world.diplo;
  for (const [m, o] of q.owners) {
    if (o.pay > 0) { payOwners(ctx, n, m, purchase, o.pay, o.pool); if (world.fiscal) bookSpend(world, n, LINE.BUYOUT, o.pay, bd.state); }
    pushRadicals(world, tables, m, purchase, o.rad);
    if (m !== n && D?.rel) {
      const d = NATIONALIZE.REL_PER_LEVEL * o.levels * (paid ? 1 : NATIONALIZE.UNPAID_MULT);
      D.rel[n * nN + m] = D.rel[m * nN + n] = Math.max(-100, Math.min(100, D.rel[n * nN + m] + d));
    }
    ctx.reason?.({ kind: 'invest', actor: { type: 'nation', id: tables.nations?.rows?.[n]?.id ?? n }, act: paid ? 'nationalized' : 'nationalized_unpaid',
      target: { type: 'building', id: bd.type }, where: { state: bd.state }, amount: o.pay,
      because: [{ factor: 'levels', value: o.levels }, { factor: 'owners', value: m }, { factor: 'debt_taken', value: o.gross - o.pay }, { factor: 'radicals', value: o.rad }, { factor: 'econ', value: econ }] });
  }
  return null;
}

/** radShare(world, n) -> heads-weighted radical share of nation n (politics.rad over its household groups). */
export function radShare(world, n) {
  const P = world.politics, nS = world.dims.nStates, H = world.households.heads;
  if (!P?.rad || !H) return 0;
  const nP = P.rad.length / nS;
  let r = 0, h = 0;
  for (let s = 0; s < nS; s++) {
    if (world.states.nation[s] !== n) continue;
    for (let p = 0; p < nP; p++) { const g = s * nP + p, x = H[g] ?? 0; r += x * P.rad[g]; h += x; }
  }
  return h > 0 ? r / h : 0;
}

/**
 * aiPlan(world, tables, n) -> [{ building, levels, paid }] the V3 AI's nationalisations this month: Command Economy only; none once
 * radicals reach 30%; unpaid under 10%; paid from 10% while the treasury keeps half its cash; at most 5 levels a building.
 */
export function aiPlan(world, tables, n) {
  if (econOf(world, n) !== 3 || !world.politics) return [];
  const rad = radShare(world, n);
  if (rad >= NATIONALIZE.AI_AVOID_FROM) return [];
  const paid = rad >= NATIONALIZE.AI_PAY_FROM;
  let room = paid ? (world.nations.treasury[n] ?? 0) * (1 - NATIONALIZE.AI_KEEP) : Infinity;
  const out = [];
  for (const bd of world.buildings) {
    if (world.states.nation[bd.state] !== n || !ownerShares(world, tables, bd, n).length) continue;
    const q = quote(world, tables, n, bd, NATIONALIZE.AI_MAX_LEVELS, paid);
    if (q.code || q.total > room) continue;
    room -= q.total;
    out.push({ building: bd.id, levels: q.levels, paid });
  }
  return out;
}
