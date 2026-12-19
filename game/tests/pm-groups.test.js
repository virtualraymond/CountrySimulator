// Production-method groups (TECH-REWORK.md; core/pm.js; tools/methods-gen.js): the data rules the generator promises and
// the engine rules that use them. Light: tables and one-week sims only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { dateOf, ECON, makeBuilding } from '../core/state.js';
import { COMMANDS } from '../core/commands/index.js';
import { HOLDER } from '../core/money.js';
import { recipeOf, recipeById } from '../core/production.js';
import { mixLock, stepOpen } from '../core/research/gates.js';
import * as investment from '../core/finance/investment.js';
import { partsOf, idOf, composeRow, legalMixes, gateFailures, gateText, canonical, stepsOf, techniqueRow, needsRiver, hasRiver, GROUPS, fuelSwitch } from '../core/pm.js';
import { unlockOptions } from '../core/research/automethods.js';
import { BANDS, W0, TECH_GAIN, RAW_BUILDINGS, RAW_OUTPUT, STAFF_PER_LEVEL, SPEC, V, V3P, V3G } from '../tools/methods-gen.js';

const SRC = [new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)];
const { tables } = await loadTables(SRC);
const legacy = JSON.parse(fs.readFileSync(new URL('../tools/methods-legacy.json', import.meta.url), 'utf8'));
// raw output x1.5, 17 Dec 2026: the generator scales the legacy outputs of the raw producers (RAW_OUTPUT), so the expected recipe does too
for (const r of legacy.rows) if (RAW_BUILDINGS.includes(r.building)) r.outputs = r.outputs.map((o) => ({ ...o, qty: Math.round(o.qty * RAW_OUTPUT * 1000) / 1000 }));
// staff per level x0.65, 18 Dec 2026: the generator scales every legacy staff line but the Peasants' (STAFF_PER_LEVEL)
for (const r of legacy.rows) r.staff = r.staff.map((x) => (x.profession === 'cottagers' ? x : { ...x, qty: Math.round(x.qty * STAFF_PER_LEVEL * 1000) / 1000 }));
const price = (g) => (tables.goods.index.has(g) ? tables.goods.rows[tables.goods.index.get(g)] : tables.services.rows[tables.services.index.get(g)]).basePrice;
const wage = (p) => W0 * tables.professions.rows[tables.professions.index.get(p)].wageMultiplier;
/** weekly cost of a methods-shaped row at base prices; `skip` = a profession left out (the unskilled one) */
function costWeek(row, skip) {
  let v = 0;
  for (const x of row.inputs) v += x.qty * price(x.good) * 12 / 52;
  for (const s of row.staff) if (s.profession !== skip) v += s.qty * wage(s.profession);
  return v;
}
const revenueWeek = (row) => row.outputs.reduce((a, o) => a + o.qty * price(o.good) * 12 / 52, 0);
const profitWeek = (row) => revenueWeek(row) - costWeek(row);
// ---- Victoria 3 rows (18 Dec 2026, "rebalance on Victoria 3"): a row with a `v3` text follows V3's recipe by value, not the old rule
const v3Our = (m) => { const r = {}; for (const [g, q] of Object.entries(m)) { const o = V3G[g] ?? g; r[o] = (r[o] ?? 0) + q * V3P[g]; } return r; };
const sumv = (o) => Object.values(o).reduce((a, b) => a + b, 0);
/** a V3 row obeys V3: main output = technique 1's output x V3's output-value ratio to the building's base recipe; the value of its
 *  inputs / the value of its outputs at OUR base prices = V3's ratio at V3 prices; each input's share of the input value = V3's share */
function assertV3Row(t, t1, base3, what) {
  const rec = V(t.v3), o3 = v3Our(rec.out), b3 = v3Our(base3.out), i3 = v3Our(rec.in);
  const g = t.outputs[0].good;
  if (o3[g] != null && b3[g]) assert.ok(Math.abs(t.outputs[0].qty - t1.outputs[0].qty * o3[g] / b3[g]) <= 0.002 * Math.max(1, t1.outputs[0].qty), `${what}: output ${t.outputs[0].qty} vs base x V3 ratio`);
  const outVal = t.outputs.filter((o) => o3[o.good] != null).reduce((a, o) => a + o.qty * price(o.good), 0);
  const inVal = t.inputs.reduce((a, x) => a + x.qty * price(x.good), 0);
  const want = sumv(i3) / sumv(o3);
  assert.ok(Math.abs(inVal / outVal - want) <= 0.03 * want + 0.002, `${what}: input/output value ${(inVal / outVal).toFixed(3)} vs V3 ${want.toFixed(3)}`);
  for (const [good, v] of Object.entries(i3)) {
    const share = (t.inputs.find((x) => x.good === good)?.qty ?? 0) * price(good) / inVal;
    assert.ok(Math.abs(share - v / sumv(i3)) <= 0.03, `${what}: ${good} share ${share.toFixed(3)} vs V3 ${(v / sumv(i3)).toFixed(3)}`);
  }
  assert.equal(t.inputs.length, Object.keys(i3).length, `${what}: inputs are exactly V3's goods`);
}
const labourTypes = [...new Set(tables.methodsteps.rows.filter((r) => r.group === 'labour' && r.step > 0).map((r) => r.building))];
/** the mix of technique 1 with labour step `l` (the Power group is gone: a labour step carries its own fuel) */
const mixOf = (type, l) => {
  const t1 = tables.methods.rows.find((m) => m.building === type && m.order === 1).id;
  const lb = stepsOf(tables, type, 'labour')[l].id;
  return idOf(tables, { type, technique: t1, power: null, labour: lb, secondary: null });
};
const unskilledOf = (type) => {
  const t1 = tables.methods.rows.find((m) => m.building === type && m.order === 1);
  return stepsOf(tables, type, 'labour')[1].delta.staff.find((s) => s.qty < 0).profession ?? t1.staff[0].profession;
};

