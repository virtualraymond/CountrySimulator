import { economyFixture } from './economy-fixture.js';
// Stocks on the screens (design/markets-trade.md "Prices and stocks"): the player sees an input running short on the building
// page, what it costs in output, and opens that good's market from the same line; markets show stocks as weeks of cover.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHost } from '../worker/host.js';
import { IN } from '../worker/protocol.js';
import { stockViewOf } from '../worker/detail.js';
import { recipeOf } from '../core/production.js';
import { processHtml, stockpileHtml, shortHtml } from '../ui/screens/bpage.js';
import { coverWeeks, coverKind, coverChip } from '../ui/kit/cover.js';

const GAME = new URL('../', import.meta.url);

test('building stock view: a short input shows its weeks, its cost in output and a link to its market', async () => {
  const h = createHost({ post: () => {} });
  await h.handle({ type: IN.INIT, seed: '1', sources: [new URL('maps/testmodel/', GAME).href, economyFixture('network').href], checks: false });
  await h.handle({ type: IN.STEP, weeks: 2 });
  const { world: w, tables: t } = h.sim;
  const bd = w.buildings.find((b) => !b.plot && b.capacity > 0 && recipeOf(t, b).inputs.some((x) => x.item.kind === 'good' && x.perCap > 0));
  assert.ok(bd, 'a building with a goods input');
  const sv = stockViewOf(t, bd);
  const inp = sv.inputs.find((y) => !y.service && y.need > 0);
  assert.ok(inp && Number.isFinite(inp.weeks), 'weeks on hand for a goods input');
  assert.ok(sv.outputs.every((o) => o.held >= 0), 'outputs carry their shelf');

  // the player's view when that input is at a quarter of the week's need
  const short = { ...sv, inputs: sv.inputs.map((y) => (y === inp ? { ...y, stock: y.need / 4, weeks: 0.25, fill: 0.25 } : y)), factor: 0.625 };
  const pile = stockpileHtml(t, short, 'here');
  assert.match(pile, /Stockpile/, 'its own section');
  assert.match(pile, /tn-neg/, 'a red tone at a quarter of the need');
  assert.match(pile, /short: output −38%/, 'the output it costs: (1 − 0.25) × 50%');
  assert.match(pile, /data-open="good"/, 'the row opens the good, where Build and Import act');
  assert.match(pile, /0\.3 wk <small>\/ 4\.0 wk/, 'weeks held against the normal level');
  const glut = { ...sv, inputs: [], outputs: [{ good: inp.good, held: 2100, normal: 100, weeks: 21, cover: 13, ask: 0.89 }] };
  assert.match(stockpileHtml(t, glut, 'here'), /piling up: asks −11%[\s\S]*/, 'an overfull shelf says it asks less');
  assert.match(stockpileHtml(t, glut, 'here'), /2,100/, 'the units held');
  assert.match(shortHtml(short, { inputs: [{ good: inp.good, name: 'Iron' }] }), /output at <b>63%<\/b>, Iron scarcest/);
  assert.equal(shortHtml(sv.factor >= 0.9995 ? sv : { ...sv, factor: 1 }, null), '', 'no line when inputs do not bind');

  const store = { snap: { arrays: {} }, static: { ids: { goods: [] } }, lists: { buildings: [] } };
  const proc = { inputs: [{ good: inp.good, name: 'X', qty: 1, value: 1 }], outputs: [], wages: 0, profit: 0, revenue: 0, inputCost: 0, throughput: 0.6, cap: 1 };
  assert.match(processHtml(store, t, { id: 'b', stateId: 's', levels: 1 }, proc, short), /bp-short/, 'the Process box names the binding input');
});

test('weeks of cover: tone and text', () => {
  assert.equal(coverWeeks(30, 10), 3); assert.equal(coverWeeks(5, 0), null);
  assert.equal(coverKind(0.5), 'neg'); assert.equal(coverKind(2), 'warn'); assert.equal(coverKind(6), 'neutral');
  assert.match(coverChip(0.5), /tn-neg[\s\S]*0\.5 wk/);
});

test('snapshot sends input stocks and history keeps all stocks', async () => {
  const out = [];
  const h = createHost({ post: (m) => out.push(m) });
  await h.handle({ type: IN.INIT, seed: '1', sources: [new URL('maps/testmodel/', GAME).href, economyFixture('network').href], checks: false });
  await h.handle({ type: IN.STEP, weeks: 1 }); h.flush?.();
  const snap = out.filter((m) => m.snap || m.arrays || m.data?.arrays).map((m) => m.snap ?? m.data ?? m).pop();
  const A = snap?.arrays;
  assert.ok(A?.inStock && A.inStock.length === A.stock.length, 'inStock per state x good');
  assert.ok(A.inStock.some((v) => v > 0), 'some input stock is held');
});
