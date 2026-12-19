// Money holders and payments (Phase 1). Every payment in the core goes through pay(), so the money
// ledger check holds and Phase 3 can turn each payment into a deposit move in one place.
// Phase 1 holders: state household pools, nation owners' pools, nation treasuries, buildings.
// Money is created or destroyed only by named sources: the mint and the banks (finance), and subsistence income
// (issueSubsistence, Raymond 18 Dec 2026); every other payment moves money between holders.

/** Holder types used in order books and payments. Stable small ints (also stored in Int8Array books). */
export const HOLDER = Object.freeze({
  NONE: 0,
  BUILDING: 1,    // id = index in world.buildings
  HOUSEHOLDS: 2,  // id = household group g = state x nProf + profession (wave 0; households.cash is G long)
  OWNERS: 3,      // id = nation index (Gentry + Proprietors' pool: building profits, owners' spending)
  TREASURY: 4,    // id = nation index (state stores; taxes from Phase 5)
  TRADER: 5,      // id = nation index: its merchants, who pay from the OWNERS' cash (one pot, markets-trade.md); money in
                  // and out is counted apart (world.trade.moneyIn / moneyOut) so trade shows as its own lines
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
    case HOLDER.TRADER: return { obj: world.nations.ownersCash, key: id };   // one pot with the owners
    case HOLDER.SITE: return { obj: world.sites[id], key: 'cash' };          // Phase 3: building sites (own nation)
    case HOLDER.OVERSEAS: return { obj: world.continent.overseas.purse, key: id };
    default: throw new Error(`money: holder type ${type} has no cash in Phase 1`);
  }
}

/**
 * addCash(world, type, id, delta): the holder's cash cell (cashCell's cells) += delta. Phase 10 speed (P10 speed-cold):
 * pay / payAcross used to build two { obj, key } cell objects per payment; this writes the cell directly. x += -a is
 * exactly x -= a (IEEE), so the sums are the same to the last bit.
 */
export function addCash(world, type, id, delta) {
  switch (type) {
    case HOLDER.BUILDING: world.buildings[id].cash += delta; return;
    case HOLDER.HOUSEHOLDS: world.households.cash[id] += delta; return;
    case HOLDER.OWNERS: world.nations.ownersCash[id] += delta; return;
    case HOLDER.TREASURY: world.nations.treasury[id] += delta; return;
    case HOLDER.TRADER: {   // the owners' cash; the trade lines count it
      world.nations.ownersCash[id] += delta;
      const tr = world.trade;
      if (tr?.moneyIn) { if (delta > 0) tr.moneyIn[id] += delta; else tr.moneyOut[id] -= delta; }
      return;
    }
    case HOLDER.SITE: world.sites[id].cash += delta; return;
    case HOLDER.OVERSEAS: world.continent.overseas.purse[id] += delta; return;
    default: throw new Error(`money: holder type ${type} has no cash in Phase 1`);
  }
}
/** cashCheck(world, type): throws as cashCell does for a holder type without cash (no object made). */
export function cashCheck(world, type) {
  if (!(type >= HOLDER.BUILDING && type <= HOLDER.OVERSEAS)) throw new Error(`money: holder type ${type} has no cash in Phase 1`);
}

/**
 * issueSubsistence(world, n, toType, toId, amount): subsistence income (Victoria 3 subsistence output; production.settlePlot)
 * as new money of nation n: the holder's cash += amount, flows.subsist[n] += amount (the money checks count it as a source).
 * With finance on, it is deposited: banks.deposits[n] += amount, and the banks hold it as a reserve claim (banks.issued[n]),
 * so new money is base money, as minted coin is (finance/banks.roomOf).
 */
export function issueSubsistence(world, n, toType, toId, amount) {
  if (!(amount > 0)) return;
  cashCheck(world, toType);
  addCash(world, toType, toId, amount);
  const f = world.flows;
  if (!f.subsist || f.subsist.length !== world.dims.nNations) f.subsist = new Float64Array(world.dims.nNations);
  f.subsist[n] += amount;
  const B = world.banks;
  if (world.fin && B?.deposits) {
    B.deposits[n] += amount;
    if (!B.issued || B.issued.length !== world.dims.nNations) B.issued = new Float64Array(world.dims.nNations);
    B.issued[n] += amount;
  }
}

