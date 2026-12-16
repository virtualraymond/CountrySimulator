// Money holders and payments (Phase 1). Every payment in the core goes through pay(), so the money
// ledger check holds and Phase 3 can turn each payment into a deposit move in one place.
// Phase 1 holders: state household pools, nation owners' pools, nation treasuries, buildings.
// Money is never created or destroyed in Phase 1 (no mint, no overseas, no banks).

/** Holder types used in order books and payments. Stable small ints (also stored in Int8Array books). */
export const HOLDER = Object.freeze({
  NONE: 0,
  BUILDING: 1,    // id = index in world.buildings
  HOUSEHOLDS: 2,  // id = state index (one pool per state in Phase 1; Phase 4 adds professions)
  OWNERS: 3,      // id = nation index (Gentry + Proprietors' pool: building profits, owners' spending)
  TREASURY: 4,    // id = nation index (state stores; taxes from Phase 5)
  TRADER: 5,      // Phase 2: id = nation index (its trade sector; cash world.trade.cash, own currency)
  SITE: 6,        // Phase 3 building sites
  OVERSEAS: 7,    // Phase 2: id = overseas region index (purse world.continent.overseas.purse, gold)
});

/** Cash cell of a holder: { arr, i } so callers can read or add without a switch. */
export function cashCell(world, type, id) {
  switch (type) {
    case HOLDER.BUILDING: return { obj: world.buildings[id], key: 'cash' };
    case HOLDER.HOUSEHOLDS: return { obj: world.households.cash, key: id };
    case HOLDER.OWNERS: return { obj: world.nations.ownersCash, key: id };
    case HOLDER.TREASURY: return { obj: world.nations.treasury, key: id };
    case HOLDER.TRADER: return { obj: world.trade.cash, key: id };
    case HOLDER.SITE: return { obj: world.sites[id], key: 'cash' };          // Phase 3: building sites (own nation)
    case HOLDER.OVERSEAS: return { obj: world.continent.overseas.purse, key: id };
    default: throw new Error(`money: holder type ${type} has no cash in Phase 1`);
  }
}

/**
 * pay(world, fromType, fromId, toType, toId, amount)
 * Moves `amount` (>= 0) from one holder to another. Never refuses: callers limit orders by cash
 * beforehand (households, owners) or let the holder go negative (buildings, covered at settle).
 */
export function pay(world, fromType, fromId, toType, toId, amount) {
  if (!(amount > 0)) return;
  const a = cashCell(world, fromType, fromId), b = cashCell(world, toType, toId);
  a.obj[a.key] -= amount;
  b.obj[b.key] += amount;
}

/**
 * Gold value of all money held in the world: every holder's cash x par of its nation (nations.par, gold per unit;
 * 1 when absent) + the overseas purses (gold). Constant from week to week (no mint, no sink): the 'money' /
 * 'money-gold' ledger check compares it at week start and end. With every par 1 this is the plain Phase 1 sum.
 */
export function moneyTotal(world) {
  let t = 0;
  const par = world.nations.par, nat = world.states.nation;
  const pn = (n) => (par ? par[n] : 1);
  const hh = world.households.cash;
  for (let s = 0; s < hh.length; s++) t += hh[s] * pn(nat[s]);
  const own = world.nations.ownersCash, tre = world.nations.treasury, tr = world.trade?.cash;
  for (let n = 0; n < own.length; n++) t += (own[n] + tre[n] + (tr ? tr[n] : 0)) * pn(n);
  for (const b of world.buildings) t += b.cash * pn(nat[b.state]);
  if (world.sites) for (const st of world.sites) t += st.cash * pn(st.nation);
  const purse = world.continent?.overseas?.purse;
  if (purse) for (let r = 0; r < purse.length; r++) t += purse[r];
  return t;
}

/** nationCash(world) -> Float64Array(nNations): cash of every holder of each nation, own currency ('money-nation'). */
export function nationCash(world) {
  const nat = world.states.nation, out = new Float64Array(world.dims.nNations);
  const hh = world.households.cash;
  for (let s = 0; s < hh.length; s++) out[nat[s]] += hh[s];
  const own = world.nations.ownersCash, tre = world.nations.treasury, tr = world.trade?.cash;
  for (let n = 0; n < out.length; n++) out[n] += own[n] + tre[n] + (tr ? tr[n] : 0);
  for (const b of world.buildings) out[nat[b.state]] += b.cash;
  if (world.sites) for (const st of world.sites) out[st.nation] += st.cash;
  return out;
}

/**
 * moneyMemo(world) / moneyChange(world, memo) -> { expected, actual } for the money checks. The overseas purses are
 * created once, at the end of week 0 (overseas.initOverseas: the regions' own bullion, outside Aurelith); that week the
 * new purses count as the start, not as money made.
 */
export function moneyMemo(world) {
  return { total: moneyTotal(world), had: world.continent?.overseas != null };
}
export function moneyChange(world, memo) {
  let expected = memo.total;
  const o = world.continent?.overseas;
  if (!memo.had && o) for (let r = 0; r < o.normalPurse.length; r++) expected += o.normalPurse[r];
  return { expected, actual: moneyTotal(world) };
}