test('every production building has the groups: labour (3 steps) with a family tech each, no Power group (only construction keeps one); transport, trade, housing and utilities are technique-only', () => {
  const techOnly = ['railway', 'port', 'shops', 'tenements', 'wagonyard', 'gasworks', 'powerstation'];
  assert.ok(labourTypes.length >= 37, `${labourTypes.length} buildings have labour steps`);
  for (const t of techOnly) { assert.equal(stepsOf(tables, t, 'labour').length, 0, t); assert.equal(stepsOf(tables, t, 'power').length, 0, t); assert.ok(tables.methods.rows.filter((m) => m.building === t && m.source === 'tools/methods-gen.js').length >= 1, `${t} has technique steps`); }
  for (const t of labourTypes) { assert.equal(stepsOf(tables, t, 'labour').length, 4, `${t}: none + 3 labour steps`); assert.equal(stepsOf(tables, t, 'power').length, 0, `${t}: no power steps (18 Dec 2026)`); }
  // the Power group survives for the construction sector only (it raises output); every other building has none
  assert.ok(stepsOf(tables, 'construction', 'power').length >= 2, 'construction keeps its power steps');
  for (const t of tables.buildings.rows) if (t.id !== 'construction') assert.equal(stepsOf(tables, t.id, 'power').length, 0, `${t.id}: no power steps`);
  // an old power step id is a retired row, not a step of any group
  const retired = tables.methodsteps.rows.filter((r) => r.group === 'retired');
  assert.ok(retired.some((r) => r.id === 'farm.power.steam') && retired.some((r) => r.id === 'textile.power.water'), 'old power ids are retired rows');
  assert.ok(tables.methodsteps.rows.every((r) => r.group !== 'power' || r.building === 'construction'), 'only construction has power rows');
  assert.ok(tables.methodsteps.rows.some((r) => r.building === 'plots' && r.group === 'secondary' && r.step === 1), 'cottage spinning and weaving, secondary of subsistence farming');
  for (const t of tables.buildings.rows) if (!labourTypes.includes(t.id)) assert.equal(stepsOf(tables, t.id, 'labour').length, 0, t.id);
});

test('every labour step\'s break-even wage w* (against the previous labour step, fuel included) is inside its band (1.4-1.8, 2.2-2.8, 3.5-4.5 x w0)', () => {
  for (const type of labourTypes) {
    const U = unskilledOf(type), w0 = wage(U);
    const labs = stepsOf(tables, type, 'labour');
    for (let n = 1; n < labs.length; n++) {
      const a = composeRow(tables, mixOf(type, n)), b = composeRow(tables, mixOf(type, n - 1));
      const dL = b.staff.find((s) => s.profession === U).qty - a.staff.find((s) => s.profession === U).qty;
      assert.ok(Math.abs(dL - 0.2 * tables.methods.rows.find((m) => m.building === type && m.order === 1).staff.find((s) => s.profession === U).qty) < 1e-6, `${type} step ${n}: removes 20% of the unskilled staff`);
      const wStar = (costWeek(a, U) - costWeek(b, U)) / dL / w0;
      assert.ok(wStar >= BANDS[n].lo && wStar <= BANDS[n].hi, `${type} labour ${n}: w* = ${wStar.toFixed(3)} x w0, band ${BANDS[n].lo}-${BANDS[n].hi}`);
      assert.ok(Math.abs(labs[n].wStar / w0 - wStar) < 0.01, `${type} labour ${n}: the table's wStar matches`);
      // about one mechanic per 10 workers removed
      const mech = (a.staff.find((s) => s.profession === 'mechanics')?.qty ?? 0) - (b.staff.find((s) => s.profession === 'mechanics')?.qty ?? 0);
      assert.ok(Math.abs(mech - dL / 10) < 0.01, `${type} labour ${n}: mechanics added ${mech.toFixed(3)} for ${dL.toFixed(2)} removed`);
    }
  }
});

test('no labour step is profitable at the start wage w0 (the profit of the step is below its predecessor\'s at w0)', () => {
  for (const type of labourTypes) {
    const labs = stepsOf(tables, type, 'labour');
    for (let n = 1; n < labs.length; n++) {
      const a = composeRow(tables, mixOf(type, n)), b = composeRow(tables, mixOf(type, n - 1));
      assert.ok(profitWeek(a) < profitWeek(b), `${type} labour ${n} loses at w0`);
      // and wins at 1.5x the band's top (the wage decides)
      const U = unskilledOf(type), dL = b.staff.find((s) => s.profession === U).qty - a.staff.find((s) => s.profession === U).qty;
      assert.ok(profitWeek(a) + dL * wage(U) * (BANDS[n].hi * 1.2 - 1) > profitWeek(b), `${type} labour ${n} wins above its band`);
    }
  }
});

