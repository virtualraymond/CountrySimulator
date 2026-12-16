// Households and wages: Phase 1 STAND-INS (build_plan Phase 1: fixed households and fixed wages).
// Replaced in Phase 4 (professions, labour market, needs). Keep the exported names so Phase 4 can swap the file.
// Contract: core/market/CONTRACTS.md. Owner: package C (rationing) unless the lead assigns it elsewhere
// (written by package B, production and upkeep, on the lead's assignment).
//
// Wave 0 (specs/INDEX.md s.1): HOLDER.HOUSEHOLDS is one money holder per state and profession, id = group
// g = s x nProf + p (households.cash / budget are G = nStates x nProf long; nProf = professions rows, 1 without a
// professions table). This stand-in still behaves as ONE pool per state: all of a state's household money lives in
// its pool group poolOf(world, s) = s x nProf (the first profession); the other groups hold 0. P4-labour replaces
// it with real groups. households.pop stays per state. One owners' pool per nation (world.nations.ownersCash).
// Population and wages never change in Phase 1.

import { HOLDER } from './money.js';
import { HOOKS } from './hooks.js';
import { CLS } from './market/rationing.js';
import { listServices } from './state.js';

/** Wage anchor (buildings.md): a Farmhand staff unit earns 2.4 a month. Weekly = x 12 / 52. */
export const WAGE_ANCHOR_MONTH = 2.4;
/** Households spend this share of cash each week, at most (PROVISIONAL stand-in, tune in build). */
export const HH_SPEND_WEEK = 0.25;
/** Owners spend this share of their pool a week on consumer goods at the capital (model3 cap_spend 6%/month). */
export const OWNERS_SPEND_WEEK = 0.06 * 12 / 52;
/** Test model (model3): grain per head per week, and the most of the budget grain may take. */
export const TEST_GRAIN_PER_HEAD_WEEK = 1.0 * 12 / 52;
export const TEST_GRAIN_BUDGET = 0.8;
/** Owners bid this multiple of the price (they can pay the ceiling). */
export const OWNERS_BID = 1.75;
/** Shop trade per unit households bought (goods.md services): made consumer goods 0.2, staple food 0.05. */
export const SHOP_PER_MADE = 0.2;
export const SHOP_PER_STAPLE = 0.05;
const MONTH_TO_WEEK = 12 / 52;

/** nProfOf(world) -> professions per state in the household arrays (households.cash.length / nStates). */
export const nProfOf = (world) => world.households.cash.length / world.dims.nStates;
/** poolOf(world, s) -> the stand-in's pool group of state s (s x nProf: its first profession). */
export const poolOf = (world, s) => s * nProfOf(world);
/** stateOfGroup(world, g) -> state index of household group g. */
export const stateOfGroup = (world, g) => Math.floor(g / nProfOf(world));

/**
 * wageWeek(world, tables, s, prof) -> money per staff unit per week, fixed.
 * Test model (prof = -1): states row wageWeek (per job). Full tables: WAGE_ANCHOR_MONTH x 12 / 52 x
 * professions[prof].wageMultiplier. (The test model has a professions table from wave 0: its callers still pass -1.)
 */
export function wageWeek(world, tables, s, prof) {
  const w = tables.states.rows[s].wageWeek;
  if (prof < 0 && typeof w === 'number') return w;
  const mult = prof >= 0 ? (tables.professions?.rows[prof]?.wageMultiplier ?? 1) : 1;
  // P8-start s.8.4: the anchor is in £ of account; in the state's own currency it is ÷ par0 of its nation
  const par0 = tables.nations.rows[world.states.nation[s]]?.par0;
  return WAGE_ANCHOR_MONTH * MONTH_TO_WEEK * mult / (typeof par0 === 'number' && par0 > 0 ? par0 : 1);
}

const basketCache = new WeakMap();
/**
 * basketOf(tables) -> the stand-in basket (cached per tables object).
 * Test model (no needs table, or no methods table: the test model's needs rows are P4-labour's): { test: true, grain, cloth }.
 * Full tables: needs rows of level 1-2 with a 'basic' basket, first good of each; quantity per head per week =
 * basket.basic x that good's weight x 12/52 (needs quantities are per head per month); budget share of each =
 * its quantity x base price over the sum. goods[g] / services[k] -> entry or null.
 * Owners buy the goods entries only, with the shares renormalised (ownerShare).
 */
