// Differential labour matching on saved map openings. No weekly clock steps.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { isDeepStrictEqual } from 'node:util';
import { decodeValue } from '../../saves/codec.js';
import { monthStart, needs, decide, separate, match, linesOf, workers } from '../../core/labour/market.js';
import { labourParams } from '../../core/labour/params.js';

const cwd = import.meta.dirname;
const content = resolve(process.argv[2] ?? resolve(cwd, '../Assets/StreamingAssets/Ledger'));
const { matchingInputs, applyMatching } = await import(pathToFileURL(resolve(content, 'Runtime/views/matching.mjs')));
const read = name => readFileSync(resolve(content, name));
execFileSync('dotnet', ['build', '-c', 'Release', '--nologo', '-p:NuGetAudit=false'], { cwd, stdio: 'inherit' });

function context(tables, world, scratch = {}) {
  const reasons = [];
  return { tables, world, scratch, reasons, reason: r => reasons.push(r) };
}
function prepare(id) {
  const tables = JSON.parse(read(id + '.runtime.json'));
  for (const table of Object.values(tables)) table.index = new Map(table.rows.map((r,i) => [r.id,i]));
  const opening = JSON.parse(gunzipSync(read(id + '.opening.gz')));
  const ctx = context(tables, decodeValue(opening.state));
  assert.equal(ctx.world.week, 0);
  monthStart(ctx);
  needs(ctx);
  decide(ctx);
  separate(ctx);
  ctx.reasons.length = 0;
  return ctx;
}

// Keep diagnostics small even when the differing value is in an Earth matrix.
function compare(a, b, path) {
  if (isDeepStrictEqual(a, b)) return;
  if (ArrayBuffer.isView(a) && ArrayBuffer.isView(b)) {
    for (let i = 0; i < a.length; i++) assert.equal(a[i], b[i], path + '[' + i + '] native ' + a[i] + ' vs browser ' + b[i]);
  } else if (a && b && typeof a === 'object' && typeof b === 'object') {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      assert.equal(Object.hasOwn(a, k), Object.hasOwn(b, k), path + '.' + k + ' presence');
      compare(a[k], b[k], path + '.' + k);
    }
  }
  assert.fail(path + ' native ' + String(a).slice(0, 60) + ' vs browser ' + String(b).slice(0, 60));
}

let cases = 0, failures = 0;
function run(name, ref) {
  const { tables, world, scratch } = ref;
  const native = context(tables, structuredClone(world), structuredClone(scratch));
  const packet = matchingInputs(native);
  match(ref);
  const result = execFileSync('dotnet', ['bin/Release/net8.0/MatchingChecks.dll'],
    { cwd, encoding: 'utf8', input: JSON.stringify(packet), maxBuffer: 64 * 1024 * 1024 });
  applyMatching(native, JSON.parse(result));
  cases++;
  const check = (a, b, key) => {
    try { compare(a, b, name + ' ' + key); }
    catch (err) { failures++; console.error(err.message.slice(0, 210)); }
  };
  check(native.reasons, ref.reasons, 'reasons');
  check(native.scratch, scratch, 'scratch');
  for (const k of new Set([...Object.keys(world), ...Object.keys(native.world)])) check(native.world[k], world[k], k);
  console.log(name, world.buildings.length, 'buildings,', ref.reasons.length, 'reasons');
}

for (const id of ['test5', 'mid12', 'aurelith', 'earth', 'earth1836']) run(id, prepare(id));

// Controlled post-separation markets. Keep skills initialized so the legacy
// opening conversion does not prime the stock used by these cases.
const prepared = prepare('aurelith');
function fixture() {
  const ctx = context(prepared.tables, structuredClone(prepared.world), structuredClone(prepared.scratch));
  const { world: w, tables: t, scratch: { emp: e } } = ctx, lp = labourParams(t);
  const P = lp.nP, m = lp.ids.indexOf('mechanics');
  w.pop.qualifications = new Float64Array(w.dims.nStates * P * P);
  w.labour.plotWage[0] = 0;
  w.households.onPlot.fill(0, 0, P);
  for (const [i, b] of w.buildings.entries()) {
    if (b.plot) continue;
    e.req[i].fill(0);
    if (b.state !== 0) continue;
    b.emp.fill(0);
    b.quitMonth = b.poachedMonth = b.poachFrom = 0;
    b.hireFail = b.vacWk = 0;
  }
  function line(type, profession, wage, held, requested) {
    const i = w.buildings.findIndex(b => b.state === 0 && b.type === type && !b.plot);
    const b = w.buildings[i];
    assert.ok(b && b.capacity > 0 && !b.mothballed && !b.closed, type);
    const slot = linesOf(t, lp, b).findIndex(x => x.p === profession);
    assert.ok(slot >= 0, type);
    b.wage = wage;
    b.emp[slot] = held;
    e.req[i][slot] = requested;
    e.need[i][slot] = e.full[i][slot] = held + requested;
    return { b, got: () => e.got[i][slot], held: () => b.emp[slot] };
  }
  return { ctx, w, e, lp, P, line, m, available: workers(w, lp, 0, m) };
}