test('each technique step swaps in a good or uses more of one, makes 30-80% more per level, and gains 40% at base prices (every building; Victoria 3); a row with a v3 field follows V3\'s recipe by value instead', () => {
  const genTypes = [...new Set(tables.methods.rows.filter((m) => m.source === 'tools/methods-gen.js').map((m) => m.building))];
  assert.ok(genTypes.length >= 43, `${genTypes.length} buildings have generated technique steps`);
  let v3Steps = 0, oldSteps = 0;
  for (const type of genTypes) {
    const kept = new Set(SPEC[type].keep);                       // kept rows (default and other products) are not ladder steps
    const ts = tables.methods.rows.filter((m) => m.building === type && m.source === 'tools/methods-gen.js' && !kept.has(m.id)).sort((x, y) => x.order - y.order);
    const t1 = tables.methods.rows.find((m) => m.building === type && m.order === 1);
    if (SPEC[type].v3) assertV3Row(t1, t1, SPEC[type].v3, `${type} technique 1`);
    for (const k of kept) { const r = tables.methods.rows.find((m) => m.id === k); if (r.v3) assertV3Row(r, r, V(r.v3), r.id); }
    let prev = t1;
    for (const t of ts) {
      if (t.v3) {                                                // Victoria 3: output and input/output value follow V3's recipe
        v3Steps++;
        assertV3Row(t, t1, SPEC[type].v3, t.id);
        assert.ok(t.outputs[0].qty > prev.outputs[0].qty * 0.999, `${t.id}: a later technique does not make less`);
        prev = t; continue;
      }
      oldSteps++;
      const have = new Map(prev.inputs.map((x) => [x.good, x.qty]));
      const k = t.outputs[0].qty / prev.outputs[0].qty;
      assert.ok(k >= 1.3 - 1e-3 && k <= 1.8 + 1e-3, `${t.id}: output x${k.toFixed(2)}`);
      // the step's own input: a new good, or more of a used one than the output scale alone gives
      const own = t.inputs.filter((x) => !have.has(x.good) || x.qty > have.get(x.good) * k * 1.001);
      assert.ok(own.length >= 1, `${t.id} needs a new input or more of one`);
      const gain = profitWeek(t) / profitWeek(prev) - 1;
      assert.ok(Math.abs(gain - 0.4) < 0.01 && Math.abs(gain - TECH_GAIN) < 0.01, `${t.id}: profit gain ${(gain * 100).toFixed(1)}%`);
      // that input's scarcity (here: thirty times its quantity) makes the older technique better
      const dear = { ...t, inputs: t.inputs.map((x) => (own.includes(x) ? { ...x, qty: x.qty * 30 } : x)) };
      assert.ok(profitWeek(dear) < profitWeek(prev), `${t.id}: a dear new input makes the older technique better`);
      prev = t;
    }
  }
  assert.ok(v3Steps >= 20 && oldSteps >= 5, `${v3Steps} V3 steps, ${oldSteps} old-rule steps`);
});

test('effective recipe = technique + the deltas of the other groups\' steps (a labour step burns its own fuel); the compiled recipe is that, weekly', () => {
  const id = 'textile.power_looms+textile.labour.2+textile.secondary.dye_house';
  const row = composeRow(tables, id), t = techniqueRow(tables, 'textile.power_looms');
  const steps = ['textile.labour.2', 'textile.secondary.dye_house'].map((x) => tables.methodsteps.rows[tables.methodsteps.index.get(x)]);
  const sum = (list, key, k) => (list.find((x) => x[key] === k)?.qty ?? 0);
  for (const g of new Set([...t.inputs, ...steps.flatMap((s) => s.delta.inputs)].map((x) => x.good))) {
    assert.ok(Math.abs(sum(row.inputs, 'good', g) - (sum(t.inputs, 'good', g) + steps.reduce((a, s) => a + sum(s.delta.inputs, 'good', g), 0))) < 1e-5, `input ${g}`);
  }
  for (const p of new Set([...t.staff, ...steps.flatMap((s) => s.delta.staff)].map((x) => x.profession))) {
    assert.ok(Math.abs(sum(row.staff, 'profession', p) - (sum(t.staff, 'profession', p) + steps.reduce((a, s) => a + sum(s.delta.staff, 'profession', p), 0))) < 1e-5, `staff ${p}`);
  }
  assert.ok(Math.abs(row.outputs[0].qty - (t.outputs[0].qty + steps[1].delta.outputs[0].qty)) < 1e-5, 'output');
  assert.ok(sum(row.inputs, 'good', 'coal') >= steps[0].delta.inputs.find((x) => x.good === 'coal').qty - 1e-9, 'steam looms burn its coal itself, with no power step');
  const r = recipeById(tables, id);
  assert.equal(r.type, 'textile');
  assert.equal(recipeById(tables, id), r, 'the same object every time');
  const unsk = t.staff[0].profession, farmhands = tables.professions.index.get(unsk);
  assert.ok(Math.abs(r.staff.find((x) => x.prof === farmhands).perCap - sum(row.staff, 'profession', unsk)) < 1e-9, 'staff is the composed staff (staffMult 1 here)');
  assert.ok(Math.abs(r.outputs[0].perCap - row.outputs[0].qty * 12 / 52) < 1e-9, 'output per week');
});

