// The method tables are Victoria 3's (design/production-methods-tech.md; tools/methods-gen.js): every row that names a V3 production method
// (`v3pm`) has that method's recipe and staff at our scale, every mapped building has every V3 group that is not on the skip list, and no row
// names the retired Farm Hands. Skipped when the Victoria 3 files are not on this machine.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadV3 } from '../tools/v3-pms.mjs';
import { BUILDING_MAP, PROF, TECH_MAP, PM_ORDER } from '../tools/methods-spec.js';
import { V3P, V3G, V3_QTY, W0, groupKey, build } from '../tools/methods-gen.js';

const V3 = loadV3();
const J = (f) => JSON.parse(fs.readFileSync(new URL(`../data/tables/${f}.json`, import.meta.url), 'utf8')).rows;
const methods = J('methods'), steps = J('methodsteps'), goods = J('goods'), services = J('services');
const price = Object.fromEntries([...goods, ...services].map((g) => [g.id, g.basePrice]));
const OURS_V3 = { arms: 'small_arms', timber: 'wood', sulphur: 'sulfur', autos: 'automobiles', railfreight: 'transportation', shipping: 'merchant_marine' };
const W2M = 52 / 12, near = (a, b, what) => assert.ok(Math.abs(a - b) <= 1e-3, `${what}: ${a} vs ${b}`);
const SERVICE_BASE = { railway: ['railway.iron_rails', 'pm_early_trains'], port: ['port.sailing_quays', 'pm_basic_port'] };
const val3 = (m) => Object.entries(m).reduce((a, [g, q]) => a + q * V3P[g], 0);

/** our side of a V3 recipe side (goods at V3 value, stand-ins merged); service buildings scale by k (our money per V3 money) */
function expectSide(side, k, signed) {
  const r = {};
  for (const [g, q] of Object.entries(side)) { const o = V3G[g] ?? g; r[o] = (r[o] ?? 0) + (k != null ? k * q * V3P[g] / price[o] : q * V3P[g] / V3P[OURS_V3[o] ?? o] * V3_QTY * W2M); }
  return Object.fromEntries(Object.entries(r).map(([g, v]) => [g, Math.round(v * 1000) / 1000]).filter(([, v]) => (signed ? v !== 0 : v > 0)));
}
const asMap = (list) => Object.fromEntries(list.map((x) => [x.good ?? x.profession, x.qty]));
function sameMap(got, want, what) {
  assert.deepEqual(Object.keys(got).sort(), Object.keys(want).sort(), `${what}: the same goods`);
  for (const g of Object.keys(want)) near(got[g], want[g], `${what} ${g}`);
}
const staffWant = (emp) => { const r = {}; for (const [p, q] of Object.entries(emp)) r[PROF[p]] = (r[PROF[p]] ?? 0) + q / 1000; return Object.fromEntries(Object.entries(r).filter(([, v]) => v !== 0)); };

test('every row that names a V3 production method has its recipe and staff: inputs, outputs (not services) and staff / 1000', { skip: !V3 }, () => {
  let n = 0;
  // Railways sell a good now, so their input scale comes from the row of before, as in the generator.
  const before = JSON.parse(fs.readFileSync(new URL('../tools/methods-prev.json', import.meta.url), 'utf8')).methods;
  const kOf = (b) => { const [row, pm] = SERVICE_BASE[b] ?? []; if (!row) return null; const r = (b === 'railway' ? before : methods).find((m) => m.id === row); return r.outputs.reduce((a, o) => a + o.qty * price[o.good], 0) / val3(V3.pms[pm].out); };
  for (const r of [...methods, ...steps]) {
    if (!r.v3pm) continue;
    const p = V3.pms[r.v3pm];
    assert.ok(p, `${r.id}: ${r.v3pm} is a V3 production method`);
    const k = kOf(r.building), isStep = !!r.delta, d = isStep ? r.delta : r;
    sameMap(asMap(d.inputs), expectSide(p.in, k, isStep), `${r.id} inputs`);
    if (r.building !== 'construction' || isStep) sameMap(asMap(d.outputs), r.building === 'railway' ? Object.fromEntries(Object.entries(p.out).map(([g, q]) => [g, Math.round(q * V3_QTY * W2M * 1000) / 1000])) : expectSide(p.out, k, isStep), `${r.id} outputs`);
    sameMap(asMap(d.staff), staffWant(p.emp), `${r.id} staff`);
    n++;
  }
  assert.ok(n > 200, `${n} rows checked`);
});

