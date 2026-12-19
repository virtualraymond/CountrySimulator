// moveGroup: the one place people move between groups (specs/P4-population.md s.1, s.10). Carries ages, cash
// (movers x cash per head of the source group: pay inside a nation, payAcross between nations; same holder: nothing),
// literacy (head-weighted over people 15+; literate-only rules move literate people), the 5-year expectation E
// (head-weighted), and books flows.pop in / out when the state changes. Emigrants and arrivals use takeOut / addIn
// (their money is paid by abroad.js).

import { transferQualifications } from './qualifications.js';
import { transferMood, resizeMood } from '../politics/loyalty.js';
import { HOLDER, pay } from '../money.js';
import { payAcross } from '../trade/tariffs.js';
import { COL, NCOL_FLOW } from './params.js';
import { syncHeads, groupN } from './state.js';

// Smoothed spendable income is a total, unlike wealth and food security.
// Do not leave a departing family's income history with the workers who stay.
// An empty destination has no standard of its own for a new family to inherit.
export function moveLivingConditions(world,from,to,count,source,dest) {
  if (!(count > 0 && source > 0)) return;
  const H=world.households;
  if (H.incE) {
    const income=H.incE[from]*Math.min(1,count/source);
    H.incE[from]-=income;
    H.incE[to]=(dest > 0 ? H.incE[to] : 0)+income;
  }
  if (!(dest > 0)) {
    if (H.wl) H.wl[to]=H.wl[from];
    if (H.fE) H.fE[to]=H.fE[from];
  }
  transferMood(world.politics,from,to,count,source,dest);
}

/**
 * familyTake(world, g, xWork, oldShare = 0.25) -> [child, work, old]: xWork working-age movers of group g with their
 * families: the same fraction of the children and oldShare x that fraction of the old (s.7, s.8.2).
 */
export function familyTake(world, g, xWork, oldShare = 0.25) {
  const n = world.pop.n, o = g * 3, w = n[o + 1];
  if (!(w > 0) || !(xWork > 0)) return [0, 0, 0];
  const f = Math.min(1, xWork / w);
  return [f * n[o], f * w, oldShare * f * n[o + 2]];
}

/**
 * moveGroup(ctx, from, to, take, opts) -> people moved. from / to: household groups g = s x nP + p; take: [child,
 * work, old] (clamped to what the source holds). opts.litOne: the working-age movers are literate (literate-only
 * rules). Cash moves before the ages change (cash per head of the source at the start of the move).
 */
export function moveGroup(ctx, from, to, take, opts = {}) {
  const { world } = ctx;
  if (from === to) return 0;
  const Pp = world.pop, n = Pp.n, P = Pp.nP;
  const fo = from * 3, to3 = to * 3;
  const t = [0, 0, 0];
  for (let a = 0; a < 3; a++) t[a] = Math.max(0, Math.min(take[a], n[fo + a]));
  const M = t[0] + t[1] + t[2];
  if (!(M > 0)) return 0;
  transferQualifications(Pp, from, to, t[1]);
  const Nf = groupN(world, from), Nd = groupN(world, to);
  moveLivingConditions(world,from,to,M,Nf,Nd);
  // money: movers x cash per head of the source group
  const cash = world.households.cash[from];
  const amount = cash > 0 && Nf > 0 ? cash * M / Nf : 0;
  if (amount > 0) {
    const sF = Math.floor(from / P), sT = Math.floor(to / P);
    if (world.states.nation[sF] === world.states.nation[sT]) pay(world, HOLDER.HOUSEHOLDS, from, HOLDER.HOUSEHOLDS, to, amount);
    else payAcross(ctx, HOLDER.HOUSEHOLDS, from, HOLDER.HOUSEHOLDS, to, amount);
  }
  // literacy of people 15+
  const As = n[fo + 1] + n[fo + 2], Ad = n[to3 + 1] + n[to3 + 2], Am = t[1] + t[2];
  const ls = Pp.lit[from];
  const Lm = opts.litOne ? t[1] + ls * t[2] : ls * Am;
  if (As - Am > 1e-12) Pp.lit[from] = Math.min(1, Math.max(0, (ls * As - Lm) / (As - Am)));
  if (Ad + Am > 0) Pp.lit[to] = Math.min(1, Math.max(0, (Pp.lit[to] * Ad + Lm) / (Ad + Am)));
  // expectation (head-weighted)
  const Es = Pp.E[from];
  if (Es > 0) Pp.E[to] = Pp.E[to] > 0 && Nd > 0 ? (Pp.E[to] * Nd + Es * M) / (Nd + M) : Es;
  // ages
  for (let a = 0; a < 3; a++) { n[fo + a] -= t[a]; n[to3 + a] += t[a]; if (n[fo + a] < 1e-12) n[fo + a] = 0; }
  const sF = Math.floor(from / P), sT = Math.floor(to / P);
  if (sF !== sT) {
    const fl = world.flows.pop;
    fl[sF * NCOL_FLOW + COL.OUT] += M;
    fl[sT * NCOL_FLOW + COL.IN] += M;
  }
  syncHeads(world, from); syncHeads(world, to);
  return M;
}

/** takeOut(world, g, take) -> [child, work, old] actually removed (emigrants, deaths). */
export function takeOut(world, g, take) {
  const n = world.pop.n, o = g * 3, t = [0, 0, 0];
  transferQualifications(world.pop, g, -1, Math.min(take[1], n[o+1]));
  for (let a = 0; a < 3; a++) {
    t[a] = Math.max(0, Math.min(take[a], n[o + a]));
    n[o + a] -= t[a];
    if (n[o + a] < 1e-12) n[o + a] = 0;
  }
  const left = groupN(world,g);
  resizeMood(world.politics,g,left+t[0]+t[1]+t[2],left);
  syncHeads(world, g);
  return t;
}

/** addIn(world, g, add, lit = null) -> people added (arrivals, returns); lit: literacy of the adults added. */
export function addIn(world, g, add, lit = null) {
  const Pp = world.pop, n = Pp.n, o = g * 3;
  const Ad = n[o + 1] + n[o + 2], Am = add[1] + add[2];
  if (lit !== null && Ad + Am > 0) Pp.lit[g] = (Pp.lit[g] * Ad + lit * Am) / (Ad + Am);
  for (let a = 0; a < 3; a++) n[o + a] += Math.max(0, add[a]);
  const total = groupN(world,g), added = add.reduce((v,x) => v+Math.max(0,x),0);
  resizeMood(world.politics,g,total-added,total,added);
  syncHeads(world, g);
  return add[0] + add[1] + add[2];
}