test('1836 defaults reproduce today\'s recipes exactly; kept rows (default and other products) are unchanged', () => {
  // a row with a `v3` field keeps today's outputs and staff but takes V3's inputs (checked by value in the technique-step test); the others are unchanged whole
  const same = (a, b) => assert.deepEqual({ i: a.v3 ? null : a.inputs, o: a.outputs, s: a.staff }, { i: a.v3 ? null : b.inputs, o: b.outputs, s: b.staff }, a.id);
  const byId = new Map(tables.methods.rows.map((m) => [m.id, m]));
  const specTypes = new Set(tables.methods.rows.filter((m) => m.source === 'tools/methods-gen.js').map((m) => m.building));
  for (const l of legacy.rows) {
    const n = byId.get(l.id);
    if (!specTypes.has(l.building)) { assert.ok(n, l.id); assert.deepEqual({ ...n, group: undefined, profit: undefined, return: undefined }, { ...l, group: undefined, profit: undefined, return: undefined }, `${l.id} is emitted unchanged but its staff`); continue; }
    if (!n || n.source === 'tools/methods-gen.js') continue;     // a ladder step: re-cut (it has an alias or a new technique of its own)
    same(n, l);                                                  // a kept row: the default recipe, another crop or product
  }
  // technique 1 of every generated building is today's default recipe
  for (const type of specTypes) {
    const t1 = tables.methods.rows.find((m) => m.building === type && m.order === 1), l = legacy.rows.find((m) => m.id === t1.id);
    assert.ok(l, `${type}: technique 1 is a legacy row`);
    same(t1, l);
  }
  // the start files name existing ids, kept as they are; a building on its type's technique 1 (the 1836 default) runs its
  // legacy recipe (higher steps are the start techs' methods, production-methods-tech.md "Start techs")
  for (const b of tables.startBuildings.rows) {
    const bd = makeBuilding(tables, { id: b.id, type: b.type, state: 0, capacity: 1, method: b.method });
    if (bd.method == null) continue;   // public buildings have no methods
    assert.ok(byId.has(partsOf(tables, bd.method)?.technique), `${b.id}: ${bd.method} is a method`);
    assert.equal(bd.method, b.method ?? bd.method, 'the start file\'s id is kept as it is');
    const l = legacy.rows.find((m) => m.id === bd.method);
    if (l && byId.get(bd.method)?.order === 1) same(composeRow(tables, bd.method), l);
  }
  for (const type of specTypes) {
    const t1 = tables.methods.rows.find((m) => m.building === type && m.order === 1);
    if (!t1.start) continue;
    const bd = makeBuilding(tables, { id: 'x', type, state: 0, capacity: 1 });
    assert.equal(bd.method, t1.id, `${type} default method`);
    const r = recipeOf(tables, bd), l = legacy.rows.find((m) => m.id === t1.id);
    assert.equal(r.outputs[0].perCap, l.outputs[0].qty * (12 / 52));
    assert.equal(r.staff.reduce((a, x) => a + x.perCap, 0), l.staff.reduce((a, x) => a + x.qty, 0));
  }
});

test('migration: an old method id maps to its technique step with the matching labour and secondary steps; old power step ids are dropped', () => {
  assert.deepEqual(partsOf(tables, 'farm.horse_machinery_new'), { type: 'farm', technique: 'farm.crop_rotation', power: null, labour: 'farm.labour.1', secondary: null });
  assert.equal(canonical(tables, 'farm.steam_threshing_new'), 'farm.crop_rotation+farm.labour.2');
  assert.equal(canonical(tables, 'textile.self_acting_spinning_new'), 'textile.power_looms+textile.labour.1');
  assert.equal(canonical(tables, 'farm.open_fields'), 'farm.open_fields', 'an unchanged id stays');
  assert.equal(canonical(tables, 'no.such'), null);
  // an old save's mix that names a retired power step resolves to the mix without it
  assert.equal(canonical(tables, 'farm.crop_rotation+farm.power.horse+farm.labour.1'), 'farm.crop_rotation+farm.labour.1');
  assert.equal(canonical(tables, 'textile.power_looms+textile.power.steam+textile.labour.2+textile.secondary.dye_house'), 'textile.power_looms+textile.labour.2+textile.secondary.dye_house');
  // farm has no secondary group since 18 Dec 2026 (not a Victoria 3 method): its old secondary ids are retired rows, and a mix naming one loads without it
  assert.equal(canonical(tables, 'farm.crop_rotation+farm.labour.2+farm.secondary.guano'), 'farm.crop_rotation+farm.labour.2');
  assert.equal(canonical(tables, 'textile.water_frames_and_hand_looms+textile.power.water'), 'textile.water_frames_and_hand_looms', 'a power step alone leaves the bare technique');
  assert.equal(partsOf(tables, 'farm.crop_rotation+farm.power.oil+farm.labour.3').power, null);
  // every legacy id that no longer is a technique row has an alias that resolves to a legal mix, and no alias names a power step
  const rows = new Set(tables.methods.rows.map((m) => m.id));
  for (const l of legacy.rows) {
    if (rows.has(l.id)) continue;
    const p = partsOf(tables, l.id);
    assert.ok(p, `${l.id} migrates`);
    assert.equal(gateFailures(tables, p).length, 0, `${l.id} lands on a legal mix`);
  }
  for (const r of tables.methodsteps.rows) if (r.group === 'alias') assert.ok(!r.parts.some((x) => /\.power\./.test(x)), `${r.id}: an alias names no power step`);
  // a building made (or saved) with an old id runs the migrated recipe and is stored canonically
  const bd = makeBuilding(tables, { id: 'x', type: 'farm', state: 0, capacity: 1, method: 'farm.horse_machinery_new' });
  assert.equal(bd.method, 'farm.crop_rotation+farm.labour.1');
  assert.equal(recipeOf(tables, { type: 'farm', method: 'farm.horse_machinery_new' }), recipeOf(tables, bd));
  const old = makeBuilding(tables, { id: 'y', type: 'farm', state: 0, capacity: 1, method: 'farm.crop_rotation+farm.power.horse+farm.labour.1' });
  assert.equal(old.method, 'farm.crop_rotation+farm.labour.1', 'a saved mix with a power step loads without it');
});

