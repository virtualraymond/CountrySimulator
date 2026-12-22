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
import { partsOf, idOf, composeRow, legalMixes, gateFailures, gateText, canonical, stepsOf, techniqueRow, needsRiver, hasRiver, GROUPS, fuelSwitch, priceSwitch } from '../core/pm.js';
import { unlockOptions } from '../core/research/automethods.js';

const SRC = [new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)];
const { tables } = await loadTables(SRC);
const legacy = JSON.parse(fs.readFileSync(new URL('../tools/methods-legacy.json', import.meta.url), 'utf8'));
test('effective recipe = technique + the deltas of the other groups\' steps (an automation option carries its own inputs); the compiled recipe is that, weekly', () => {
  const id = 'cannery.bakery+cannery.automation.automated_bakery+cannery.secondary.cannery';
  const row = composeRow(tables, id), t = techniqueRow(tables, 'cannery.bakery');
  const steps = ['cannery.automation.automated_bakery', 'cannery.secondary.cannery'].map((x) => tables.methodsteps.rows[tables.methodsteps.index.get(x)]);
  const sum = (list, key, k) => (list.find((x) => x[key] === k)?.qty ?? 0);
  for (const g of new Set([...t.inputs, ...steps.flatMap((s) => s.delta.inputs)].map((x) => x.good))) {
    assert.ok(Math.abs(sum(row.inputs, 'good', g) - (sum(t.inputs, 'good', g) + steps.reduce((a, s) => a + sum(s.delta.inputs, 'good', g), 0))) < 1e-5, `input ${g}`);
  }
  for (const p of new Set([...t.staff, ...steps.flatMap((s) => s.delta.staff)].map((x) => x.profession))) {
    assert.ok(Math.abs(sum(row.staff, 'profession', p) - (sum(t.staff, 'profession', p) + steps.reduce((a, s) => a + sum(s.delta.staff, 'profession', p), 0))) < 1e-5, `staff ${p}`);
  }
  assert.ok(Math.abs(row.outputs[0].qty - (t.outputs[0].qty + steps[1].delta.outputs[0].qty)) < 1e-5, 'output');
  assert.ok(sum(row.inputs, 'good', 'electricity') >= steps[0].delta.inputs.find((x) => x.good === 'electricity').qty - 1e-9, 'an automation option carries its own inputs');
  const r = recipeById(tables, id);
  assert.equal(r.type, 'cannery');
  assert.equal(recipeById(tables, id), r, 'the same object every time');
  const unsk = t.staff[0].profession, farmhands = tables.professions.index.get(unsk);
  assert.ok(Math.abs(r.staff.find((x) => x.prof === farmhands).perCap - sum(row.staff, 'profession', unsk)) < 1e-9, 'staff is the composed staff (staffMult 1 here)');
  assert.ok(Math.abs(r.outputs[0].perCap - row.outputs[0].qty * 12 / 52) < 1e-9, 'output per week');
});

