// Production-method groups: a building takes ANY number of step groups (core/pm.js stepGroupsOf), not only power / labour / secondary.
// A hand-made coal mine: explosives (none / nitroglycerin / dynamite), steam automation (none / steam donkey), train automation
// (road carts / rail transport), plus a retired step id an old save may still name.
import test from 'node:test';
import assert from 'node:assert/strict';
import { stepGroupsOf, groupsOf, groupName, partsOf, idOf, composeRow, legalMixes, legalMixCount, priceSwitch, fuelSwitch, defaultsOn, gateFailures, canonical } from '../core/pm.js';

const g = (good, qty) => ({ good, qty });
const step = (id, group, groupName, groupOrder, n, extra = {}) => ({ id, name: id, building: 'coalmine', group, groupName, groupOrder, step: n, order: n, needs: [], start: true, delta: {}, ...extra });
const methods = [
  { id: 'coalmine.pick', building: 'coalmine', order: 0, inputs: [g('tools', 1)], outputs: [g('coal', 10)], staff: [{ profession: 'miners', qty: 5 }] },
  { id: 'coalmine.deep', building: 'coalmine', order: 1, inputs: [g('tools', 2)], outputs: [g('coal', 20)], staff: [{ profession: 'miners', qty: 8 }] },
];
const rows = [
  // listed out of group order on purpose: groupOrder decides
  step('coalmine.train.none', 'train', 'Train automation', 3, 0), step('coalmine.train.rail', 'train', 'Train automation', 3, 1, { delta: { outputs: [g('coal', 4)], staff: [{ profession: 'miners', qty: -1 }] } }),
  step('coalmine.expl.none', 'expl', 'Explosives', 1, 0), step('coalmine.expl.nitro', 'expl', 'Explosives', 1, 1, { delta: { inputs: [g('explosives', 1)], outputs: [g('coal', 5)] }, on: false }),
  step('coalmine.expl.dynamite', 'expl', 'Explosives', 1, 2, { delta: { inputs: [g('explosives', 2)], outputs: [g('coal', 9)] } }),
  step('coalmine.steam.none', 'steam', 'Steam automation', 2, 0), step('coalmine.steam.donkey', 'steam', 'Steam automation', 2, 1, { delta: { inputs: [g('coal', 1)], staff: [{ profession: 'miners', qty: -2 }] } }),
  { id: 'coalmine.power.steam', building: 'coalmine', group: 'retired' },
];
const tables = { methods: { rows: methods, index: new Map(methods.map((m, i) => [m.id, i])) }, methodsteps: { rows, index: new Map(rows.map((r, i) => [r.id, i])) } };

test('stepGroupsOf orders a type\'s step groups by groupOrder and names them', () => {
  assert.deepEqual(stepGroupsOf(tables, 'coalmine'), ['expl', 'steam', 'train']);
  assert.deepEqual(groupsOf(tables, 'coalmine'), ['technique', 'expl', 'steam', 'train']);
  assert.equal(groupName(tables, 'coalmine', 'expl'), 'Explosives');
  assert.equal(groupName(tables, 'coalmine', 'technique'), 'Technique');
  assert.deepEqual(stepGroupsOf(tables, 'nothing'), []);
});

test('partsOf / idOf: defaults are the bare technique id; non-default steps follow in group order', () => {
  assert.deepEqual(partsOf(tables, 'coalmine.pick'), { type: 'coalmine', technique: 'coalmine.pick', expl: 'coalmine.expl.none', steam: 'coalmine.steam.none', train: 'coalmine.train.none' });
  const p = { ...partsOf(tables, 'coalmine.deep'), train: 'coalmine.train.rail', expl: 'coalmine.expl.dynamite' };
  const id = idOf(tables, p);
  assert.equal(id, 'coalmine.deep+coalmine.expl.dynamite+coalmine.train.rail');
  assert.deepEqual(partsOf(tables, id), p);
  assert.equal(canonical(tables, 'coalmine.pick+coalmine.train.rail+coalmine.expl.nitro'), 'coalmine.pick+coalmine.expl.nitro+coalmine.train.rail');
});

test('a mix naming a retired step id drops it', () => {
  const p = partsOf(tables, 'coalmine.pick+coalmine.power.steam+coalmine.steam.donkey');
  assert.equal(p.steam, 'coalmine.steam.donkey');
  assert.equal('power' in p, false);
  assert.equal(canonical(tables, 'coalmine.pick+coalmine.power.steam'), 'coalmine.pick');
});

test('composeRow adds each group\'s delta', () => {
  const r = composeRow(tables, 'coalmine.pick+coalmine.expl.dynamite+coalmine.steam.donkey+coalmine.train.rail');
  const qty = (list, k, key = 'good') => list.find((x) => x[key] === k)?.qty ?? 0;
  assert.equal(qty(r.outputs, 'coal'), 10 + 9 + 4);
  assert.equal(qty(r.inputs, 'explosives'), 2);
  assert.equal(qty(r.inputs, 'coal'), 1);
  assert.equal(qty(r.staff, 'miners', 'profession'), 5 - 2 - 1);
});

test('legalMixes is the full product over the type\'s own groups; the count helper agrees', () => {
  const all = legalMixes(tables, 'coalmine');
  assert.equal(all.length, 2 * 3 * 2 * 2);
  assert.equal(legalMixCount(tables, 'coalmine'), 24);
  assert.ok(all.every((p) => p.expl && p.steam && p.train && !gateFailures(tables, p).length));
});

test('priceSwitch: any step group moves on price, the technique ladder does not; fuelSwitch is for fuel techniques only', () => {
  assert.equal(priceSwitch(tables, 'coalmine.pick', 'coalmine.pick+coalmine.expl.nitro+coalmine.train.rail'), true);
  assert.equal(priceSwitch(tables, 'coalmine.pick', 'coalmine.deep'), false);
  assert.equal(priceSwitch(tables, 'coalmine.pick', 'coalmine.deep+coalmine.steam.donkey'), false);
  assert.equal(priceSwitch(tables, 'coalmine.pick', 'coalmine.pick'), false);
  assert.equal(fuelSwitch(tables, 'coalmine.pick', 'coalmine.pick+coalmine.steam.donkey'), false);
});

test('defaultsOn moves a group to its `on` step', () => {
  const t2 = { ...tables, methodsteps: { rows: rows.map((r) => (r.id === 'coalmine.steam.donkey' ? { ...r, on: true } : r)) } };
  assert.equal(defaultsOn(t2, 'coalmine.pick'), 'coalmine.pick+coalmine.steam.donkey');
  assert.equal(defaultsOn(tables, 'coalmine.pick'), 'coalmine.pick');
});
