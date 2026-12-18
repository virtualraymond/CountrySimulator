// Shares of a building (Raymond, 18 Dec 2026: one building per type per state, owned in shares as in Victoria 3).
// A building's levels belong to holders as shares counted in whole levels: a nation's owners, its treasury, or a bank (a
// bank-held share, heldBy = the bank's nation index). Staff, wages, method, wear and idle levels belong to the whole building.
//   bd.shares = [{ type, id, lv, book, cash, loanIds, missedMonths, arrearsWeek, heldBy? , div? }]
// Sum of lv = bd.levels. One share per (type, id, heldBy).
// Two modes, so every one-share building behaves exactly as before the change:
//   - ONE share: the building's own fields are the truth (ownerType, ownerNation, book, cash, loanIds, missedMonths,
//     arrearsWeek, bankHeld, heldBy) and the share only mirrors them (normShares copies them in);
//   - SEVERAL shares: the shares are the truth and the building's fields are derived from them (syncOwner): ownerType /
//     ownerNation = the largest holder (ties: the treasury), book = sum, loanIds = union, missedMonths / arrearsWeek = the
//     private shares' worst, bankHeld = every share is bank-held.
// Pure data helpers only (no money moves): the money and default rules are in firms.js.

import { HOLDER } from '../money.js';
import { levelsOf } from '../state.js';

/** Whole levels of a building (its share total). */
export const levelsOfBuilding = (bd) => (bd.levels > 0 ? bd.levels : levelsOf(Math.max(bd.built ?? 0, bd.capacity ?? 0)));

const same = (s, type, id, heldBy) => s.type === type && s.id === id && (s.heldBy ?? null) === (heldBy ?? null);

/** findShare(bd, type, id, heldBy) -> the share of that holder, or null. */
export function findShare(bd, type, id, heldBy = null) {
  for (const s of bd.shares ?? []) if (same(s, type, id, heldBy)) return s;
  return null;
}

/** newShare(type, id, lv, extra) -> a fresh share record. */
export const newShare = (type, id, lv, extra = {}) => ({ type, id, lv, book: 0, cash: 0, loanIds: [], missedMonths: 0, arrearsWeek: -1, ...extra });

/** Merge shares with the same holder key (type, id, heldBy) in place; drop empty ones. */
export function coalesce(S) {
  for (let i = 0; i < S.length; i++) {
    for (let j = S.length - 1; j > i; j--) {
      const a = S[i], b = S[j];
      if (!same(a, b.type, b.id, b.heldBy)) continue;
      a.lv += b.lv; a.book += b.book; a.cash += b.cash;
      for (const id of b.loanIds) if (!a.loanIds.includes(id)) a.loanIds.push(id);
      a.missedMonths = Math.max(a.missedMonths ?? 0, b.missedMonths ?? 0);
      a.arrearsWeek = Math.max(a.arrearsWeek ?? -1, b.arrearsWeek ?? -1);
      if (b.div !== undefined) a.div = (a.div ?? 0) + b.div;
      S.splice(j, 1);
    }
  }
  for (let i = S.length - 1; i >= 0; i--) if (!(S[i].lv > 0) && S.length > 1) S.splice(i, 1);
  return S;
}

/**
 * normShares(world, bd) -> the building's shares, made when missing. A one-share building mirrors the building's own fields
 * (see the header); a several-share building is checked: its loans are all in a share, its levels add up to bd.levels.
 */
export function normShares(world, bd) {
  if (bd.plot) return [];
  if (!Array.isArray(bd.shares) || bd.shares.length === 0) bd.shares = [{ type: 0, id: 0, lv: 0, book: 0, cash: 0, loanIds: [], missedMonths: 0, arrearsWeek: -1 }];
  const S = bd.shares, lv = levelsOfBuilding(bd);
  if (S.length === 1) {
    const s = S[0];
    s.type = bd.ownerType ?? HOLDER.OWNERS; s.id = bd.ownerNation ?? world.states.nation[bd.state];
    s.lv = lv; s.book = bd.book ?? 0; s.cash = bd.cash ?? 0;
    s.loanIds = (bd.loanIds ?? []).slice();
    s.missedMonths = bd.missedMonths ?? 0; s.arrearsWeek = bd.arrearsWeek ?? -1;
    if (bd.bankHeld) s.heldBy = bd.heldBy; else delete s.heldBy;
    return S;
  }
  const have = new Set();
  for (const s of S) for (const id of s.loanIds) have.add(id);
  const orphan = (bd.loanIds ?? []).filter((id) => !have.has(id));
  if (orphan.length) {
    const prim = S.find((s) => s.heldBy == null && s.type === (bd.ownerType ?? HOLDER.OWNERS) && s.id === bd.ownerNation) ?? S.find((s) => s.heldBy == null) ?? S[0];
    for (const id of orphan) prim.loanIds.push(id);
  }
  let tot = 0, big = S[0];
  for (const s of S) { tot += s.lv; if (s.lv > big.lv) big = s; }
  if (tot !== lv) big.lv = Math.max(0, big.lv + lv - tot);   // self-heal: the levels always add up
  return S;
}