test('migration: an old method id maps to its technique step with the matching labour and secondary steps; old power step ids are dropped', () => {
  assert.equal(partsOf(tables, 'farm.horse_machinery_new').technique, 'farm.crop_rotation');
  assert.deepEqual(partsOf(tables, 'farm.beet_rows_new').secondary, 'farm.secondary.sugar_beets', 'the beet method is the sugar beets step on simple farming');
  assert.equal(canonical(tables, 'farm.steam_threshing_new'), 'farm.crop_rotation');
  assert.equal(canonical(tables, 'garment.engine_workshop'), 'garment.sewing_machines');
  assert.equal(canonical(tables, 'farm.open_fields'), 'farm.open_fields', 'an unchanged id stays');
  assert.equal(canonical(tables, 'no.such'), null);
  // an old save's mix that names a retired power step resolves to the mix without it
  assert.equal(canonical(tables, 'farm.crop_rotation+farm.power.horse+farm.labour.1'), 'farm.crop_rotation', 'power and labour steps are retired rows');
  assert.equal(canonical(tables, 'cannery.bakery+cannery.power.steam+cannery.labour.2+cannery.secondary.cannery'), 'cannery.bakery+cannery.secondary.cannery');
  // manure, guano and superphosphate are not Victoria 3 methods: retired rows, and a mix naming one loads without it
  assert.equal(canonical(tables, 'farm.crop_rotation+farm.labour.2+farm.secondary.guano'), 'farm.crop_rotation');
  assert.equal(canonical(tables, 'garment.sewing_rooms+garment.power.water'), 'garment.sewing_rooms', 'a power step alone leaves the bare technique');
  assert.equal(partsOf(tables, 'farm.crop_rotation+farm.power.oil+farm.labour.3').power, undefined);
  // every legacy id that no longer is a technique row has an alias that resolves to a legal mix, and no alias names a power step
  const rows = new Set(tables.methods.rows.map((m) => m.id));
  for (const l of legacy.rows) {
    if (rows.has(l.id) || !tables.buildings.index.has(l.building)) continue;   // a removed building's old ids are gone with it
    const p = partsOf(tables, l.id);
    assert.ok(p, `${l.id} migrates`);
    assert.equal(gateFailures(tables, p).length, 0, `${l.id} lands on a legal mix`);
  }
  for (const r of tables.methodsteps.rows) if (r.group === 'alias') assert.ok(!r.parts.some((x) => /\.power\./.test(x)), `${r.id}: an alias names no power step`);
  // a building made (or saved) with an old id runs the migrated recipe and is stored canonically
  const bd = makeBuilding(tables, { id: 'x', type: 'farm', state: 0, capacity: 1, method: 'farm.horse_machinery_new' });
  assert.equal(bd.method, 'farm.crop_rotation');
  assert.equal(recipeOf(tables, { type: 'farm', method: 'farm.horse_machinery_new' }), recipeOf(tables, bd));
  const old = makeBuilding(tables, { id: 'y', type: 'farm', state: 0, capacity: 1, method: 'farm.crop_rotation+farm.power.horse+farm.labour.1' });
  assert.equal(old.method, 'farm.crop_rotation', 'a saved mix with a power or labour step loads without it');
});

test('no gates: an automation option brings its own fuel and machines; every mix is legal and open at once', () => {
  const all = [...tables.methods.rows, ...tables.methodsteps.rows];
  assert.equal(all.filter((r) => r.gates?.length).length, 0, 'no row carries a gate any more');
  const inOf = (id, good) => tables.methodsteps.rows[tables.methodsteps.index.get(id)].delta.inputs.find((x) => x.good === good)?.qty ?? 0;
  assert.ok(inOf('farm.harvesting_process.steam_powered_thresher_machines', 'coal') > 0, 'steam threshers burn coal');
  assert.ok(inOf('farm.harvesting_process.tractors', 'engines') > 0 && inOf('farm.harvesting_process.compression_ignition_tractors', 'oil') > 0, 'tractors burn oil and use engines');
  assert.ok(inOf('garment.automation.automatic_power_looms', 'electricity') > 0, 'power looms run on electricity');
  assert.equal(inOf('garment.automation.mechanized_looms', 'coal') + inOf('garment.automation.mechanized_looms', 'electricity'), 0, 'mechanized looms need only tools');
  assert.ok(composeRow(tables, 'farm.crop_rotation+farm.harvesting_process.steam_powered_thresher_machines').inputs.some((x) => x.good === 'coal'));
  assert.equal(gateFailures(tables, partsOf(tables, 'farm.open_fields+farm.harvesting_process.tractors')).length, 0);
  assert.equal(gateFailures(tables, partsOf(tables, 'garment.sewing_machines')).length, 0);
  for (const type of ['farm', 'garment']) {
    const techs = tables.methods.rows.filter((m) => m.building === type).length;
    assert.ok(legalMixes(tables, type).length >= techs, type);
    for (const p of legalMixes(tables, type)) assert.equal(gateFailures(tables, p).length, 0);
  }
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
  const b = w.buildings.findIndex((x) => x.type === 'farm' && !x.plot && x.capacity > 0 && x.method.split('+')[0] === 'farm.open_fields');
  assert.ok(b >= 0, 'a farm on its start method');
  w.buildings[b].method = 'farm.open_fields';     // the settled start's farms may run a secondary step: the tests start from none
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
  send('farm.harvesting_process.steam_powered_thresher_machines');   // legal at once: the step brings its own coal, no power step needed
  assert.equal(rej().length, 2, 'accepted');
  assert.ok(!w.sites.some((x) => x.retool?.b === b), 'no retool site');
  assert.equal(bd.method, 'farm.open_fields+farm.harvesting_process.steam_powered_thresher_machines', 'only that group changed, at once');
  assert.ok(recipeOf(tables, bd).inputs.some((x) => tables.goods.rows[x.item.idx].id === 'coal'), 'steam threshing burns coal');
  send('farm.harvesting_process.steam_powered_thresher_machines');
  assert.equal(rej().at(-1), 'same_method');
  send('farm.crop_rotation+farm.power.steam+farm.labour.2');   // an old whole mix is read without its power and labour steps
  assert.equal(bd.method, 'farm.crop_rotation');
  send('farm.harvesting_process.harvesting_tools');
  assert.equal(bd.method, 'farm.crop_rotation+farm.harvesting_process.harvesting_tools', 'a lower step is as open as a higher one');
  assert.ok(recipeOf(tables, bd).inputs.some((x) => tables.goods.rows[x.item.idx].id === 'tools'), 'harvesting tools use tools');
});