test('no row names Farm Hands or a profession that does not exist; every staff line is a profession of ours', () => {
  const profs = new Set(J('professions').map((p) => p.id));
  for (const r of [...methods, ...steps]) {
    assert.ok(!JSON.stringify(r).includes('farmhands'), `${r.id} names farmhands`);
    for (const s of [...(r.staff ?? []), ...(r.delta?.staff ?? [])]) assert.ok(profs.has(s.profession), `${r.id}: profession ${s.profession}`);
  }
});

test('every mapped building has every V3 group that is not on the skip list; step rows carry the group key, name, order, a first step (V3 empty option, else its default) and the V3 option', { skip: !V3 }, () => {
  const { skipped } = build();
  const skippedGroup = (b, gid) => skipped.some((s) => s.building === b && s.pm === gid);
  for (const [b, v3b] of Object.entries(BUILDING_MAP)) {
    const gids = V3.buildings[v3b], mine = steps.filter((r) => r.building === b && r.group !== 'alias' && r.group !== 'retired' && r.group !== 'power');
    assert.ok(methods.some((m) => m.building === b), `${b} has technique rows`);
    for (const gid of gids.slice(1)) {
      const key = groupKey(gid), rows = mine.filter((r) => r.group === key).sort((x, y) => x.step - y.step);
      if (skippedGroup(b, gid)) { assert.equal(rows.length, 0, `${b} ${key} is skipped`); continue; }
      assert.ok(rows.length >= 2, `${b} has group ${key} (${gid})`);
      assert.equal(rows[0].step, 0, `${b} ${key}: step 0 is first`);
      // step 0 is V3's empty option, or V3's default itself where the group has no empty option (19 Dec 2026: no invented None)
      if (rows[0].v3pm && !rows[0].id.endsWith('.none')) assert.equal(rows[0].v3pm, PM_ORDER[gid]?.[0] ?? V3.groups[gid][0], `${b} ${key}: step 0 is V3's default (or the first of our PM_ORDER)`);
      else assert.deepEqual(rows[0].delta.outputs.concat(rows[0].delta.inputs, rows[0].delta.staff), [], `${b} ${key}: step 0 has no effect`);
      assert.ok(rows.every((r) => r.groupName && r.groupOrder >= 1 && r.groupOrder === rows[0].groupOrder), `${b} ${key}: name and order`);
      for (const r of rows.slice(1)) assert.ok(V3.groups[gid].includes(r.v3pm), `${r.id}: ${r.v3pm} is an option of ${gid}`);
    }
    const first = mine.filter((r) => r.step === 0).map((r) => r.groupOrder);
    assert.deepEqual(first, [...first].sort((x, y) => x - y), `${b}: groups in V3 order`);
  }
});

test('techs: every needs id of a V3 row is one of ours; automation options carry negative laborers; exploitation options are forbidden by our worker laws', { skip: !V3 }, () => {
  const techs = new Set(J('techs').map((t) => t.id)), laws = new Set(Object.values(TECH_MAP).flat());
  for (const t of laws) assert.ok(techs.has(t), `the tech table names ${t}`);
  for (const r of [...methods, ...steps]) for (const t of r.needs ?? []) assert.ok(techs.has(t), `${r.id} needs ${t}`);
  for (const r of steps.filter((x) => x.v3pm && /^worker_exploitation|exploitation_/.test(x.v3pm) && V3.pms[x.v3pm].notLaws.includes('law_worker_protections'))) {
    assert.ok(r.forbiddenBy?.length, `${r.id}: forbidden by the worker laws`);
  }
  const auto = steps.filter((r) => r.v3pm && r.delta?.staff.some((s) => s.profession === 'hands' && s.qty < 0));
  assert.ok(auto.length > 50, `${auto.length} automation options`);
  for (const r of auto) assert.ok(r.wStar > 0 && r.dL > 0, `${r.id}: the break-even wage is on the row`);
});

test('construction: V3 options, inputs and staff, our output; the site-power group keeps its baked mechanics', () => {
  const rows = methods.filter((m) => m.building === 'construction');
  assert.ok(rows.length >= 2 && rows.every((r) => r.outputs.length === 1 && r.outputs[0].good === 'construction' && r.outputs[0].qty > 0));
  const mech = steps.filter((r) => r.id.startsWith('construction.power.')).map((r) => r.delta.staff.find((s) => s.profession === 'mechanics')?.qty ?? 0);
  assert.deepEqual(mech, [0, 0.26, 0.39]);
});
