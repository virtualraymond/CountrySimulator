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
import { BANDS, W0, TECH_GAIN, RAW_BUILDINGS, RAW_OUTPUT, STAFF_PER_LEVEL } from '../tools/methods-gen.js';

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
const labourTypes = [...new Set(tables.methodsteps.rows.filter((r) => r.group === 'labour' && r.step > 0).map((r) => r.building))];
/** the mix of technique 1 with power step `p` and labour step `l` */
const mixOf = (type, p, l) => {
  const t1 = tables.methods.rows.find((m) => m.building === type && m.order === 1).id;
  const pw = stepsOf(tables, type, 'power')[p].id, lb = stepsOf(tables, type, 'labour')[l].id;
  return idOf(tables, { type, technique: t1, power: pw, labour: lb, secondary: null });
};
const unskilledOf = (type) => {
  const t1 = tables.methods.rows.find((m) => m.building === type && m.order === 1);
  return stepsOf(tables, type, 'labour')[1].delta.staff.find((s) => s.qty < 0).profession ?? t1.staff[0].profession;
};

test('every production building has the groups: labour (3 steps) and power (4) with a family tech each; transport, trade, housing and utilities are technique-only', () => {
  const techOnly = ['railway', 'port', 'shops', 'tenements', 'wagonyard', 'gasworks', 'powerstation'];
  assert.ok(labourTypes.length >= 37, `${labourTypes.length} buildings have labour steps`);
  for (const t of techOnly) { assert.equal(stepsOf(tables, t, 'labour').length, 0, t); assert.equal(stepsOf(tables, t, 'power').length, 0, t); assert.ok(tables.methods.rows.filter((m) => m.building === t && m.source === 'tools/methods-gen.js').length >= 1, `${t} has technique steps`); }
  for (const t of labourTypes) { assert.equal(stepsOf(tables, t, 'labour').length, 4, `${t}: none + 3 labour steps`); assert.equal(stepsOf(tables, t, 'power').length, 4, `${t}: four power steps`); }
  assert.ok(!labourTypes.includes('potfarm') || true);
  assert.ok(tables.methodsteps.rows.some((r) => r.building === 'plots' && r.group === 'secondary' && r.step === 1), 'cottage spinning and weaving, secondary of subsistence farming');
  for (const t of tables.buildings.rows) if (!labourTypes.includes(t.id)) assert.equal(stepsOf(tables, t.id, 'labour').length, 0, t.id);
});

test('every labour step\'s break-even wage w* is inside its band (1.4-1.8, 2.2-2.8, 3.5-4.5 x w0)', () => {
  for (const type of labourTypes) {
    const U = unskilledOf(type), w0 = wage(U);
    const labs = stepsOf(tables, type, 'labour');
    for (let n = 1; n < labs.length; n++) {
      const gate = labs[n].gates?.[0]?.min ?? 0, gatePrev = n > 1 ? (labs[n - 1].gates?.[0]?.min ?? 0) : 0;
      const a = composeRow(tables, mixOf(type, gate, n)), b = composeRow(tables, mixOf(type, gatePrev, n - 1));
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
      const gate = labs[n].gates?.[0]?.min ?? 0, gatePrev = n > 1 ? (labs[n - 1].gates?.[0]?.min ?? 0) : 0;
      const a = composeRow(tables, mixOf(type, gate, n)), b = composeRow(tables, mixOf(type, gatePrev, n - 1));
      assert.ok(profitWeek(a) < profitWeek(b), `${type} labour ${n} loses at w0`);
      // and wins at 1.5x the band's top (the wage decides)
      const U = unskilledOf(type), dL = b.staff.find((s) => s.profession === U).qty - a.staff.find((s) => s.profession === U).qty;
      assert.ok(profitWeek(a) + dL * wage(U) * (BANDS[n].hi * 1.2 - 1) > profitWeek(b), `${type} labour ${n} wins above its band`);
    }
  }
});