{
  const { ctx, line, m, available } = fixture();
  const incumbent = line('furniture', m, 1, available, 0);
  const low = line('toolworks', m, 2, 0, available);
  const high = line('steelworks', m, 3, 0, available);
  run('competition', ctx);
  assert.equal(high.got(), .02 * available);
  assert.equal(low.got(), 0);
  assert.equal(incumbent.held(), available - high.got());
}
{
  const { ctx, line, m, available } = fixture();
  const a = line('furniture', m, 1, 0, available);
  const b = line('toolworks', m, 1, 0, 3 * available);
  run('rationing', ctx);
  assert.ok(a.got() > 0 && Math.abs(b.got() / a.got() - 3) < 1e-12);
  assert.ok(a.b.hireFail && b.b.hireFail);
}
{
  const { ctx, line, m, available } = fixture();
  const incumbent = line('furniture', m, 1, 2 * available, 0);
  run('forced exits', ctx);
  assert.equal(incumbent.held(), available);
  assert.equal(incumbent.b.quitMonth, available);
}
for (const mode of ['zero qualification', 'qualified jobless', 'profession change']) {
  const { ctx, line, m, available, w, lp, P } = fixture();
  const adults = w.pop.n[3 * m + 1];
  const hands = workers(w, lp, 0, lp.ha);
  line('furniture', m, 10, available, 0);
  line('farm', lp.ha, 1, mode === 'profession change' ? hands : 0, 0);
  const target = line('toolworks', m, 10, 0, 12);
  if (mode !== 'zero qualification') w.pop.qualifications[lp.ha * P + m] = 40;
  run(mode, ctx);
  if (mode === 'zero qualification') {
    assert.equal(target.got(), 0);
    assert.equal(w.pop.n[3 * m + 1], adults);
    assert.equal(target.b.hireWait, 4);
  } else {
    assert.ok(target.got() > 0 && w.pop.n[3 * m + 1] > adults);
    assert.equal(target.b.poachedMonth > 0, mode === 'profession change');
  }
}
{
  const { ctx, w, lp, line } = fixture();
  w.nations.landReform[w.states.nation[0]] = 0;
  w.labour.plotWage[0] = .10;
  const hiring = line('farm', lp.ha, 5, 0, 1e6);
  run('serfdom quota', ctx);
  assert.equal(w.labour.quotaHit[0], 1);
  assert.equal(hiring.b.vacWk, 0);
}

// Mixed requests on all states with high and low qualifications. The seed
// controls only fixture data. No campaign RNG or clock steps are involved.
for (const seed of [17, 881, 3401]) {
  const { ctx, w, e, lp, P } = fixture();
  let state = seed;
  const unit = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let g = 0; g < w.households.heads.length; g++) {
    for (let p = 0; p < P; p++)
      w.pop.qualifications[g * P + p] = w.pop.n[3 * g + 1] * unit() * .7;
    w.households.svcWant[g] = unit() * .1;
  }
  for (const [i, b] of w.buildings.entries()) {
    if (b.plot || b.mothballed || b.closed || !(b.capacity > 0)) continue;
    b.wage = .2 + 10 * unit();
    for (const [j, x] of linesOf(ctx.tables, lp, b).entries()) {
      const workersHere = workers(w, lp, b.state, x.p);
      b.emp[j] = unit() * workersHere * .15;
      e.req[i][j] = unit() * 50;
      e.full[i][j] = e.need[i][j] = b.emp[j] + e.req[i][j];
    }
  }
  run('mixed seed ' + seed, ctx);
}
// A mixed state can have open positions below and at the plot switch wage.
// Only the latter should release workers from their own plot.
{
  const { ctx, w, line, m, available } = fixture();
  const wage = 2;
  const b = w.buildings.find(x => x.state === 0 && x.type === 'toolworks');
  const ladder = linesOf(ctx.tables, labourParams(ctx.tables), b).find(x => x.p === m).lad;
  w.labour.plotWage[0] = wage * ladder / 1.1;
  w.households.onPlot[m] = available;
  const low = line('furniture', m, wage / 2, 0, 2 * available);
  const high = line('toolworks', m, wage, 0, 2 * available);
  run('plot wage threshold', ctx);
  assert.equal(low.got(), 0);
  assert.equal(high.got(), available);
  assert.equal(w.households.onPlot[m], 0);
}
{
  const ctx = prepare('test5');
  const w = ctx.world, lp = labourParams(ctx.tables);
  assert.ok(lp.test && lp.ha >= 0);
  w.sites = [
    { state: 0, crewWeeks: 100, weeks: 5, workDone: 94, cpLast: 2 },
    { state: 0, crewWeeks: 6, weeks: 2, workDone: 0, done: true },
    { state: 1, crewWeeks: 100000, weeks: 1, workDone: 0 },
    { state: 1, crewWeeks: 20, weeks: 1, workDone: 0, abandoned: true }
  ];
  w.households.svcWant.fill(.3);
  run('site crews and servants', ctx);
  assert.equal(ctx.scratch.emp.crewNeed[0], 4);
  assert.equal(ctx.scratch.emp.crewNeed[1], 100000);
  assert.ok(w.labour.crewFill[1] < 1);
  assert.ok(ctx.scratch.emp.svNeed[0] > 0);
}
// Legacy household ages use a different participation calculation.
for (const ages of [true, false]) {
  const { ctx, w, lp, line, m } = fixture();
  w.pop.on = 0;
  if (!ages) delete w.households.startAges;
  w.labour.plotWage[0] = .1;
  line('farm', lp.ha, 5, 0, 2000);
  line('toolworks', m, 2, 0, 40);
  run(ages ? 'household ages' : 'flat participation', ctx);
}
if (failures) throw Error(failures + ' matching differences in ' + cases + ' cases');
console.log(cases, 'matching cases passed');
