// Licences (P6-research s.5). The command only queues an order; month end (step 2) executes the orders in seq order,
// step 3 pays royalties. Money moves through payAcross only (no money made):
//   sum:     TREASURY[buyer] -> TREASURY[seller], P = 0.40 x base[t] x 3 (gold value) / par[buyer] (fee to OWNERS[buyer])
//   royalty: BUILDING[b] -> TREASURY[seller], 1% of last week's revenue x weeks in the month, capped by b.cash,
//            for 520 weeks, on the buyer's buildings whose method needs the tech.

import { HOLDER } from '../money.js';
import { bookSpend } from '../fiscal/budget.js';
import { LINE } from '../fiscal/consts.js';
import { payAcross } from '../trade/tariffs.js';
import { treeOf } from './tree.js';
import { learn, researchable } from './research.js';
import { techId } from '../pm.js';

export const LIC_SHARE = 0.40;     // price share of base cost (P)
export const LIC_PER_RP = 3;       // money per RP (design)
export const ROYALTY = 0.01;       // 1% of output (design; revenue, D13)
export const ROYALTY_W = 520;      // 10 years (design)
export const MODES = Object.freeze(['sum', 'royalty']);

/** licencePrice(tables, t) -> gold value of a lump-sum licence of tech t. */
export const licencePrice = (tables, t) => LIC_SHARE * treeOf(tables).baseCost[t] * LIC_PER_RP;

function reject(ctx, o, code) {
  ctx.alert({ kind: 'command-rejected', command: 'buyLicence', nation: ctx.tables.nations.rows[o.nation].id, code });
}

/** processOrders(ctx): month-end step 2. */
export function processOrders(ctx) {
  const { world, tables } = ctx, R = world.research, nT = treeOf(tables).nT, tech = world.nations.tech;
  const orders = R.orders.splice(0).sort((a, b) => a.seq - b.seq);
  for (const o of orders) {
    const n = o.nation, m = o.seller, t = o.tech;
    if (tech[m * nT + t] !== 1) { reject(ctx, o, 'seller'); continue; }
    if (tech[n * nT + t] === 1) { reject(ctx, o, 'known'); continue; }
    if (!researchable(world, tables, n, t)) { reject(ctx, o, 'needs'); continue; }
    if ((world.nations.patents?.[m] ?? 1) === 0) { reject(ctx, o, 'patents'); continue; }
    if (R.sells?.[m] === 0) { reject(ctx, o, 'refused'); continue; }
    let money = 0;
    if (o.mode === 'sum') {
      const amountFrom = licencePrice(tables, t) / world.nations.par[n];
      if (world.nations.treasury[n] < amountFrom) { reject(ctx, o, 'cash'); continue; }
      payAcross(ctx, HOLDER.TREASURY, n, HOLDER.TREASURY, m, amountFrom);
      if (world.fiscal) bookSpend(world, n, LINE.LICENCES, amountFrom);      // buyer side only; the seller's receipt stays income
      money = amountFrom;
    }
    R.sunk[n] += R.prog[n * nT + t];                 // the licensed tech's sunk progress is dropped
    R.prog[n * nT + t] = 0;
    learn(ctx, n, t, 'licence');
    R.licences.push({ tech: t, buyer: n, seller: m, mode: o.mode, week: world.week,
      until: o.mode === 'royalty' ? world.week + ROYALTY_W : world.week });
    ctx.reason({ kind: 'research', actor: { type: 'nation', id: tables.nations.rows[n].id }, act: 'licence',
      target: { type: 'tech', id: tables.techs.rows[t].id }, amount: money,
      because: [{ factor: 'seller', value: m }, { factor: 'mode', value: o.mode }] });
  }
}

/** payRoyalties(ctx, w): month-end step 3 for every live royalty licence (week < until). */
export function payRoyalties(ctx, w) {
  const { world, tables } = ctx, R = world.research, tr = treeOf(tables), M = tables.methods;
  R.royaltyMonth.fill(0);
  if (!M) return;
  const sn = world.states.nation, B = world.buildings;
  for (const L of R.licences) {
    if (L.mode !== 'royalty' || world.week >= L.until) continue;
    for (let b = 0; b < B.length; b++) {
      const bd = B[b];
      if (sn[bd.state] !== L.buyer || bd.method == null) continue;
      const mi = M.index.get(techId(tables, bd.method));
      if (mi === undefined || !tr.methodNeeds[mi].includes(L.tech)) continue;
      const due = ROYALTY * bd.acct.revenue * w;
      const amt = Math.min(due, Math.max(0, bd.cash));
      if (!(amt > 0)) continue;
      payAcross(ctx, HOLDER.BUILDING, b, HOLDER.TREASURY, L.seller, amt);
      R.royaltyMonth[L.buyer] += amt;
    }
  }
}
