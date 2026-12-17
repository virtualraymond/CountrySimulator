// Bible Screens s.9.1: the player's optional auto-budget (set_auto_budget). The flag array is made on first use, so a
// game that never turns it on keeps its world (and hash) unchanged; AUTO_BUDGET_DESKS never runs a tariff step, loans
// abroad or card answers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMMANDS } from '../core/fiscal/index.js';
import { AUTO_BUDGET_DESKS } from '../core/ai/index.js';

function fakeCtx() {
  const alerts = [];
  return {
    alerts,
    world: { fiscal: {}, ai: {}, dims: { nNations: 3 } },
    tables: { nations: { index: new Map([['a', 0], ['b', 1], ['c', 2]]) } },
    alert: (a) => alerts.push(a),
  };
}

test('set_auto_budget: off before any on leaves the world alone; on makes the flags; off clears one nation', () => {
  const ctx = fakeCtx();
  COMMANDS.set_auto_budget(ctx, { kind: 'set_auto_budget', nation: 'b', args: { on: false } });
  assert.equal(ctx.world.ai.autoBudget, undefined);
  COMMANDS.set_auto_budget(ctx, { kind: 'set_auto_budget', nation: 'b', args: { on: true } });
  assert.deepEqual([...ctx.world.ai.autoBudget], [0, 1, 0]);
  COMMANDS.set_auto_budget(ctx, { kind: 'set_auto_budget', nation: 'b', args: { on: false } });
  assert.deepEqual([...ctx.world.ai.autoBudget], [0, 0, 0]);
  assert.equal(ctx.alerts.length, 0);
});

test('set_auto_budget: an unknown nation is rejected', () => {
  const ctx = fakeCtx();
  COMMANDS.set_auto_budget(ctx, { kind: 'set_auto_budget', nation: 'zz', args: { on: true } });
  assert.equal(ctx.alerts[0]?.code, 'unknown_nation');
  assert.equal(ctx.world.ai.autoBudget, undefined);
});

test('AUTO_BUDGET_DESKS: works switch on; no tariff step, no loans abroad, no card answers', () => {
  assert.deepEqual({ ...AUTO_BUDGET_DESKS }, { works: true, lend: false, cards: false, tariff: 'off' });
});