test('a step not yet known is locked by its tech; no gate follows it (stepOpen / mixLock)', () => {
  const sim = createSim({ tables, seed: 'pmg2', startYear: 1836 }), w = sim.world;
  w.nations.tech.fill(0);
  const guano = tables.methodsteps.rows[tables.methodsteps.index.get('coalmine.secondary.blasting')];
  assert.equal(stepOpen(w, tables, 0, guano), false);
  const l = mixLock(w, tables, 0, 'coalmine.pick_and_basket+coalmine.secondary.blasting');
  assert.equal(l.code, 'tech');
  assert.equal(mixLock(w, tables, 0, 'coalmine.pick_and_basket+coalmine.steam_automation.steam_donkey').code, 'tech', 'an automation step is locked by its tech alone');
  assert.equal(mixLock(w, tables, 0, 'coalmine.pick_and_basket+coalmine.steam_automation.steam_donkey').group, 'steam_automation');
  KNOW_ALL(w);
  assert.equal(mixLock(w, tables, 0, 'coalmine.pick_and_basket+coalmine.secondary.blasting'), null);
  assert.equal(mixLock(w, tables, 0, 'coalmine.pick_and_basket+coalmine.steam_automation.steam_donkey'), null, 'no gate: once the tech is known the step is open');
});

test('owners\' choice (19 Dec 2026): on price only fuel and secondary choices; a labour-saving step (V3 harvesting) comes at its tech unlock, and only when it pays', () => {
  const sim = createSim({ tables, seed: 'pmg3', startYear: 1836 }), w = sim.world, b = farmOf(sim), bd = w.buildings[b];
  const n = w.states.nation[bd.state];
  KNOW_ALL(w);
  w.nations.econ[n] = ECON.MARKET;
  bd.ownerType = HOLDER.OWNERS;
  w.week = 20;   // past every building's first switch window (nextSwitchWeek: weeks 0 to 8)
  const ctx = ctxOf(sim);
  const cands = () => investment.switchCandidates(ctx, n, -Infinity).filter((c) => c.b === b);
  const nProf = tables.professions.rows.length, fh = tables.professions.index.get('hands');
  const wageNow = w.labour.wage[bd.state * nProf + fh], start = bd.method;
  for (const k of [1, 6]) {   // even with labour six times dearer, price alone never moves a ladder step
    w.labour.wage[bd.state * nProf + fh] = wageNow * k;
    for (const c of cands()) {
      assert.equal(gateFailures(tables, partsOf(tables, c.alt.id)).length, 0, `${c.alt.id} is gate-legal`);
      assert.ok(priceSwitch(tables, bd.method, c.alt.id), `x${k} wage: ${bd.method} -> ${c.alt.id} is only a fuel or secondary choice`);
    }
  }
  // the harvesting steps' techs are learned: the owners decide once, at this week's wage
  const learned = new Set(stepsOf(tables, 'farm', 'harvesting_process').flatMap((r) => r.needs ?? []));
  const ids = unlockOptions(ctx, n, b, learned);
  assert.ok(ids.some((id) => /harvesting_process\.(steam|tractors|compression)/.test(id)), 'the unlock offers labour-saving mixes');
  w.labour.wage[bd.state * nProf + fh] = wageNow;
  assert.equal(investment.upgradeOnUnlock(ctx, n, b, ids), null, 'at today\'s wage labour saving does not pay: the farm keeps its method');
  assert.equal(bd.method, start);
  w.labour.wage[bd.state * nProf + fh] = wageNow * 10;   // dear: on the settled start (19 Dec 2026) six times was not yet enough
  const hi = investment.upgradeOnUnlock(ctx, n, b, ids);
  w.labour.wage[bd.state * nProf + fh] = wageNow;
  assert.ok(/harvesting_process\.(steam|tractors|compression)/.test(hi ?? ''), `dear labour: the unlock moves it to a labour-saving mix (${hi})`);
  assert.equal(bd.method, hi);
  bd.playerMethod = true; bd.method = start;
  assert.equal(investment.upgradeOnUnlock(ctx, n, b, ids), null, 'a method the player set is never moved by the owners');
});