test('no gates: a labour step that needed power burns that level\'s fuel itself; every mix is legal and open at once', () => {
  const all = [...tables.methods.rows, ...tables.methodsteps.rows];
  assert.equal(all.filter((r) => r.gates?.length).length, 0, 'no row carries a gate any more');
  const inOf = (id, good) => tables.methodsteps.rows[tables.methodsteps.index.get(id)].delta.inputs.find((x) => x.good === good)?.qty ?? 0;
  assert.ok(inOf('farm.labour.1', 'grain') > 0, 'horse machinery eats grain');
  assert.ok(inOf('farm.labour.2', 'coal') > 0, 'steam threshing burns coal');
  assert.ok(inOf('farm.labour.3', 'oil') > 0, 'tractors burn oil');
  assert.ok(inOf('textile.labour.2', 'coal') > 0 && inOf('textile.labour.3', 'electricity') > 0, 'textile: steam coal, electric motors electricity');
  assert.equal(inOf('textile.labour.1', 'coal') + inOf('textile.labour.1', 'electricity'), 0, 'water level needs no fuel');
  // the composed recipe of a labour step alone carries its fuel
  assert.ok(composeRow(tables, 'farm.crop_rotation+farm.labour.2').inputs.some((x) => x.good === 'coal'));
  assert.equal(gateFailures(tables, partsOf(tables, 'farm.open_fields+farm.labour.3')).length, 0);
  assert.equal(gateFailures(tables, partsOf(tables, 'textile.ring_frames')).length, 0);
  // legalMixes is the full product of technique x labour x secondary
  for (const type of ['farm', 'textile']) {
    const techs = tables.methods.rows.filter((m) => m.building === type).length;
    assert.equal(legalMixes(tables, type).length, techs * stepsOf(tables, type, 'labour').length * Math.max(1, stepsOf(tables, type, 'secondary').length), type);
    for (const p of legalMixes(tables, type)) assert.equal(gateFailures(tables, p).length, 0);
  }
  // a technique that had a gate gained that level's fuel among its inputs (water level: none)
  const ring = tables.methods.rows.find((m) => m.id === 'textile.ring_frames');
  assert.ok(ring.inputs.some((x) => x.good === 'coal'), 'ring frames burn coal themselves');
});

// ---- a world: gates in the command and in the owners' choice
const KNOW_ALL = (w) => w.nations.tech.fill(1);
function ctxOf(sim) {
  const alerts = [], reasons = [], issued = [];
  return { world: sim.world, tables: sim.tables, rng: sim.rng, date: dateOf(sim.world.week, sim.world.startYear), scratch: {}, alerts, reasons, issued, handlers: { ...COMMANDS },
    issue(c) { issued.push(c); }, reason(r) { reasons.push(r); }, alert(a) { alerts.push(a); sim.world.alerts.push(a); } };
}
function farmOf(sim) {
  const w = sim.world;
  const b = w.buildings.findIndex((x) => x.type === 'farm' && !x.plot && x.capacity > 0 && x.method === 'farm.open_fields');
  assert.ok(b >= 0, 'a farm on its start method');
  return b;
}

test('set_method: no gates, a step id replaces its group only, a retired power id is unknown, a legal step switches at once (free, 17 Dec 2026)', () => {
  const sim = createSim({ tables, seed: 'pmg', startYear: 1836 }), w = sim.world, b = farmOf(sim), bd = w.buildings[b];
  const n = w.states.nation[bd.state], nation = tables.nations.rows[n].id;
  KNOW_ALL(w);
  w.nations.econ[n] = ECON.PLANNED;
  bd.ownerType = HOLDER.TREASURY;
  w.nations.treasury[n] = 1e9;
  const ctx = ctxOf(sim), rej = () => ctx.alerts.filter((a) => a.kind === 'command-rejected').map((a) => a.code);
  const send = (method) => COMMANDS.set_method(ctx, { kind: 'set_method', nation, args: { building: bd.id, method } });
  send('farm.open_fields');
  assert.deepEqual(rej(), ['same_method']);
  send('farm.power.horse');                       // a retired power step: no such step any more
  assert.deepEqual(rej(), ['same_method', 'unknown_method'], 'an old power step id is rejected');
  assert.equal(bd.method, 'farm.open_fields', 'and changes nothing');
  send('farm.labour.2');                          // legal at once: the step brings its own coal, no power step needed
  assert.equal(rej().length, 2, 'accepted');
  assert.ok(!w.sites.some((x) => x.retool?.b === b), 'no retool site');
  assert.equal(bd.method, 'farm.open_fields+farm.labour.2', 'only labour changed, at once');
  assert.ok(recipeOf(tables, bd).inputs.some((x) => tables.goods.rows[x.item.idx].id === 'coal'), 'steam threshing burns coal');
  send('farm.labour.2');
  assert.equal(rej().at(-1), 'same_method');
  send('farm.crop_rotation+farm.power.steam+farm.labour.2');   // an old whole mix is read without its power step
  assert.equal(bd.method, 'farm.crop_rotation+farm.labour.2');
  send('farm.labour.1');
  assert.equal(bd.method, 'farm.crop_rotation+farm.labour.1', 'a lower step is as open as a higher one');
  assert.ok(recipeOf(tables, bd).inputs.some((x) => tables.goods.rows[x.item.idx].id === 'grain'), 'horses eat grain');
});

test('a step not yet known is locked by its tech; no gate follows it (stepOpen / mixLock)', () => {
  const sim = createSim({ tables, seed: 'pmg2', startYear: 1836 }), w = sim.world;
  w.nations.tech.fill(0);
  const guano = tables.methodsteps.rows[tables.methodsteps.index.get('coalmine.secondary.blasting')];
  assert.equal(stepOpen(w, tables, 0, guano), false);
  const l = mixLock(w, tables, 0, 'coalmine.pick_and_basket+coalmine.secondary.blasting');
  assert.equal(l.code, 'tech');
  assert.equal(mixLock(w, tables, 0, 'coalmine.pick_and_basket+coalmine.labour.3').code, 'tech', 'a labour step is locked by its tech alone');
  assert.equal(mixLock(w, tables, 0, 'coalmine.pick_and_basket+coalmine.labour.3').group, 'labour');
  KNOW_ALL(w);
  assert.equal(mixLock(w, tables, 0, 'coalmine.pick_and_basket+coalmine.secondary.blasting'), null);
  assert.equal(mixLock(w, tables, 0, 'coalmine.pick_and_basket+coalmine.labour.3'), null, 'no gate: once the tech is known the step is open with its fuel');
});

