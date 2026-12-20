// Differential fixtures only, without payments or advancing the clock.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { derive, monthStart } from '../../core/labour/market.js';
import { labourParams } from '../../core/labour/params.js';
import { decodeValue } from '../../saves/codec.js';
import { HOLDER } from '../../core/money.js';

const dir = resolve(process.argv[2] ?? resolve(import.meta.dirname, '../Assets/StreamingAssets/Ledger'));
const read = file => readFileSync(resolve(dir, file), 'utf8');
const { wageInputs, applyWages } = await import(pathToFileURL(resolve(dir, 'Runtime/views/wages.mjs')));
const tables = JSON.parse(read('aurelith.runtime.json'));
for (const t of Object.values(tables)) t.index = new Map(t.rows.map((r, i) => [r.id, i]));
const opening = JSON.parse(read('ch1.json')).state;
const cases = [];
function exercise(name, w, t, need) {
  const lp = labourParams(t), l = w.labour, trace = [];
  const e = { nB: w.buildings.length, J: new Float64Array(w.households.cash.length), svNeed: need };
  const ctx = { world: w, tables: t, scratch: { emp: e }, reason(r) {
    const g = t.states.index.get(r.actor.id) * lp.nP + lp.sv;
    // Observe the order of writes on both sides of the reason callback.
    trace.push([r, l.noted[g], l.wage[g], l.wage[g + lp.nP], l.wage.at(-1)]);
  }};
  const snapshot = () => ({ wage: l.wage.slice(), noted: l.noted.slice(), month: l.wageMonth.slice(), trace: trace.slice() });
  const before = snapshot(), packet = wageInputs(ctx);
  assert.deepEqual(snapshot(), before);
  derive(ctx);
  const expected = snapshot();
  l.wage.set(before.wage);
  l.noted.set(before.noted);
  trace.length = 0;
  cases.push({ name, ctx, packet, expected, snapshot });
}

for (const mode of ['opening','monthly','population','ages','fallback','no employers']) {
  const world = decodeValue(opening);
  const lp = labourParams(tables), { households: h, labour: l, buildings: B } = world;
  const need = new Float64Array(world.dims.nStates);
  if (mode === 'monthly') monthStart({ world });
  if (mode === 'ages') world.pop.on = 0;
  if (mode === 'fallback') { delete world.pop; delete h.startAges; }
  if (mode === 'no employers') world.buildings = [];
  if (mode !== 'opening') {
    for (let s = 0; s < need.length; s++) {
      const g = s * lp.nP + lp.sv;
      need[s] = [0, 0, .1, 1, 20, 5000][s % 6];
      if (mode === 'monthly') continue;
      l.wage[g] = [0, .1, 1, 100][s % 4];
      l.wageMonth[g] = [0, .75, 1, 5, 0][s % 5];
      l.noted[g] = [0, .101, 1, 10, 100][s % 5];
      l.wage[s * lp.nP + lp.svCap] = [0, .01, 500][s % 3];
      if (s % 7 === 0) {
        if (world.pop?.on) world.pop.n[g * 3 + 1] = 0;
        h.heads[g] = 0;
      } else if (mode === 'ages' && s % 7 === 1) h.startAges.fill(0, g * 3, g * 3 + 3);
    }
    for (let i = 0; i < B.length; i++) {
      const b = B[i];
      if (i % 19 === 0) b.mothballed = true;
      if (i % 17 === 0) b.closed = true;
      if (i % 13 === 0) b.capacity = 0;
      if (i % 11 === 0) b.ownerType = HOLDER.TREASURY;
      if (i % 7 === 0) b.ownerGroup = lp.co;
      if (b.emp?.length && i % 3 === 0) b.emp[0] = 0;
    }
  }
  exercise(mode, world, tables, need);
}

// Generic test-table workers use profession -1, and there is no servant market.
const bare = JSON.parse(read('aurelith.runtime.json'));
delete bare.methods;
delete bare.professions;
delete bare.methodsteps;
bare.buildings.rows = [{ id: 'toy', output: 'grain', outPerJobWeek: 1 }];
for (const t of Object.values(bare)) t.index = new Map(t.rows.map((r, i) => [r.id, i]));
const wage = Float64Array.of(1, 10);
exercise('generic', { dims: { nStates: 2 }, households: { cash: wage.slice(), heads: wage.slice() },
  labour: { wage, wageMonth: wage.slice(), noted: wage.slice() },
  buildings: [2, 3].map((pay, i) => ({ type: 'toy', state: 0, wage: pay, emp: [i + 1], capacity: 1 })) }, bare, new Float64Array(2));

const cwd = import.meta.dirname;
execFileSync('dotnet', ['build', '-c', 'Release', '--nologo', '-p:NuGetAudit=false'], { cwd, stdio: 'inherit' });
const results = execFileSync('dotnet', ['bin/Release/net8.0/WageChecks.dll'],
  { cwd, input: cases.map(c => JSON.stringify(c.packet)).join('\n'), encoding: 'utf8' }).trim().split(/\r?\n/);
assert.equal(results.length, cases.length);
let reasons = 0, groups = 0;
for (const [i, { name, ctx, expected, snapshot }] of cases.entries()) {
  applyWages(ctx, JSON.parse(results[i]));
  const got = snapshot();
  for (const k of ['wage', 'noted', 'month'])
    assert.deepEqual(Buffer.from(got[k].buffer), Buffer.from(expected[k].buffer), name + ' ' + k);
  assert.deepEqual(got.trace, expected.trace, name + ' reason order');
  reasons += got.trace.length;
  groups += got.wage.length;
}
assert.ok(reasons > 0);
console.log(cases.length, 'wage cases matched', groups, 'groups and', reasons, 'ordered reasons');
console.log('Opening base64 request and reply lengths', cases[0].packet.data.length, JSON.parse(results[0]).data.length);