test('fuel choices: only two techniques both marked fuel; any other step is a ladder step', () => {
  // steelworks keeps only the V3 steel methods since 18 Dec 2026: its old coke and hot-blast ids are aliases of the charcoal forge, so no fuel choice is left there
  assert.equal(fuelSwitch(tables, 'steelworks.charcoal_forge', 'steelworks.coke_furnace_and_puddling'), false, 'an alias of the same row');
  assert.equal(fuelSwitch(tables, 'powerstation.coal_dynamos', 'powerstation.water_turbines_river_sites'), true);
  assert.equal(fuelSwitch(tables, 'steelworks.charcoal_forge', 'steelworks.bessemer_process'), false, 'a ladder technique');
  const t = 'garment.' + tables.methods.rows.find((r) => r.building === 'garment' && r.order === 1).id.split('.')[1];
  const l1 = stepsOf(tables, 'garment', 'automation').find((r) => r.step === 1).id;
  assert.equal(fuelSwitch(tables, t, `${t}+${l1}`), false, 'an automation step');
  assert.equal(fuelSwitch(tables, t, `${t}+garment.power.steam`), false, 'a retired power step is no change at all');
  assert.equal(fuelSwitch(tables, `${t}+garment.power.water`, `${t}+garment.power.steam`), false, 'old power ids are no fuel choice any more');
  assert.equal(tables.methods.rows.filter((m) => m.fuel).every((m) => ['brickworks', 'steelworks', 'powerstation'].includes(m.building)), true, 'fuel is flagged on techniques only');
  assert.equal(fuelSwitch(tables, t, t), false, 'no change');
});

// ---- the tech tree (TECH-REWORK s.4): techs unlock things, never add %
const techRows = tables.techs.rows;
test('every tech unlocks something concrete (a method, building, law step, budget instrument, map project, order or stated effect); none carries a % or a cost modifier', () => {
  const kinds = new Set(['method', 'building', 'law', 'budget', 'project', 'order', 'movement', 'effect']);
  for (const t of techRows) {
    if (t.tier === 'retired') continue;   // kept only so saves load (P-35, 18 Dec 2026)
    if (t.id === 'S-PT1') continue;       // Empiricism: a prerequisite of Psychiatry; V3 unlocks only the Anti-Slavery movement, which cannot form here (no slavery)
    assert.ok(Array.isArray(t.grants) && t.grants.length >= 1, `${t.id} ${t.name} unlocks nothing`);
    for (const g of t.grants) assert.ok(kinds.has(g.kind) && g.id && g.name, `${t.id}: grant ${JSON.stringify(g)}`);
    assert.ok(!('modifiers' in t), `${t.id}: no cost modifiers`);
    assert.doesNotMatch(t.unlocks, /\d\s?%|\u00d7\s?\d|\bhalved\b|\bdoubles?\b/, `${t.id}: the card names things, not percentages: ${t.unlocks}`);
  }
  // the grants are what the tables say: every method, step, building and law that names a tech is in that tech's grants
  const has = (t, id) => techRows[tables.techs.index.get(t)].grants.some((g) => g.id === id);
  const retired = new Set(tables.buildings.rows.filter((x) => x.retired).map((x) => x.id));
  for (const m of tables.methods.rows.filter((x) => !retired.has(x.building))) for (const t of m.needs ?? []) assert.ok(has(t, m.id), `${t} grants ${m.id}`);
  for (const m of tables.methodsteps.rows) if (m.group !== 'alias') for (const t of m.needs ?? []) assert.ok(has(t, m.id), `${t} grants ${m.id}`);
  for (const b of tables.buildings.rows) for (const t of b.unlockTechs ?? []) assert.ok(has(t, b.id), `${t} grants ${b.id}`);
  // every needs id exists and the tree is acyclic by decade
  for (const t of techRows) for (const n of t.needs) { const p = techRows[tables.techs.index.get(n)]; assert.ok(p, `${t.id} needs ${n}`); assert.ok(p.decade <= t.decade, `${t.id} needs ${n} from a later decade`); }
});

