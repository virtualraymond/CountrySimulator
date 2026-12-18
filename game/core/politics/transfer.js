// State transfer (INDEX s.7 gap; specs/P5-politics.md s.16 item 14 "secession / defection / land for debt / claims
// change a state's nation"; design politics.md s.4 Secession, s.6 Loans and debt, Territory without war). Phase 10.
//
// transferState(ctx, s, m, why) moves state s from its nation n to m, money conserved and every bank book kept:
//   1. collect: every money holder of s (household groups, buildings, sites) pays its cash to TREASURY[n]
//      (or TREASURY[n] covers a holder below 0): plain pay inside n, deposits unchanged; C = Σ cash of s.
//   2. convert: C > 0: payAcross TREASURY[n] -> TREASURY[m] C (the usual 0.5% FX fee to n's banks' owners; metal
//      shipped, deposits moved; PROVISIONAL: the people of s pay the conversion fee); C < 0: payAcross back
//      A = |C| / (fx(m->n) x (1 - fee)) so TREASURY[n] is made whole. k = received / C (m's money per unit of n's).
//   3. flip: states.nation[s] = m; sites in s: nation m; the sites and buildings of s that n's treasury or n's owners
//      held pass to m's treasury / owners' pool (PROVISIONAL, no compensation: P3 pays a building's profit to its
//      owner by a plain payment, so an owner across the border would move money without the border's books).
//   4. pay out: each holder gets c x k from TREASURY[m] (or pays |c| x k to it): TREASURY[m] nets to 0.
//   5. loans of borrowers in s (buildings, sites) change currency n -> m: principal and arrears x fx(n, m), loan.cur =
//      m; the lender's book moves between home loans and claims abroad at the same value (fx(n,m) x fx(m,L) = fx(n,L)).
//   6. queues and caches: state works items and politics mods of s for n are dropped; the diplomacy border cache is
//      cleared. P6 losses marks 'state_lost' for n itself (progress.lastOwner).
// No national debt moves with the state (PROVISIONAL). Refused (returns false): s is n's capital, n's only state,
// m === n, m out of range.
//
// Triggers (this package): L10 choice C (secession vote: defection to the neighbour with the best living standard,
// income a head x 1.25 or more, else the vote fails and unrest falls 20), P5_DEFAULT choice D (land for debt) and
// press_claim (claims by output ratio, month end). Reason kind 'diplo' act 'transfer' (no new alert kind: the UI alert
// table is P9's; a 'state-transfer' alert text is left for P9).

import { HOLDER, pay, REDEEM_PURPOSE } from '../money.js';
import { payAcross, fxRate, FX_FEE } from '../trade/tariffs.js';
import { fx } from '../finance/banks.js';
import { capitalState } from './campaigns.js';
import { syncOwner } from '../finance/shares.js';

const nid = (tables, n) => tables.nations.rows[n]?.id ?? n;
const sid = (tables, s) => tables.states.rows[s]?.id ?? s;
const clearHooks = [];

/** onTransfer(fn): fn(world, tables) runs after every transfer (diplomacy clears its border cache). */
export function onTransfer(fn) { clearHooks.push(fn); }

/** statesOf(world, n) -> n's state indices. */
export function statesOf(world, n) {
  const out = [];
  const nat = world.states.nation;
  for (let s = 0; s < nat.length; s++) if (nat[s] === n) out.push(s);
  return out;
}

/** canTransfer(world, tables, s, m) -> null or the refusal code. */
export function canTransfer(world, tables, s, m) {
  const n = world.states.nation[s];
  if (!(m >= 0 && m < world.dims.nNations) || m === n) return 'nation';
  if (statesOf(world, n).length <= 1) return 'last_state';
  if (s === capitalState(world, tables, n) || world.fiscal?.capital?.[n] === s) return 'capital';
  return null;
}

/** holdersOf(world, s) -> [{ type, id }] money holders whose nation is the nation of s. */
function holdersOf(world, s) {
  const out = [];
  const nP = world.households.cash.length / world.dims.nStates;
  for (let p = 0; p < nP; p++) out.push({ type: HOLDER.HOUSEHOLDS, id: s * nP + p });
  world.buildings.forEach((b, i) => { if (b.state === s) out.push({ type: HOLDER.BUILDING, id: i }); });
  (world.sites ?? []).forEach((x, i) => { if (x.state === s) out.push({ type: HOLDER.SITE, id: i }); });
  return out;
}

const cashOf = (world, h) => (h.type === HOLDER.HOUSEHOLDS ? world.households.cash[h.id]
  : h.type === HOLDER.BUILDING ? world.buildings[h.id].cash : world.sites[h.id].cash);

