// Tax crisis and default (P5-budget s.6, Reconcile R9): called by bonds.weekly at month end. Auto nations (fiscal.auto)
// raise taxes once a quarter while debt > 0.8 x output and reschedule on a failed default test; other nations get the
// M09 card in the shared card store (stage 'crisis': raise / cut / risk; stage 'default': reschedule / partial / full,
// forced budget until answered, 4 weeks then the default). Cards never move money: apply calls bonds.defaultOn.

import * as bonds from '../finance/bonds.js';
import { openCard, registerEvent } from '../events/cards.js';
import { TAX, N_TAX, N_BAND, N_LINE, LINE, RATE, FISCAL, TAX_IDS } from './consts.js';
import { quarterOf } from './taxes.js';

const nid = (ctx, n) => ctx.tables.nations.rows[n]?.id ?? n;
const debtOutput = (world, n) => (world.nations.outputYear[n] > 0 ? world.nations.debt[n] / world.nations.outputYear[n] : null);

/** changedThisQuarter(world, n) -> some tax of n was switched or re-rated this calendar quarter. */
export function changedThisQuarter(world, n) {
  const F = world.fiscal, q = quarterOf(world);
  for (let t = 0; t < N_TAX; t++) if (F.lastQ[n * N_TAX + t] === q) return true;
  return false;
}

/**
 * raiseTaxes(ctx, n): every tax that is on: rate += 0.25 x (max - rate); duties > 0 and every income band likewise;
 * lastQ = this quarter. Reason 'budget' tax_raise per tax (amount = new rate; income: upper band; duty: mean duty).
 */
export function raiseTaxes(ctx, n) {
  const { world } = ctx, F = world.fiscal, q = quarterOf(world), nG = world.dims.nGoods, k = FISCAL.CRISIS_STEP;
  for (let t = 0; t < N_TAX; t++) {
    const i = n * N_TAX + t;
    if (!F.on[i]) continue;
    let shown;
    if (t === TAX.DUTY) {
      let c = 0, sum = 0;
      for (let g = 0; g < nG; g++) {
        const j = n * nG + g;
        if (F.duty[j] > 0) { F.duty[j] += k * (RATE.DUTY_MAX - F.duty[j]); sum += F.duty[j]; c++; }
      }
      if (!c) continue;
      shown = sum / c;
    } else if (t === TAX.INCOME) {
      for (let b = 0; b < N_BAND; b++) { const j = n * N_BAND + b; F.band[j] += k * (RATE.BAND_MAX[b] - F.band[j]); }
      shown = F.band[n * N_BAND + N_BAND - 1];
    } else {
      F.rate[i] += k * (RATE.MAX[t] - F.rate[i]);
      shown = F.rate[i];
    }
    F.lastQ[i] = q;
    ctx.reason({ kind: 'budget', actor: { type: 'nation', id: nid(ctx, n) }, act: 'tax_raise', target: { type: 'tax', id: TAX_IDS[t] },
      amount: shown, because: [{ factor: 'debt_output', value: debtOutput(world, n) }] });
  }
}

/** cutSpending(world, n): lines 0-7 x 0.8, works off (crisis choice B). */
function cutSpending(world, n) {
  const F = world.fiscal;
  for (let l = 0; l <= LINE.RELIEF; l++) F.level[n * N_LINE + l] *= FISCAL.FORCED_CAP;
  F.works[n] = 0;
}

const isCrisis = (ctx, n, card) => card.stage === 'crisis';
const isDefault = (ctx, n, card) => card.stage === 'default';

/** M09 handler: the crisis choices (default first: raise) and the default choices (default first: reschedule). */
function applyM09(ctx, card, choice) {
  const { world } = ctx, F = world.fiscal, n = card.nation;
  if (!F) return;
  if (card.stage === 'crisis') {
    F.crisis[n] = 0;
    if (choice === 'raise') raiseTaxes(ctx, n);
    else if (choice === 'cut') cutSpending(world, n);
    return;
  }
  const level = choice === 'partial' ? 'partial' : choice === 'full' ? 'full' : 'reschedule';
  F.forced[n] = 0;
  F.defaultOpen[n] = -1;
  bonds.defaultOn(ctx, n, level);
  if (level === 'partial') ctx.alert({ kind: 'relations-hit', nation: nid(ctx, n) });
}

registerEvent('M09', {
  choices: [
    { id: 'raise', needs: isCrisis }, { id: 'cut', needs: isCrisis }, { id: 'risk', needs: isCrisis },
    { id: 'reschedule', needs: isDefault }, { id: 'partial', needs: isDefault }, { id: 'full', needs: isDefault },
  ],
  apply: applyM09,
});

/**
 * onTaxCrisis(ctx, n, crisis): month end (bonds.weekly, after the P3 taxCrisis flag; before the default test).
 * Not in crisis: crisis flag off. Auto: raiseTaxes when no tax changed this quarter. Player: an M09 'crisis' card,
 * at most one a quarter, crisis = 1 until answered.
 */
export function onTaxCrisis(ctx, n, crisis) {
  const { world } = ctx, F = world.fiscal;
  if (!F) return;
  if (!crisis) { F.crisis[n] = 0; return; }
  const q = quarterOf(world);
  if (F.auto[n]) {
    if (!changedThisQuarter(world, n)) raiseTaxes(ctx, n);
    return;
  }
  if (F.crisis[n] || F.crisisQ[n] === q) return;
  F.crisis[n] = 1;
  F.crisisQ[n] = q;
  openCard(ctx, { event: 'M09', nation: n, stage: 'crisis' });
}

/**
 * onDefaultTest(ctx, n): the P3 default test failed (52-week cooldown unchanged). Auto: reschedule at once. Player:
 * forced budget (lines 0-7 <= 0.8, works off, repay 0) and an M09 'default' card (4 weeks, then reschedule).
 */
export function onDefaultTest(ctx, n) {
  const { world } = ctx, F = world.fiscal;
  if (!F || F.auto[n]) { bonds.defaultOn(ctx, n, 'reschedule'); return; }
  if (F.defaultOpen[n] >= 0) return;                       // a default card is already open
  F.defaultOpen[n] = world.week;
  F.forced[n] = 1;
  const card = openCard(ctx, { event: 'M09', nation: n, stage: 'default' });
  if (card) {
    ctx.alert({ kind: 'default-card', nation: nid(ctx, n), card: card.id });
    ctx.alert({ kind: 'forced-budget', nation: nid(ctx, n) });
  }
}