export function basketOf(tables) {
  let b = basketCache.get(tables);
  if (b) return b;
  const nG = tables.goods.rows.length;
  const svc = listServices(tables);
  if (!tables.needs || !tables.methods) {
    b = { test: true, grain: tables.goods.index.get('grain') ?? -1, cloth: tables.goods.index.get('cloth') ?? -1 };
  } else {
    const svcIdx = new Map(svc.map((sv, k) => [sv.id, k]));
    const entries = [];
    for (const need of tables.needs.rows) {
      const basic = need.basket?.basic;
      const first = need.goods?.[0];
      if (!(need.level <= 2) || typeof basic !== 'number' || !first) continue;
      const isSvc = svcIdx.has(first.good);
      const idx = isSvc ? svcIdx.get(first.good) : tables.goods.index.get(first.good);
      if (idx === undefined) continue;
      const base = isSvc ? (svc[idx].basePrice ?? 1) : (tables.goods.rows[idx].basePrice ?? 1);
      entries.push({ need: need.id, kind: isSvc ? 'service' : 'good', idx, perHead: basic * (first.weight ?? 1) * MONTH_TO_WEEK, base });
    }
    let tot = 0, totG = 0;
    for (const e of entries) { tot += e.perHead * e.base; if (e.kind === 'good') totG += e.perHead * e.base; }
    const goods = Array(nG).fill(null), services = Array(svc.length).fill(null);
    const staple = new Uint8Array(nG), made = new Uint8Array(nG);
    for (const e of entries) {
      e.share = tot > 0 ? e.perHead * e.base / tot : 0;
      e.ownerShare = e.kind === 'good' && totG > 0 ? e.perHead * e.base / totG : 0;
      if (e.kind === 'good') {
        goods[e.idx] = e;
        if (e.need === 'staple_food') staple[e.idx] = 1;
        else if (e.need !== 'heat_and_light') made[e.idx] = 1;
      } else services[e.idx] = e;
    }
    b = { test: false, goods, services, staple, made, shop: svcIdx.get('shoptrade') ?? -1 };
  }
  basketCache.set(tables, b);
  return b;
}

const capitalCache = new WeakMap();
/** capitalOf(tables) -> Int32Array(nNations): capital state index (nations row `capital`, else a states row with capital: true), -1 if none. */
export function capitalOf(tables) {
  let c = capitalCache.get(tables);
  if (c) return c;
  c = new Int32Array(tables.nations.rows.length).fill(-1);
  tables.nations.rows.forEach((r, n) => {
    if (typeof r.capital === 'string' && tables.states.index.has(r.capital)) c[n] = tables.states.index.get(r.capital);
  });
  tables.states.rows.forEach((r, s) => {
    const n = tables.nations.index.get(r.nation);
    if (r.capital === true && n !== undefined && c[n] < 0) c[n] = s;
  });
  capitalCache.set(tables, c);
  return c;
}

/** Weekly working data, created by setBudgets (or on first use in unit tests). */
function hh(ctx) {
  if (ctx.scratch.hh) return ctx.scratch.hh;
  const { world } = ctx;
  const own = new Float64Array(world.dims.nNations);
  for (let n = 0; n < own.length; n++) own[n] = Math.max(0, OWNERS_SPEND_WEEK * world.nations.ownersCash[n]);
  ctx.scratch.hh = {
    budget0: Float64Array.from(world.households.budget),   // this week's full budget per group (shares are of this)
    owners: own,                                            // owners' money for the week, per nation
    got: new Float64Array(world.dims.nStates * world.dims.nGoods), // goods households received (shop trade)
    services: false,                                        // true once service books started (noteBuy)
  };
  return ctx.scratch.hh;
}

/**
 * setBudgets(ctx): start of the clearing stage (after wages were paid in production), every group g:
 * households.budget[g] = min(cash, HH_SPEND_WEEK x cash) (0 when cash <= 0); owners' weekly money
 * = OWNERS_SPEND_WEEK x ownersCash (0 when negative).
 */
export function setBudgets(ctx) {
  const { cash, budget } = ctx.world.households;
  for (let g = 0; g < budget.length; g++) budget[g] = cash[g] > 0 ? Math.min(cash[g], HH_SPEND_WEEK * cash[g]) : 0;
  ctx.scratch.hh = null;
  hh(ctx);
}