test('tech gates are Victoria 3\'s, in our techs: the late methods have a tech, and the construction power steps keep theirs', () => {
  assert.ok(stepsOf(tables, 'construction', 'power').some((st) => st.step > 0 && st.needs.length), 'the construction power steps keep their techs');
  for (const [id, tech] of [['tobaccop.manufacture.electric_rollers', 'P-04'], ['garment.sewing_machines', 'P-45'], ['explosives.ammonia_soda', 'P-25'], ['powerstation.steam_turbines', 'P-62'], ['motorworks.coach_built_motorcars', 'P-05']]) {
    const m = tables.methods.rows[tables.methods.index.get(id)] ?? tables.methodsteps.rows[tables.methodsteps.index.get(id)];
    assert.ok(m, id);
    assert.equal(m.openTech, false, `${id} is not "no tech yet"`);
    assert.ok(m.needs.includes(tech), `${id} needs ${tech}`);
  }
});

test('no row has gates: nothing is gated by another group, so a technique or step is open once its tech is known', () => {
  for (const r of [...tables.methods.rows, ...tables.methodsteps.rows]) assert.ok(!r.gates?.length, `${r.id}: no gates`);
  for (const type of new Set(tables.methods.rows.map((m) => m.building))) for (const p of legalMixes(tables, type)) assert.equal(gateFailures(tables, p).length, 0, type);
  assert.equal(gateFailures(tables, partsOf(tables, 'farm.open_fields+farm.harvesting_process.tractors')).length, 0);
});

test('the river gate: water turbines run only in a state with a river (command, owners and building page); no power step has a river rule any more', () => {
  const water = 'powerstation.water_turbines_river_sites';
  assert.equal(needsRiver(tables, water), true);
  assert.equal(needsRiver(tables, 'powerstation.coal_dynamos'), false);
  assert.equal(needsRiver(tables, 'garment.sewing_rooms+garment.power.water'), false, 'the old water wheel step is gone with the group');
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

test('the cottage secondary of the plots exists and makes fabric from nothing', () => {
  const r = tables.methodsteps.rows[tables.methodsteps.index.get('plots.secondary.cottage_spinning')];
  assert.equal(r.group, 'secondary');
  assert.deepEqual(r.delta.outputs.map((o) => o.good), ['fabric']);
  assert.deepEqual(r.delta.inputs.map((o) => o.good), []);
});

test('owners leave alone a building whose method the player set (Raymond 17 Dec 2026, as in Victoria 3)', () => {
  // Owners switch only on a fuel choice (two techniques both marked fuel). Since the V3 steel methods (18 Dec 2026) no private building
  // has one in the real tables (steelworks has one fuel row, powerstation is public), so the pin is tested on a copy of the tables
  // with a second fuel-marked steelworks technique (the Bessemer row with double the steel: it pays at the start's prices, in the price range steel is cheap and iron dear).
  const bess = tables.methods.rows[tables.methods.index.get('steelworks.bessemer_process')];
  const rows = [...tables.methods.rows, { ...bess, id: 'steelworks.fuel_test', needs: [], fuel: true, order: 99, outputs: bess.outputs.map((o) => ({ ...o, qty: o.qty * 2 })) }];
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
test('engines are asked for only once the machine works can open', () => {
  const techs = new Map(tables.techs.rows.map((t) => [t.id, t]));
  const works = tables.buildings.rows.find((b) => b.id === 'machineworks');
  const after = (id, seen = new Set()) => works.unlockTechs.includes(id) || (techs.get(id).needs ?? []).some((n) => !seen.has(n) && (seen.add(n), after(n, seen)));
  const early = (r) => !(r.needs ?? []).some((id) => after(id));
  const uses = (list) => (list ?? []).some((x) => x.good === 'engines');
  const bad = [];
  for (const b of tables.buildings.rows) if ((uses(b.build?.materials) || uses(b.build?.fullBill)) && early({ needs: b.unlockTechs })) bad.push(`${b.id} build`);
  const unlockOf = (type) => tables.buildings.rows.find((b) => b.id === type)?.unlockTechs ?? [];   // a row opens with its building: its own tech and the building's
  for (const r of tables.methods.rows) if (early({ needs: [...(r.needs ?? []), ...unlockOf(r.building)] }) && uses(r.inputs)) bad.push(r.id);
  for (const r of tables.methodsteps.rows) if (early(r) && (uses(r.delta?.inputs) || uses(r.equipment))) bad.push(r.id);
  assert.deepEqual(bad, []);
});
