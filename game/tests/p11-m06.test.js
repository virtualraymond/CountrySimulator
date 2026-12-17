// M06 "Hard times" (events table; bible Screens s.18): with the P5 budget built, B starts the works programme and C
// raises poor relief to the Public spending cap, both through the game's own commands (triggers.js issue).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { REGISTRY } from '../core/progress/triggers.js';
import { FISCAL, LINE, N_LINE } from '../core/fiscal/consts.js';

function fakeCtx({ works = 0, forced = 0, relief = 1, step = 1 } = {}) {
  const level = new Float64Array(N_LINE).fill(1); level[LINE.RELIEF] = relief;
  const sent = [];
  return {
    sent,
    world: { fiscal: { works: [works], forced: [forced], level }, nations: { publicSpending: [step] } },
    tables: { nations: { rows: [{ id: 'n0' }] } },
    handlers: { set_works: (ctx, cmd) => sent.push(cmd), set_spending: (ctx, cmd) => sent.push(cmd) },
    alert() {},
  };
}
const choice = (id) => REGISTRY.M06.choices.find((c) => c.id === id);

test('M06: B and C are open with a budget, and issue set_works / set_spending relief at the cap', () => {
  const ctx = fakeCtx();
  assert.ok(choice('B').needs(ctx, 0));
  assert.ok(choice('C').needs(ctx, 0));
  choice('B').apply(ctx, 0); choice('C').apply(ctx, 0);
  assert.deepEqual(ctx.sent.map((c) => [c.kind, c.args]), [['set_works', { on: true }], ['set_spending', { line: 'relief', level: FISCAL.CAP[1] }]]);
  assert.ok(ctx.sent.every((c) => c.nation === 'n0' && c.src === 'event'));
});

test('M06: B shut when works already run or the budget is forced; C shut at the cap or forced; both shut with no budget', () => {
  assert.equal(choice('B').needs(fakeCtx({ works: 1 }), 0), false);
  assert.equal(choice('B').needs(fakeCtx({ forced: 1 }), 0), false);
  assert.equal(choice('C').needs(fakeCtx({ relief: FISCAL.CAP[1] }), 0), false);
  assert.equal(choice('C').needs(fakeCtx({ forced: 1 }), 0), false);
  const none = fakeCtx(); none.world.fiscal = null;
  assert.equal(choice('B').needs(none, 0), false);
  assert.equal(choice('C').needs(none, 0), false);
});