test('owners\' choice (18 Dec 2026): on price only fuel choices; a labour step comes at its tech unlock, and only when it pays', () => {
  const sim = createSim({ tables, seed: 'pmg3', startYear: 1836 }), w = sim.world, b = farmOf(sim), bd = w.buildings[b];
  const n = w.states.nation[bd.state];
  KNOW_ALL(w);
  w.nations.econ[n] = ECON.MARKET;
  bd.ownerType = HOLDER.OWNERS;
  w.week = 20;   // past every building's first switch window (nextSwitchWeek: weeks 0 to 8)
  const ctx = ctxOf(sim);
  const cands = () => investment.switchCandidates(ctx, n, -Infinity).filter((c) => c.b === b);
  const nProf = tables.professions.rows.length, fh = tables.professions.index.get('farmhands');
  const wageNow = w.labour.wage[bd.state * nProf + fh], start = bd.method;
  for (const k of [1, 6]) {   // even with labour six times dearer, price alone never moves a ladder step
    w.labour.wage[bd.state * nProf + fh] = wageNow * k;
    for (const c of cands()) {
      assert.equal(gateFailures(tables, partsOf(tables, c.alt.id)).length, 0, `${c.alt.id} is gate-legal`);
      assert.ok(fuelSwitch(tables, bd.method, c.alt.id), `x${k} wage: ${bd.method} -> ${c.alt.id} is only a fuel choice`);
    }
  }
  // the labour steps' techs are learned: the owners decide once, at this week's wage
  const learned = new Set(stepsOf(tables, 'farm', 'labour').flatMap((r) => r.needs ?? []));
  const ids = unlockOptions(ctx, n, b, learned);
  assert.ok(ids.some((id) => /labour\.[1-3]/.test(id)), 'the unlock offers labour-saving mixes');
  w.labour.wage[bd.state * nProf + fh] = wageNow;
  assert.equal(investment.upgradeOnUnlock(ctx, n, b, ids), null, 'at today\'s wage labour saving does not pay: the farm keeps its method');
  assert.equal(bd.method, start);
  w.labour.wage[bd.state * nProf + fh] = wageNow * 6;
  const hi = investment.upgradeOnUnlock(ctx, n, b, ids);
  w.labour.wage[bd.state * nProf + fh] = wageNow;
  assert.ok(/labour\.[1-3]/.test(hi ?? ''), `dear labour: the unlock moves it to a labour-saving mix (${hi})`);
  assert.equal(bd.method, hi);
  bd.playerMethod = true; bd.method = start;
  assert.equal(investment.upgradeOnUnlock(ctx, n, b, ids), null, 'a method the player set is never moved by the owners');
});

test('fuel choices: only two techniques both marked fuel; any other step is a ladder step', () => {
  // steelworks keeps only the V3 steel methods since 18 Dec 2026: its old coke and hot-blast ids are aliases of the charcoal forge, so no fuel choice is left there
  assert.equal(fuelSwitch(tables, 'steelworks.charcoal_forge', 'steelworks.coke_furnace_and_puddling'), false, 'an alias of the same row');
  assert.equal(fuelSwitch(tables, 'powerstation.coal_dynamos', 'powerstation.water_turbines_river_sites'), true);
  assert.equal(fuelSwitch(tables, 'steelworks.charcoal_forge', 'steelworks.bessemer_process'), false, 'a ladder technique');
  const t = 'textile.' + tables.methods.rows.find((r) => r.building === 'textile' && r.order === 1).id.split('.')[1];
  const l1 = stepsOf(tables, 'textile', 'labour').find((r) => r.step === 1).id;
  assert.equal(fuelSwitch(tables, t, `${t}+${l1}`), false, 'a labour step');
  assert.equal(fuelSwitch(tables, t, `${t}+textile.power.steam`), false, 'a retired power step is no change at all');
  assert.equal(fuelSwitch(tables, `${t}+textile.power.water`, `${t}+textile.power.steam`), false, 'old power ids are no fuel choice any more');
  assert.equal(tables.methods.rows.filter((m) => m.fuel).every((m) => ['brickworks', 'steelworks', 'powerstation'].includes(m.building)), true, 'fuel is flagged on techniques only');
  assert.equal(fuelSwitch(tables, t, t), false, 'no change');
});

// ---- the tech tree (TECH-REWORK s.4): techs unlock things, never add %
const techRows = tables.techs.rows;
test('every tech unlocks something concrete (a method, building, law step, budget instrument, map project or order); none carries a % or a cost modifier', () => {
  const kinds = new Set(['method', 'building', 'law', 'budget', 'project', 'order']);
  // known exceptions (18 Dec 2026, rebalance on Victoria 3): their Victoria 3 counterparts gate no method, building or law we model, and a tech gets no invented unlock
  const NOTHING_YET = new Set(['P-10', 'P-17', 'P-22', 'P-25', 'P-26', 'P-28', 'P-36', 'P-38', 'T-04', 'T-11', 'T-18']);
  for (const t of techRows) {
    if (t.tier === 'retired') continue;   // kept only so saves load (P-35, 18 Dec 2026)
    if (NOTHING_YET.has(t.id)) { assert.ok(!t.grants?.length, `${t.id} now unlocks something: take it off the exceptions list`); continue; }
    assert.ok(Array.isArray(t.grants) && t.grants.length >= 1, `${t.id} ${t.name} unlocks nothing`);
    for (const g of t.grants) assert.ok(kinds.has(g.kind) && g.id && g.name, `${t.id}: grant ${JSON.stringify(g)}`);
    assert.ok(!('modifiers' in t), `${t.id}: no cost modifiers`);
    assert.doesNotMatch(t.unlocks, /\d\s?%|\u00d7\s?\d|\bhalved\b|\bdoubles?\b/, `${t.id}: the card names things, not percentages: ${t.unlocks}`);
  }
  // the grants are what the tables say: every method, step, building and law that names a tech is in that tech's grants
  const has = (t, id) => techRows[tables.techs.index.get(t)].grants.some((g) => g.id === id);
  for (const m of tables.methods.rows) for (const t of m.needs ?? []) assert.ok(has(t, m.id), `${t} grants ${m.id}`);
  for (const m of tables.methodsteps.rows) if (m.group !== 'alias') for (const t of m.needs ?? []) assert.ok(has(t, m.id), `${t} grants ${m.id}`);
  for (const b of tables.buildings.rows) for (const t of b.unlockTechs ?? []) assert.ok(has(t, b.id), `${t} grants ${b.id}`);
  // every needs id exists and the tree is acyclic by decade
  for (const t of techRows) for (const n of t.needs) { const p = techRows[tables.techs.index.get(n)]; assert.ok(p, `${t.id} needs ${n}`); assert.ok(p.decade <= t.decade, `${t.id} needs ${n} from a later decade`); }
});