/** The largest holder that is not a bank-held share (all held: the largest of them); ties go to the treasury. */
export function largestShare(S) {
  let best = null;
  for (const pass of [false, true]) {
    for (const s of S) {
      if (!pass && s.heldBy != null) continue;
      if (!best || s.lv > best.lv || (s.lv === best.lv && s.type === HOLDER.TREASURY && best.type !== HOLDER.TREASURY)) best = s;
    }
    if (best) break;
  }
  return best;
}

/** syncOwner(bd): derive the building's own fields from its shares (see the header); merges equal shares first. */
export function syncOwner(bd, week = 0) {
  const S = bd.shares;
  if (!Array.isArray(S) || !S.length) return;
  coalesce(S);
  const big = largestShare(S);
  bd.ownerType = big.type; bd.ownerNation = big.id;
  let book = 0, miss = 0, arr = -1, heldAll = true, hb = null;
  const ids = [], seen = new Set();
  for (const s of S) {
    book += s.book;
    for (const id of s.loanIds) if (!seen.has(id)) { seen.add(id); ids.push(id); }
    if (s.heldBy == null) { heldAll = false; miss = Math.max(miss, s.missedMonths ?? 0); arr = Math.max(arr, s.arrearsWeek ?? -1); }
    else hb ??= s.heldBy;
  }
  bd.book = book; bd.loanIds = ids; bd.missedMonths = miss; bd.arrearsWeek = arr;
  if (heldAll) { bd.bankHeld = true; bd.heldBy = hb; bd.heldSince ??= week; }
  else { delete bd.bankHeld; delete bd.heldBy; delete bd.heldSince; }
}

/** isMulti(bd) -> the building has more than one share. */
export const isMulti = (bd) => (bd.shares?.length ?? 0) > 1;

/** heldShares(bd) -> the bank-held shares. */
export const heldShares = (bd) => (bd.shares ?? []).filter((s) => s.heldBy != null);

/** Fraction of the building's levels held by the treasury / by private holders (owners and banks). A one-share building: 0 or 1 by ownerType. */
export function treasuryFrac(bd) {
  const S = bd.shares;
  if (!S || S.length <= 1) return bd.ownerType === HOLDER.TREASURY ? 1 : 0;
  let t = 0, all = 0;
  for (const s of S) { all += s.lv; if (s.type === HOLDER.TREASURY && s.heldBy == null) t += s.lv; }
  return all > 0 ? t / all : 0;
}
export const privateFrac = (bd) => 1 - treasuryFrac(bd);

/** hasTreasuryShare(bd) -> the treasury holds some level of the building. */
export const hasTreasuryShare = (bd) => (bd.shares?.length ?? 0) > 1
  ? bd.shares.some((s) => s.type === HOLDER.TREASURY && s.heldBy == null && s.lv > 0)
  : bd.ownerType === HOLDER.TREASURY;

/** Spread the cash drift (building cash less the shares' cash) over the shares by levels (several-share buildings). */
export function reconcileCash(bd) {
  const S = bd.shares;
  if (!S || S.length <= 1) return;
  let sum = 0, lv = 0;
  for (const s of S) { sum += s.cash; lv += s.lv; }
  const drift = (bd.cash ?? 0) - sum;
  if (!(lv > 0) || drift === 0) return;
  for (const s of S) s.cash += drift * s.lv / lv;
}

/** privateBook(bd) -> the book of the private (non-treasury) shares. */
export function privateBook(bd) {
  const S = bd.shares;
  if (!S || S.length <= 1) return bd.ownerType === HOLDER.TREASURY ? 0 : (bd.book ?? 0);
  let t = 0;
  for (const s of S) if (s.type !== HOLDER.TREASURY) t += s.book;
  return t;
}

/** hasPrivateShare(bd) -> some level of the building is held by a private (non-treasury, not bank-held) share. */
export function hasPrivateShare(bd) {
  const S = bd.shares;
  if (!S || S.length <= 1) return bd.ownerType !== HOLDER.TREASURY;
  return S.some((s) => s.type !== HOLDER.TREASURY && s.heldBy == null && s.lv > 0);
}

/**
 * sharesView(world, bd) -> the building's shares for the screens: [{ kind: 'owners' | 'state' | 'bank', nation, bank, lv, pct, book, div }]
 * (pct = the share of the levels; div = its last week's dividend, negative when its holder covered a loss). Pure: a one-share building
 * is built from the building's own fields.
 */
export function sharesView(world, bd) {
  const lvT = Math.max(1, levelsOfBuilding(bd));
  const multi = (bd.shares?.length ?? 0) > 1;
  const S = multi ? bd.shares : [{ type: bd.ownerType ?? HOLDER.OWNERS, id: bd.ownerNation ?? world.states.nation[bd.state], lv: lvT, book: bd.book ?? 0, heldBy: bd.bankHeld ? bd.heldBy : undefined, div: bd.acct?.dividend ?? 0 }];
  return S.map((s) => ({ kind: s.heldBy != null ? 'bank' : s.type === HOLDER.TREASURY ? 'state' : 'owners', nation: s.id, bank: s.heldBy ?? -1,
    lv: s.lv, pct: s.lv / lvT, book: s.book ?? 0, div: s.div ?? 0 }));
}