/** transferState(ctx, s, m, why) -> true when s moved to m (see the file head for the order). */
export function transferState(ctx, s, m, why) {
  const { world, tables } = ctx;
  if (canTransfer(world, tables, s, m)) return false;
  const n = world.states.nation[s];
  // 1. collect
  const hs = holdersOf(world, s), cs = hs.map((h) => cashOf(world, h));
  let C = 0;
  hs.forEach((h, i) => {
    const c = cs[i];
    C += c;
    if (c > 0) pay(world, h.type, h.id, HOLDER.TREASURY, n, c, REDEEM_PURPOSE);
    else if (c < 0) pay(world, HOLDER.TREASURY, n, h.type, h.id, -c, REDEEM_PURPOSE);
  });
  // 2. convert
  let k;
  if (C > 0) k = payAcross(ctx, HOLDER.TREASURY, n, HOLDER.TREASURY, m, C, REDEEM_PURPOSE) / C;
  else if (C < 0) {
    const A = -C / (fxRate(world, m, n) * (1 - FX_FEE));
    payAcross(ctx, HOLDER.TREASURY, m, HOLDER.TREASURY, n, A, REDEEM_PURPOSE);
    k = A / -C;
  } else k = fxRate(world, n, m);
  // 3. flip
  world.states.nation[s] = m;
  for (const x of world.sites ?? []) {
    if (x.state !== s) continue;
    x.nation = m;
    if (x.owner === n) x.owner = m;
  }
  for (const b of world.buildings) {
    if (b.state !== s) continue;
    if ((b.shares?.length ?? 0) > 1) { for (const sh of b.shares) if (sh.id === n) sh.id = m; syncOwner(b, world.week); }   // Raymond, 18 Dec 2026: the old nation's shares pass to the new one
    if (b.ownerNation === undefined || b.ownerNation === n) b.ownerNation = m;
  }
  // 4. pay out (each holder's cash c x k; TREASURY[m] nets to zero)
  hs.forEach((h, i) => {
    const c = cs[i] * k;
    if (c > 0) pay(world, HOLDER.TREASURY, m, h.type, h.id, c, REDEEM_PURPOSE);
    else if (c < 0) pay(world, h.type, h.id, HOLDER.TREASURY, m, -c, REDEEM_PURPOSE);
  });
  // 5. loans of borrowers in s: currency n -> m, lender's books reclassified at the same value
  moveLoans(world, s, n, m);
  // 6. queues, mods, caches
  if (world.fiscal?.queue) world.fiscal.queue = world.fiscal.queue.filter((q) => q.state !== s || q.nation === m);
  if (world.politics?.mods) world.politics.mods = world.politics.mods.filter((x) => !(x.state === s && x.nation === n));
  if (world.politics?.queue) world.politics.queue = world.politics.queue.filter((x) => !(x.state === s && x.nation === n));
  for (const fn of clearHooks) fn(world, tables);
  ctx.reason({ kind: 'diplo', actor: { type: 'nation', id: nid(tables, m) }, act: 'transfer', target: { type: 'state', id: sid(tables, s) },
    amount: C, because: [{ factor: 'why', value: why }, { factor: 'from', value: nid(tables, n) }, { factor: 'fx', value: k }] });
  return true;
}

/** moveLoans(world, s, n, m): loan records of borrowers in s (buildings, sites) from currency n to m. */
function moveLoans(world, s, n, m) {
  const loans = world.credit?.loans, B = world.banks;
  if (!loans || !B) return;
  const k = fx(world, n, m);
  for (const L of loans) {
    if (L.cur !== n) continue;
    const inS = (L.bType === HOLDER.BUILDING && world.buildings[L.bId]?.state === s) || (L.bType === HOLDER.SITE && world.sites[L.bId]?.state === s);
    if (!inS) continue;
    const owed = L.principal + L.arrears, lender = L.bank;
    const v = owed * fx(world, n, lender);            // value in the lender's money (unchanged by the move)
    if (lender === n) { B.loans[lender] -= v; B.foreign[lender] += v; }
    else if (lender === m) { B.foreign[lender] -= v; B.loans[lender] += v; }
    L.principal *= k; L.arrears *= k;
    if (L.weekly) L.weekly *= k;
    L.cur = m;
    L.foreign = lender !== m;
  }
}

// ---------------------------------------------------------------- neighbours and living standard

/** neighbours(world, tables, s) -> nations (not s's own) with a state joined to s by a road or rail leg, ascending. */
export function neighbours(world, tables, s) {
  const id = tables.states.rows[s].id, own = world.states.nation[s], out = new Set();
  for (const r of tables.legs?.rows ?? []) {
    // test maps list modes; Aurelith legs have no modes field and are all land legs (legs.js: road on every leg, rail
    // unless the row says otherwise). Reading only `modes` left every Aurelith state without neighbours (17 Dec fix).
    if (Array.isArray(r.modes) && !r.modes.some((x) => x === 'road' || x === 'rail')) continue;
    const other = r.from === id ? r.to : r.to === id ? r.from : null;
    if (other == null) continue;
    const t = tables.states.index.get(other);
    if (t === undefined) continue;
    const m = world.states.nation[t];
    if (m >= 0 && m !== own) out.add(m);
  }
  return [...out].sort((a, b) => a - b);
}

/** livingOf(world, n) -> income a head (P6 feed 'inc'), else 0 (PROVISIONAL stand-in for the living standard). */
export const livingOf = (world, n) => world.progress?.feed?.inc?.[n] ?? 0;

export const DEFECT_RATIO = 1.25;   // PROVISIONAL: "a neighbour's living standard 4+ higher" read as income a head x 1.25

/** defectTarget(world, tables, s) -> the neighbour whose income a head is highest and >= 1.25 x the owner's, else -1. */
export function defectTarget(world, tables, s) {
  const n = world.states.nation[s], own = livingOf(world, n);
  let best = -1, bestL = 0;
  for (const m of neighbours(world, tables, s)) {
    const l = livingOf(world, m);
    if (own > 0 ? l >= DEFECT_RATIO * own : l > 0) if (best < 0 || l > bestL) { best = m; bestL = l; }
  }
  return best;
}