test('labour steps hang on Works-branch techs: one tech per step per family, the construction power steps on the Power strand; the six late methods have a tech', () => {
  const T = (id) => techRows[tables.techs.index.get(id)];
  const famOf = { farm: ['farm', 'potfarm', 'stock'], plantations: ['cottonp', 'sugarp', 'tobaccop', 'teap', 'coffeep', 'silkp', 'spicep', 'vineyard', 'rubberp'], mines: ['coalmine', 'ironmine', 'goldmine', 'silvermine', 'sulfurpit', 'coppermine', 'derrick', 'timbercamp'],
    textile: ['textile', 'woolmill', 'garment'], metal: ['steelworks', 'toolworks', 'machineworks', 'electrical', 'motorworks', 'shipyard', 'chemworks', 'explosives', 'papermill', 'refinery', 'glasshouse', 'pottery', 'furniture', 'cementworks'], food: ['brewery', 'cannery', 'fishery'] };
  const seen = new Map();
  for (const [fam, types] of Object.entries(famOf)) {
    for (let n = 1; n <= 3; n++) {
      const techs = new Set(types.map((ty) => stepsOf(tables, ty, 'labour')[n].needs.join(',')));
      assert.equal(techs.size, 1, `${fam} labour ${n}: one tech for the whole family (${[...techs]})`);
      const id = [...techs][0];
      assert.equal(T(id).branch, 'P', `${id} is a Works-branch tech`);
      assert.ok(!seen.has(id), `${id} serves ${fam} labour ${n} and ${seen.get(id)}`);
      seen.set(id, `${fam} labour ${n}`);
    }
  }
  assert.equal(labourTypes.length, Object.values(famOf).flat().length, 'every building with labour steps is in a family');
  for (const type of labourTypes) assert.equal(stepsOf(tables, type, 'power').length, 0, `${type}: no power steps`);
  assert.ok(stepsOf(tables, 'construction', 'power').some((st) => st.step > 0 && st.needs.length), 'the construction power steps keep their techs');
  for (const [id, tech] of [['tobaccop.flue_curing', 'P-41'], ['garment.sewing_machines', 'P-45'], ['explosives.ammonia_soda', 'P-15'], ['powerstation.steam_turbines', 'P-62'], ['cementworks.rotary_kilns', 'P-16'], ['motorworks.coach_built_motorcars', 'P-05']]) {
    const m = tables.methods.rows[tables.methods.index.get(id)];
    assert.ok(m, id);
    assert.equal(m.openTech, false, `${id} is not "no tech yet"`);
    assert.ok(m.needs.includes(tech), `${id} needs ${tech}`);
  }
});

test('no row has gates: nothing is gated by another group, so a technique or step is open once its tech is known', () => {
  for (const r of [...tables.methods.rows, ...tables.methodsteps.rows]) assert.ok(!r.gates?.length, `${r.id}: no gates`);
  for (const type of new Set(tables.methods.rows.map((m) => m.building))) for (const p of legalMixes(tables, type)) assert.equal(gateFailures(tables, p).length, 0, type);
  assert.equal(gateFailures(tables, partsOf(tables, 'farm.open_fields+farm.labour.3')).length, 0);
});

test('the river gate: water turbines run only in a state with a river (command, owners and building page); no power step has a river rule any more', () => {
  const water = 'powerstation.water_turbines_river_sites';
  assert.equal(needsRiver(tables, water), true);
  assert.equal(needsRiver(tables, 'powerstation.coal_dynamos'), false);
  assert.equal(needsRiver(tables, 'textile.water_frames_and_hand_looms+textile.power.water'), false, 'the old water wheel step is gone with the group');
  for (const r of tables.methodsteps.rows) assert.ok(!r.river || r.building === 'construction', `${r.id}: only technique rows are flagged river`);
  assert.deepEqual(tables.methods.rows.filter((m) => m.river).map((m) => m.id), [water]);
  const sim = createSim({ tables, seed: 'riv', startYear: 1836 }), w = sim.world;
  const dry = tables.states.rows.findIndex((r) => !r.river), wet = tables.states.rows.findIndex((r) => r.river);
  assert.ok(dry >= 0 && wet >= 0 && hasRiver(tables, wet) && !hasRiver(tables, dry));
  KNOW_ALL(w);
  assert.equal(mixLock(w, tables, 0, water, wet), null);
  assert.equal(mixLock(w, tables, 0, water, dry).code, 'river');
  assert.equal(mixLock(w, tables, 0, water, dry).text, 'needs a river in the state');
  assert.equal(mixLock(w, tables, 0, water, dry).group, 'technique');
  assert.equal(mixLock(w, tables, 0, water), null, 'no state given: the tech checks only');
  // the command: a power station of the player's nation, in a dry state and then in a wet one
  const n = w.states.nation[dry], nation = tables.nations.rows[n].id;
  w.nations.econ[n] = ECON.PLANNED; w.nations.treasury[n] = 1e9;
  const ctx = ctxOf(sim), rej = () => ctx.alerts.filter((a) => a.kind === 'command-rejected').map((a) => a.code);
  const ps = makeBuilding(tables, { id: 'ps-river-test', type: 'powerstation', state: dry, capacity: 1, method: 'powerstation.coal_dynamos' });
  ps.ownerType = HOLDER.TREASURY;
  w.buildings.push(ps);
  COMMANDS.set_method(ctx, { kind: 'set_method', nation, args: { building: ps.id, method: water } });
  assert.deepEqual(rej(), ['no_river'], 'no river: rejected');
  assert.equal(ps.method, 'powerstation.coal_dynamos');
  ps.state = wet;
  const n2 = w.states.nation[wet]; w.nations.econ[n2] = ECON.PLANNED; w.nations.treasury[n2] = 1e9;
  COMMANDS.set_method(ctx, { kind: 'set_method', nation: tables.nations.rows[n2].id, args: { building: ps.id, method: water } });
  assert.deepEqual(rej(), ['no_river'], 'a river state may switch to water (nothing more rejected)');
  w.buildings.pop();
});