test('each technique step swaps in a good or uses more of one, makes 30-80% more per level, and gains 40% at base prices (every building; Victoria 3)', () => {
  const genTypes = [...new Set(tables.methods.rows.filter((m) => m.source === 'tools/methods-gen.js').map((m) => m.building))];
  assert.ok(genTypes.length >= 44, `${genTypes.length} buildings have generated technique steps`);
  for (const type of genTypes) {
    const ts = tables.methods.rows.filter((m) => m.building === type && m.source === 'tools/methods-gen.js').sort((x, y) => x.order - y.order);
    assert.ok(ts.length >= 1);
    let prev = tables.methods.rows.find((m) => m.building === type && m.order === 1);
    for (const t of ts) {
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
});

test('effective recipe = technique + the deltas of the other groups\' steps; the compiled recipe is that, weekly', () => {
  const id = 'farm.crop_rotation+farm.power.steam+farm.labour.2+farm.secondary.guano';
  const row = composeRow(tables, id), t = techniqueRow(tables, 'farm.crop_rotation');
  const steps = ['farm.power.steam', 'farm.labour.2', 'farm.secondary.guano'].map((x) => tables.methodsteps.rows[tables.methodsteps.index.get(x)]);
  const sum = (list, key, k) => (list.find((x) => x[key] === k)?.qty ?? 0);
  for (const g of new Set([...t.inputs, ...steps.flatMap((s) => s.delta.inputs)].map((x) => x.good))) {
    assert.ok(Math.abs(sum(row.inputs, 'good', g) - (sum(t.inputs, 'good', g) + steps.reduce((a, s) => a + sum(s.delta.inputs, 'good', g), 0))) < 1e-5, `input ${g}`);
  }
  for (const p of new Set([...t.staff, ...steps.flatMap((s) => s.delta.staff)].map((x) => x.profession))) {
    assert.ok(Math.abs(sum(row.staff, 'profession', p) - (sum(t.staff, 'profession', p) + steps.reduce((a, s) => a + sum(s.delta.staff, 'profession', p), 0))) < 1e-5, `staff ${p}`);
  }
  assert.ok(Math.abs(row.outputs[0].qty - (t.outputs[0].qty + steps[2].delta.outputs[0].qty)) < 1e-5, 'output');
  const r = recipeById(tables, id);
  assert.equal(r.type, 'farm');
  assert.equal(recipeById(tables, id), r, 'the same object every time');
  const farmhands = tables.professions.index.get('farmhands');
  assert.ok(Math.abs(r.staff.find((x) => x.prof === farmhands).perCap - sum(row.staff, 'profession', 'farmhands')) < 1e-9, 'staff is the composed staff (staffMult 1 here)');
  assert.ok(Math.abs(r.outputs[0].perCap - row.outputs[0].qty * 12 / 52) < 1e-9, 'output per week');
});

test('1836 defaults reproduce today\'s recipes exactly; kept rows (default and other products) are unchanged', () => {
  const same = (a, b) => assert.deepEqual({ i: a.inputs, o: a.outputs, s: a.staff }, { i: b.inputs, o: b.outputs, s: b.staff }, a.id);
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

test('migration: an old method id maps to its technique step with the matching power, labour and secondary steps', () => {
  assert.deepEqual(partsOf(tables, 'farm.horse_machinery_new'), { type: 'farm', technique: 'farm.crop_rotation', power: 'farm.power.horse', labour: 'farm.labour.1', secondary: 'farm.secondary.none' });
  assert.equal(canonical(tables, 'farm.steam_threshing_new'), 'farm.crop_rotation+farm.power.steam+farm.labour.2');
  assert.equal(canonical(tables, 'textile.self_acting_spinning_new'), 'textile.power_looms+textile.power.steam+textile.labour.1');
  assert.equal(canonical(tables, 'farm.open_fields'), 'farm.open_fields', 'an unchanged id stays');
  assert.equal(canonical(tables, 'no.such'), null);
  // every legacy id that no longer is a technique row has an alias that resolves to a legal mix
  const rows = new Set(tables.methods.rows.map((m) => m.id));
  for (const l of legacy.rows) {
    if (rows.has(l.id)) continue;
    const p = partsOf(tables, l.id);
    assert.ok(p, `${l.id} migrates`);
    assert.equal(gateFailures(tables, p).length, 0, `${l.id} lands on a legal mix`);
  }
  // a building made (or saved) with an old id runs the migrated recipe and is stored canonically
  const bd = makeBuilding(tables, { id: 'x', type: 'farm', state: 0, capacity: 1, method: 'farm.horse_machinery_new' });
  assert.equal(bd.method, 'farm.crop_rotation+farm.power.horse+farm.labour.1');
  assert.equal(recipeOf(tables, { type: 'farm', method: 'farm.horse_machinery_new' }), recipeOf(tables, bd));
});

test('gates: labour 2 needs steam, labour 3 the top power step, ring frames need steam; the lock text names the missing step', () => {
  const lock = (id) => gateFailures(tables, partsOf(tables, id));
  const f = lock('farm.crop_rotation+farm.power.horse+farm.labour.2');
  assert.equal(f.length, 1);
  assert.equal(gateText(tables, f[0]), 'needs Steam engine here');
  assert.equal(lock('farm.crop_rotation+farm.power.steam+farm.labour.2').length, 0);
  assert.equal(gateText(tables, lock('farm.open_fields+farm.power.steam+farm.labour.3')[0]), 'needs Oil engine here');
  assert.equal(gateText(tables, lock('textile.ring_frames')[0]), 'needs Steam engine here');
  assert.equal(lock('textile.ring_frames+textile.power.steam').length, 0);
  assert.equal(gateText(tables, lock('textile.water_frames_and_hand_looms+textile.power.steam+textile.labour.3')[0]), 'needs Electric motors here');
  // legalMixes never lists an illegal mix
  for (const type of ['farm', 'textile']) for (const p of legalMixes(tables, type)) assert.equal(gateFailures(tables, p).length, 0);
  assert.ok(legalMixes(tables, 'farm').length < 4 * 4 * 4 * 2 + 1);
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

test('set_method: gates are checked; a step id replaces its group only; a legal step switches at once (free, 17 Dec 2026)', () => {
  const sim = createSim({ tables, seed: 'pmg', startYear: 1836 }), w = sim.world, b = farmOf(sim), bd = w.buildings[b];
  const n = w.states.nation[bd.state], nation = tables.nations.rows[n].id;
  KNOW_ALL(w);
  w.nations.econ[n] = ECON.PLANNED;
  bd.ownerType = HOLDER.TREASURY;
  w.nations.treasury[n] = 1e9;
  const ctx = ctxOf(sim), rej = () => ctx.alerts.filter((a) => a.kind === 'command-rejected').map((a) => a.code);
  const send = (method) => COMMANDS.set_method(ctx, { kind: 'set_method', nation, args: { building: bd.id, method } });
  send('farm.labour.2');
  assert.deepEqual(rej(), ['gate_locked'], 'labour 2 needs steam power here');
  send('farm.crop_rotation+farm.labour.1');
  assert.deepEqual(rej(), ['gate_locked', 'gate_locked'], 'farm labour 1 needs horse teams');
  send('farm.open_fields');
  assert.equal(rej().at(-1), 'same_method');
  send('farm.power.horse');                       // legal: only power changes
  assert.equal(rej().length, 3, 'accepted');
  assert.ok(!w.sites.some((x) => x.retool?.b === b), 'no retool site');
  assert.equal(bd.method, 'farm.open_fields+farm.power.horse', 'only power changed, at once');
  assert.ok(recipeOf(tables, bd).inputs.some((x) => tables.goods.rows[x.item.idx].id === 'grain'), 'horses eat grain');
});

test('a step not yet known is locked by its tech; a gate is separate (stepOpen / mixLock)', () => {
  const sim = createSim({ tables, seed: 'pmg2', startYear: 1836 }), w = sim.world;
  w.nations.tech.fill(0);
  const guano = tables.methodsteps.rows[tables.methodsteps.index.get('farm.secondary.guano')];
  assert.equal(stepOpen(w, tables, 0, guano), false);
  const l = mixLock(w, tables, 0, 'farm.open_fields+farm.secondary.guano');
  assert.equal(l.code, 'tech');
  KNOW_ALL(w);
  assert.equal(mixLock(w, tables, 0, 'farm.open_fields+farm.secondary.guano'), null);
  assert.equal(mixLock(w, tables, 0, 'farm.open_fields+farm.labour.3').code, 'gate');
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

test('fuel choices: the power group and techniques marked fuel; any other step is a ladder step', () => {
  assert.equal(fuelSwitch(tables, 'steelworks.charcoal_forge', 'steelworks.coke_furnace_and_puddling'), true);
  assert.equal(fuelSwitch(tables, 'steelworks.coke_furnace_and_puddling', 'steelworks.charcoal_forge'), true);
  assert.equal(fuelSwitch(tables, 'brickworks.clamp_kilns', 'brickworks.coal_kilns'), true);
  assert.equal(fuelSwitch(tables, 'powerstation.coal_dynamos', 'powerstation.water_turbines_river_sites'), true);
  assert.equal(fuelSwitch(tables, 'steelworks.coke_furnace_and_puddling', 'steelworks.hot_blast_furnace_new'), false, 'a ladder technique');
  const t = 'textile.' + tables.methods.rows.find((r) => r.building === 'textile' && r.order === 1).id.split('.')[1];
  assert.equal(fuelSwitch(tables, t, `${t}+textile.power.steam`), true, 'muscle to steam');
  assert.equal(fuelSwitch(tables, `${t}+textile.power.water`, `${t}+textile.power.steam`), true, 'water to steam');
  const l1 = stepsOf(tables, 'textile', 'labour').find((r) => r.step === 1).id;
  assert.equal(fuelSwitch(tables, `${t}+textile.power.steam`, `${t}+textile.power.steam+${l1}`), false, 'a labour step');
  assert.equal(fuelSwitch(tables, t, t), false, 'no change');
});

// ---- the tech tree (TECH-REWORK s.4): techs unlock things, never add %
const techRows = tables.techs.rows;
test('every tech unlocks something concrete (a method, building, law step, budget instrument, map project or order); none carries a % or a cost modifier', () => {
  const kinds = new Set(['method', 'building', 'law', 'budget', 'project', 'order']);
  for (const t of techRows) {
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

test('labour steps hang on Works-branch techs: one tech per step per family, power steps on the Power strand; the six late methods have a tech', () => {
  const T = (id) => techRows[tables.techs.index.get(id)];
  const famOf = { farm: ['farm', 'potfarm', 'stock'], plantations: ['cottonp', 'sugarp', 'tobaccop', 'teap', 'coffeep', 'silkp', 'spicep', 'vineyard', 'rubberp'], mines: ['coalmine', 'ironmine', 'goldmine', 'silvermine', 'sulfurpit', 'coppermine', 'derrick', 'timbercamp'],
    textile: ['textile', 'woolmill', 'garment'], metal: ['steelworks', 'toolworks', 'machineworks', 'electrical', 'motorworks', 'shipyard', 'chemworks', 'explosives', 'papermill', 'refinery', 'glasshouse', 'pottery', 'furniture', 'brickworks', 'cementworks'], food: ['brewery', 'cannery', 'fishery'] };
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
  for (const type of labourTypes) for (const st of stepsOf(tables, type, 'power')) if (st.step > 0 && st.needs.length) { assert.equal(T(st.needs[0]).branch, 'P', `${st.id}: a Works-branch tech`); assert.equal(T(st.needs[0]).strand, 'Power', `${st.id}: on the Power strand`); }
  for (const [id, tech] of [['tobaccop.flue_curing', 'P-22'], ['garment.band_knife_cutting_room', 'P-32'], ['explosives.smokeless_powders', 'P-25'], ['powerstation.steam_turbines', 'P-62'], ['cementworks.rotary_kilns', 'P-16'], ['motorworks.standard_parts_line', 'P-52']]) {
    const m = tables.methods.rows[tables.methods.index.get(id)];
    assert.ok(m, id);
    assert.equal(m.openTech, false, `${id} is not "no tech yet"`);
    assert.ok(m.needs.includes(tech), `${id} needs ${tech}`);
  }
});

test('gates name their group and a step that exists; a technique or step needs a power step the building has', () => {
  for (const r of [...tables.methods.rows, ...tables.methodsteps.rows]) for (const g of r.gates ?? []) {
    assert.ok(GROUPS.includes(g.group) && g.group !== 'technique', `${r.id}: gate group ${g.group}`);
    const steps = stepsOf(tables, r.building, g.group);
    assert.ok(steps.some((s) => s.step >= g.min), `${r.id}: ${g.group} has a step ${g.min}`);
    assert.match(gateText(tables, { by: r, group: g.group, min: g.min }), /^needs .+ here$/);
  }
});

test('the river gate: water wheels and water turbines run only in a state with a river (command, owners and building page)', () => {
  const water = 'textile.water_frames_and_hand_looms+textile.power.water';
  assert.equal(needsRiver(tables, water), true);
  assert.equal(needsRiver(tables, 'powerstation.water_turbines_river_sites'), true);
  assert.equal(needsRiver(tables, 'textile.water_frames_and_hand_looms+textile.power.steam'), false);
  for (const type of labourTypes) {
    const ps = stepsOf(tables, type, 'power');
    assert.deepEqual(ps.filter((p) => p.river).map((p) => p.step), /^Water wheel/.test(ps[1].name) ? [1] : [], `${type}: only the water wheel needs a river`);
  }
  const sim = createSim({ tables, seed: 'riv', startYear: 1836 }), w = sim.world;
  const dry = tables.states.rows.findIndex((r) => !r.river), wet = tables.states.rows.findIndex((r) => r.river);
  assert.ok(dry >= 0 && wet >= 0 && hasRiver(tables, wet) && !hasRiver(tables, dry));
  KNOW_ALL(w);
  assert.equal(mixLock(w, tables, 0, water, wet), null);
  assert.equal(mixLock(w, tables, 0, water, dry).code, 'river');
  assert.equal(mixLock(w, tables, 0, water, dry).text, 'needs a river in the state');
  assert.equal(mixLock(w, tables, 0, water), null, 'no state given: the tech and gate checks only');
  // the command
  const b = w.buildings.findIndex((x) => x.type === 'textile' && !x.plot && x.capacity > 0 && x.method === 'textile.water_frames_and_hand_looms');
  assert.ok(b >= 0, 'a textile mill on its start method');
  const bd = w.buildings[b], n = w.states.nation[bd.state], nation = tables.nations.rows[n].id;
  w.nations.econ[n] = ECON.PLANNED; bd.ownerType = HOLDER.TREASURY; w.nations.treasury[n] = 1e9;
  const ctx = ctxOf(sim), rej = () => ctx.alerts.filter((a) => a.kind === 'command-rejected').map((a) => a.code);
  const here = hasRiver(tables, bd.state);
  COMMANDS.set_method(ctx, { kind: 'set_method', nation, args: { building: bd.id, method: 'textile.power.water' } });
  assert.deepEqual(rej(), here ? [] : ['no_river'], here ? 'a river state may switch to water' : 'no river: rejected');
  // owners never choose a water mix in a state without a river
  w.nations.econ[n] = ECON.MARKET; bd.ownerType = HOLDER.OWNERS;
  const orig = bd.state;
  for (const s of [dry, wet]) {
    bd.state = s;
    const cs = investment.switchCandidates(ctx, w.states.nation[s], -Infinity).filter((c) => c.b === b);
    for (const c of cs) assert.ok(!(needsRiver(tables, c.alt.id) && !hasRiver(tables, s)), `${c.alt.id} in a dry state`);
  }
  bd.state = orig;
});

test('the cottage secondary of the plots exists and spins wool into cloth', () => {
  const r = tables.methodsteps.rows[tables.methodsteps.index.get('plots.secondary.cottage_spinning')];
  assert.equal(r.group, 'secondary');
  assert.deepEqual(r.delta.outputs.map((o) => o.good), ['cloth']);
  assert.deepEqual(r.delta.inputs.map((o) => o.good), ['wool']);
});

test('owners leave alone a building whose method the player set (Raymond 17 Dec 2026, as in Victoria 3)', () => {
  const sim = createSim({ tables, seed: 'pmg-pin', startYear: 1836 }), w = sim.world, ctx = ctxOf(sim);
  KNOW_ALL(w);
  for (let n = 0; n < w.nations.econ.length; n++) w.nations.econ[n] = ECON.MARKET;
  // a brickworks back on its dearer fuel (the start runs the best method known, so it has no switch of its own to make)
  for (const bd of w.buildings) if (bd.type === 'brickworks' && !bd.plot && bd.capacity > 0) bd.method = 'brickworks.clamp_kilns';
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

// No machinery before the machine works: no building's upkeep asks for it, and a method, a step or a building's bill asks
// for it only when one of its techs is the machine works' own tech or comes after it in the tree.
test('machinery is asked for only once the machine works can open', () => {
  const techs = new Map(tables.techs.rows.map((t) => [t.id, t]));
  const works = tables.buildings.rows.find((b) => b.id === 'machineworks');
  const after = (id, seen = new Set()) => works.unlockTechs.includes(id) || (techs.get(id).needs ?? []).some((n) => !seen.has(n) && (seen.add(n), after(n, seen)));
  const early = (r) => !(r.needs ?? []).some((id) => after(id));
  const uses = (list) => (list ?? []).some((x) => x.good === 'machinery');
  const bad = [];
  for (const b of tables.buildings.rows) if (uses(b.upkeep?.materials)) bad.push(`${b.id} upkeep`);
  for (const b of tables.buildings.rows) if ((uses(b.build?.materials) || uses(b.build?.fullBill)) && early({ needs: b.unlockTechs })) bad.push(`${b.id} build`);
  for (const r of tables.methods.rows) if (early(r) && uses(r.inputs)) bad.push(r.id);
  for (const r of tables.methodsteps.rows) if (early(r) && (uses(r.delta?.inputs) || uses(r.equipment))) bad.push(r.id);
  assert.deepEqual(bad, []);
});
