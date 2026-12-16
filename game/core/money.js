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
  TRADER: 5,      // Phase 2
  SITE: 6,        // Phase 3 building sites
});

/** Cash cell of a holder: { arr, i } so callers can read or add without a switch. */
export function cashCell(world, type, id) {
  switch (type) {
    case HOLDER.BUILDING: return { obj: world.buildings[id], key: 'cash' };
    case HOLDER.HOUSEHOLDS: return { obj: world.households.cash, key: id };
    case HOLDER.OWNERS: return { obj: world.nations.ownersCash, key: id };
    case HOLDER.TREASURY: return { obj: world.nations.treasury, key: id };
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

/** Sum of all money held in the world (the money ledger check compares it week start vs week end). */
export function moneyTotal(world) {
  let t = 0;
  const add = (arr) => { for (let i = 0; i < arr.length; i++) t += arr[i]; };
  add(world.households.cash);
  add(world.nations.ownersCash);
  add(world.nations.treasury);
  for (const b of world.buildings) t += b.cash;
  return t;
}