test('the cottage secondary of the plots exists and spins wool into cloth', () => {
  const r = tables.methodsteps.rows[tables.methodsteps.index.get('plots.secondary.cottage_spinning')];
  assert.equal(r.group, 'secondary');
  assert.deepEqual(r.delta.outputs.map((o) => o.good), ['cloth']);
  assert.deepEqual(r.delta.inputs.map((o) => o.good), ['wool']);
});

test('owners leave alone a building whose method the player set (Raymond 17 Dec 2026, as in Victoria 3)', () => {
  // Owners switch only on a fuel choice (two techniques both marked fuel). Since the V3 steel methods (18 Dec 2026) no private building
  // has one in the real tables (steelworks has one fuel row, powerstation is public), so the pin is tested on a copy of the tables
  // with a second fuel-marked steelworks technique (the Bessemer row, a better one than the charcoal forge).
  const bess = tables.methods.rows[tables.methods.index.get('steelworks.bessemer_process')];
  const rows = [...tables.methods.rows, { ...bess, id: 'steelworks.fuel_test', needs: [], fuel: true, order: 99 }];
  const t2 = { ...tables, methods: { ...tables.methods, rows, index: new Map(rows.map((r, i) => [r.id, i])) } };
  const sim = createSim({ tables: t2, seed: 'pmg-pin', startYear: 1836 }), w = sim.world, ctx = ctxOf(sim);
  KNOW_ALL(w);
  for (let n = 0; n < w.nations.econ.length; n++) w.nations.econ[n] = ECON.MARKET;
  // a steelworks back on the charcoal forge (the start runs the best method known, so it has no switch of its own to make)
  for (const bd of w.buildings) if (bd.type === 'steelworks' && !bd.plot && bd.capacity > 0) bd.method = 'steelworks.charcoal_forge';
  let hit = null;
  for (let n = 0; n < w.nations.econ.length && !hit; n++) { const c = investment.switchCandidates(ctx, n, -Infinity)[0]; if (c) hit = { n, b: c.b }; }
  assert.ok(hit, 'some private building has a switch its owners would make');
  w.buildings[hit.b].playerMethod = true;
  assert.ok(!investment.switchCandidates(ctx, hit.n, -Infinity).some((c) => c.b === hit.b), 'the owners no longer switch it');
});

test('owners\' switch lock: 8 weeks give or take 4 per building, the first window spread over weeks 0 to 8 (no thundering herd, 17 Dec 2026)', () => {
  const after = new Set(), first = new Set();
  for (let b = 0; b < 500; b++) {
    const d = investment.nextSwitchWeek({ methodWeek: 30 }, b) - 30, f = investment.nextSwitchWeek({}, b);
    assert.ok(d >= 4 && d <= 12, `lock ${d} weeks`); assert.ok(f >= 0 && f <= 8, `first window week ${f}`);
    after.add(d); first.add(f);
  }
  assert.equal(after.size, 9, 'every lock length from 4 to 12 occurs'); assert.equal(first.size, 9, 'every first week from 0 to 8 occurs');
  assert.equal(investment.nextSwitchWeek({ methodWeek: 30 }, 7), investment.nextSwitchWeek({ methodWeek: 30 }, 7), 'fixed: a run replays the same');
});

// No machinery before the machine works: a method, a step or a building's bill asks
// for it only when one of its techs is the machine works' own tech or comes after it in the tree.
test('machinery is asked for only once the machine works can open', () => {
  const techs = new Map(tables.techs.rows.map((t) => [t.id, t]));
  const works = tables.buildings.rows.find((b) => b.id === 'machineworks');
  const after = (id, seen = new Set()) => works.unlockTechs.includes(id) || (techs.get(id).needs ?? []).some((n) => !seen.has(n) && (seen.add(n), after(n, seen)));
  const early = (r) => !(r.needs ?? []).some((id) => after(id));
  const uses = (list) => (list ?? []).some((x) => x.good === 'machinery');
  const bad = [];
  for (const b of tables.buildings.rows) if ((uses(b.build?.materials) || uses(b.build?.fullBill)) && early({ needs: b.unlockTechs })) bad.push(`${b.id} build`);
  for (const r of tables.methods.rows) if (early(r) && uses(r.inputs)) bad.push(r.id);
  for (const r of tables.methodsteps.rows) if (early(r) && (uses(r.delta?.inputs) || uses(r.equipment))) bad.push(r.id);
  assert.deepEqual(bad, []);
});
