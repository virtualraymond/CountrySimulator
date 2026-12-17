// Default (P5-budget s.6, Reconcile R9): called by bonds.weekly at month end. Auto nations (fiscal.auto) reschedule on a
// failed default test; other nations get the M09 card in the shared card store (stage 'default': reschedule / partial /
// full, forced budget until answered, 4 weeks then the default). Cards never move money: apply calls bonds.defaultOn.
// There is no scripted tax-crisis step (17 Dec 2026): a heavy debt is left to the bond market (premium, credit limit,
// unsold bonds, spending capped at revenue, the default spell); the 'tax-crisis' alert is a warning only.

import * as bonds from '../finance/bonds.js';
import { openCard, registerEvent } from '../events/cards.js';

const nid = (ctx, n) => ctx.tables.nations.rows[n]?.id ?? n;

const isDefault = (ctx, n, card) => card.stage === 'default';

/** M09 handler: the default choices (default first: reschedule). */
function applyM09(ctx, card, choice) {
  const { world } = ctx, F = world.fiscal, n = card.nation;
  if (!F) return;
  const level = choice === 'partial' ? 'partial' : choice === 'full' ? 'full' : 'reschedule';
  F.forced[n] = 0;
  F.defaultOpen[n] = -1;
  bonds.defaultOn(ctx, n, level);
  if (level === 'partial') ctx.alert({ kind: 'relations-hit', nation: nid(ctx, n) });
}

registerEvent('M09', {
  choices: [
    { id: 'reschedule', needs: isDefault }, { id: 'partial', needs: isDefault }, { id: 'full', needs: isDefault },
  ],
  apply: applyM09,
});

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