/**
 * postBuys(ctx, book, s, g): households of state s and (if s is its nation's capital) the owners' pool.
 * Basket (stand-in): test model as model3 (grain: min(pop x 1.0 x 12/52, 0.8 x budget / price); cloth:
 * the rest of the budget / price); full tables: basketOf (needs level 1-2, first good of each), each good at
 * most its share of the week's budget. Orders never exceed what the budget left can pay at this week's price.
 * Households: type HOUSEHOLDS, id = the state's pool group, cls HH, bid = budget left / qty.
 * Owners: type OWNERS, id nation, cls ELITE, bid = price x 1.75; test model: all their weekly money on cloth;
 * full tables: on the basket goods by ownerShare.
 */
export function postBuys(ctx, book, s, g) {
  const { world, tables } = ctx;
  const B = basketOf(tables), H = hh(ctx);
  const price = world.markets.price[s * world.dims.nGoods + g];
  if (!(price > 0)) return;
  const hg = poolOf(world, s);
  const left = Math.max(0, world.households.budget[hg]);
  const pop = world.households.pop[s];
  let qty = 0;
  if (B.test) {
    if (g === B.grain) qty = Math.min(pop * TEST_GRAIN_PER_HEAD_WEEK, TEST_GRAIN_BUDGET * left / price);
    else if (g === B.cloth) qty = left / price;
  } else {
    const e = B.goods[g];
    if (e) qty = Math.min(pop * e.perHead, e.share * H.budget0[hg] / price);
  }
  qty = Math.min(qty, left / price);
  if (qty > 0) book.addBuy({ type: HOLDER.HOUSEHOLDS, id: hg, qty, bid: left / qty, cls: CLS.HH });

  const n = world.states.nation[s];
  if (capitalOf(tables)[n] !== s) return;
  const share = B.test ? (g === B.cloth ? 1 : 0) : (B.goods[g]?.ownerShare ?? 0);
  const oq = share * H.owners[n] / price;
  if (oq > 0) book.addBuy({ type: HOLDER.OWNERS, id: n, qty: oq, bid: OWNERS_BID * price, cls: CLS.ELITE });
}

/**
 * postServiceBuys(ctx, book, s, k): households' services (full tables only; the test model's services are
 * freight, bought by buildings and traders). Shop trade: 0.2 per unit of made consumer goods and 0.05 per
 * unit of staple food households received this week; other basket services (lodging): as goods. Domestic
 * service is a level-3 need: none in the stand-in. Orders never exceed the budget left.
 */
export function postServiceBuys(ctx, book, s, k) {
  const { world, tables } = ctx;
  const B = basketOf(tables), H = hh(ctx);
  H.services = true;
  if (B.test) return;
  const nK = listServices(tables).length;
  const price = world.services.price[s * nK + k];
  if (!(price > 0)) return;
  const hg = poolOf(world, s);
  const left = Math.max(0, world.households.budget[hg]);
  let qty = 0;
  if (k === B.shop) {
    const nG = world.dims.nGoods;
    for (let g = 0; g < nG; g++) {
      const got = H.got[s * nG + g];
      if (got > 0) qty += got * (B.staple[g] ? SHOP_PER_STAPLE : B.made[g] ? SHOP_PER_MADE : 0);
    }
  } else {
    const e = B.services[k];
    if (e) qty = Math.min(world.households.pop[s] * e.perHead, e.share * H.budget0[hg] / price);
  }
  qty = Math.min(qty, left / price);
  if (qty > 0) book.addBuy({ type: HOLDER.HOUSEHOLDS, id: hg, qty, bid: left / qty, cls: CLS.HH });
}

/**
 * noteBuy(ctx, hg, g, ordered, got, cost): group hg's budget -= cost; goods received are counted for shop trade;
 * HOOKS.noteBuy(world, s, g, cost) for goods (P5-budget duty base). markets.hhFill is clearing.recordMarket's.
 */
export function noteBuy(ctx, hg, g, ordered, got, cost) {
  const { world } = ctx;
  world.households.budget[hg] -= cost;
  const H = hh(ctx), s = stateOfGroup(world, hg);
  if (!H.services) {
    H.got[s * world.dims.nGoods + g] += got;
    HOOKS.noteBuy(world, s, g, cost);
  }
}

/** afterMarket(ctx): households stage. Phase 1: nothing to change (fixed pop); keeps the hook for Phase 4. */
export function afterMarket(ctx) { }
