// AI reason records (specs/P7-ai.md s.9). Every AI act leaves one record through ctx.reason (kind 'ai') and keeps
// the last 20 in world.ai.recent[n] (saved; plain data, no NaN). Visibility for the snapshot filter (P9): vis
// 'public' (everyone) or 'partners' (pact partners only). Never recorded: rejected scores, noise draws.

export const RECENT_MAX = 20;
export const INTENTS_MAX = 3;
export const DESKS = Object.freeze(['treasury', 'central', 'trade', 'works', 'cabinet', 'movements']);

const fin = (v) => (typeof v === 'number' ? (Number.isFinite(v) ? v : null) : v ?? null);

/**
 * aiReason(ctx, n, desk, act, { target, amount, because, passed, vis }) -> the record.
 * because: [{ factor, value }] (the top 3 by |value| are kept, in that order); vis defaults to 'public'.
 */
export function aiReason(ctx, n, desk, act, { target = null, amount = null, because = [], passed = null, vis = 'public' } = {}) {
  const { world, tables } = ctx;
  const top = because.map((b) => ({ factor: b.factor, value: fin(b.value) }))
    .sort((a, b) => Math.abs(typeof b.value === 'number' ? b.value : 0) - Math.abs(typeof a.value === 'number' ? a.value : 0))
    .slice(0, 3);
  const rec = { kind: 'ai', actor: { type: 'nation', id: tables.nations.rows[n]?.id ?? n }, desk, act, target,
    amount: fin(amount), because: top, passed, vis };
  ctx.reason(rec);
  const list = world.ai.recent[n];
  list.push({ week: world.week, ...rec });
  if (list.length > RECENT_MAX) list.splice(0, list.length - RECENT_MAX);
  return rec;
}

/** addIntent(world, n, { desk, act, target, week }): what the nation plans next (pact partners see it); last 3 kept. */
export function addIntent(world, n, intent) {
  const list = world.ai.intents[n];
  list.push({ desk: intent.desk, act: intent.act, target: intent.target ?? null, week: intent.week ?? world.week });
  if (list.length > INTENTS_MAX) list.splice(0, list.length - INTENTS_MAX);
}