/** subsistMade(world) -> Float64Array(nNations) of this week's subsistence income (zeros when none). */
export function subsistMade(world) {
  return world.flows?.subsist ?? new Float64Array(world.dims.nNations);
}

/** Purpose of a payment that is not treasury spending (flows.treasuryOut leaves it out): a bond redemption. */
export const REDEEM_PURPOSE = 'redeem';

/** householdNation(world, g) -> nation of household group g (states.nation of its state). */
export function householdNation(world, g) {
  const nP = world.households.cash.length / world.dims.nStates;
  return world.states.nation[Math.floor(g / nP)];
}

/** noteTreasuryOut(world, n, amount): flows.treasuryOut[n] += amount (treasury spending; P6 feeds, P7 cash band). */
export function noteTreasuryOut(world, n, amount) {
  const t = world.flows?.treasuryOut;
  if (t && n >= 0) t[n] += amount;
}

/**
 * pay(world, fromType, fromId, toType, toId, amount, purpose = null)
 * Moves `amount` (>= 0) from one holder to another. Never refuses: callers limit orders by cash
 * beforehand (households, owners) or let the holder go negative (buildings, covered at settle).
 * A TREASURY payer counts in flows.treasuryOut unless purpose === REDEEM_PURPOSE (P7 s.1).
 */
export function pay(world, fromType, fromId, toType, toId, amount, purpose = null) {
  if (!(amount > 0)) return;
  cashCheck(world, toType);   // (an unknown payee type throws before the payer is charged, as cashCell did)
  addCash(world, fromType, fromId, -amount);
  addCash(world, toType, toId, amount);
  if (fromType === HOLDER.TREASURY && purpose !== REDEEM_PURPOSE) noteTreasuryOut(world, fromId, amount);
}

/**
 * Gold value of all money held in the world: every holder's cash x par of its nation (nations.par, gold per unit;
 * 1 when absent) + the overseas purses (gold). The 'money' / 'money-gold' ledger check compares it at week start and end,
 * plus this week's subsistence income (moneyChange). With every par 1 this is the plain Phase 1 sum.
 */
export function moneyTotal(world) {
  let t = 0;
  const par = world.nations.par, nat = world.states.nation;
  const pn = (n) => (par ? par[n] : 1);
  const hh = world.households.cash, nP = hh.length / nat.length;
  for (let g = 0; g < hh.length; g++) t += hh[g] * pn(nat[Math.floor(g / nP)]);
  const own = world.nations.ownersCash, tre = world.nations.treasury;
  for (let n = 0; n < own.length; n++) t += (own[n] + tre[n]) * pn(n);
  for (const b of world.buildings) t += b.cash * pn(nat[b.state]);
  if (world.sites) for (const st of world.sites) t += st.cash * pn(st.nation);
  const purse = world.continent?.overseas?.purse;
  if (purse) for (let r = 0; r < purse.length; r++) t += purse[r];
  return t;
}

/** nationCash(world) -> Float64Array(nNations): cash of every holder of each nation, own currency ('money-nation'). */
export function nationCash(world) {
  const nat = world.states.nation, out = new Float64Array(world.dims.nNations);
  const hh = world.households.cash, nP = hh.length / nat.length;
  for (let g = 0; g < hh.length; g++) out[nat[Math.floor(g / nP)]] += hh[g];
  const own = world.nations.ownersCash, tre = world.nations.treasury;
  for (let n = 0; n < out.length; n++) out[n] += own[n] + tre[n];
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
  const si = subsistMade(world), par = world.nations.par;
  for (let n = 0; n < si.length; n++) expected += si[n] * (par ? par[n] : 1);
  const o = world.continent?.overseas;
  if (!memo.had && o) for (let r = 0; r < o.normalPurse.length; r++) expected += o.normalPurse[r];
  return { expected, actual: moneyTotal(world) };
}
