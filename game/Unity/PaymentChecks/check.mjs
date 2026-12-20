// Compare payroll, including the order and visible balances of tax callbacks.
// These are isolated stage calls, without labour matching or a clock advance.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { decodeValue } from '../../saves/codec.js';
import { payWages } from '../../core/labour/market.js';
import { labourParams } from '../../core/labour/params.js';
import { HOOKS } from '../../core/hooks.js';
import '../../core/stages/politics.js';
import '../../core/fiscal/index.js';

const dir = resolve(process.argv[2] ?? resolve(import.meta.dirname, '../Assets/StreamingAssets/Ledger'));
const runtime = file => import(pathToFileURL(resolve(dir, 'Runtime', file)));
await runtime('core/stages/politics.js');
await runtime('core/fiscal/index.js');
const { HOOKS: nativeHooks } = await runtime('core/hooks.js');
const { paymentInputs, applyPayments } = await runtime('views/payments.mjs');
const read = name => JSON.parse(readFileSync(resolve(dir, name), 'utf8'));
const opening = read('ch1.json').state;
function index(t) {
  for (const table of Object.values(t)) table.index = new Map(table.rows.map((r, i) => [r.id, i]));
  return t;
}
const tables = index(read('aurelith.runtime.json'));
const cases = [];
function payroll(ctx, hooks, run) {
  const trace = [], note = hooks.noteIncome;
  hooks.noteIncome = (w, band, s, amount) => {
    const g = s * labourParams(ctx.tables).nP;
    trace.push([band, s, amount, w.households.cash[g], w.households.jobless[s], w.flows.wageBase[s]]);
    note(w, band, s, amount);
  };
  try { run(ctx); } finally { hooks.noteIncome = note; }
  return trace;
}
function fixture(name, w, t, need, got) {
  const scratch = { emp: { nB: w.buildings.length, J: new Float64Array(w.households.cash.length), svNeed: need, svGot: got } };
  if (name !== 'generic') scratch.lab = { svcPaid: w.households.cash.slice(), coOwn: new Float64Array(w.dims.nStates) };
  const ctx = { tables: t, world: w, scratch };
  const expected = { tables: t, world: structuredClone(w), scratch: structuredClone(scratch) };
  const trace = payroll(expected, HOOKS, payWages);
  cases.push({ name, ctx, expected, trace, packet: paymentInputs(ctx) });
}
for (const mode of ['opening','splits','short cash','no staff','self employment']) {
  const { dims, buildings, households: h, labour: l, politics, flows } = decodeValue(opening);
  const { nP, sv, co } = labourParams(tables);
  const need = new Float64Array(dims.nStates), got = need.slice();
  const world = { dims, buildings, households: h, labour: l, politics, flows, fiscal: {} };
  if (mode !== 'opening') {
    h.svcHired.fill(99);
    for (const [i, b] of buildings.entries()) {
      if (i % 23 === 0) b.closed = true;
      if (i % 19 === 0) b.mothballed = true;
      if (i % 17 === 0) b.capacity = 0;
      if (i % 11 === 0) b.ownerGroup = co;
      if (i % 7 === 0) b.wage = 0;
      if (i % 5 === 0) politics.outMult[4 * b.state + (politics.typeCls[b.type] ?? 3)] = 0;
      b.acct.wages = i / 17;
      b.cash = i % 2 ? .01 : -12;
      if (mode === 'no staff' || mode === 'self employment') b.emp?.fill(0);
    }
    for (let s = 0; s < dims.nStates; s++) {
      need[s] = s % 3 ? 3 : 0;
      got[s] = s % 7 / 2;
      l.wage[s * nP + sv] = s % 5 ? .37 : 0;
      for (let p = 0; p < nP; p++) {
        const g = s * nP + p;
        h.svcWant[g] = (g % 11) / 7;
        if (mode === 'short cash') h.cash[g] = g % 7 ? .011 : -1000;
        if (mode === 'self employment') {
          // A previous employer pays servants before their own group hires.
          h.cash[g] = p === 0 ? 5 : 0;
          h.svcWant[g] = p === 0 || p === sv ? 1 : 0;
        }
        l.from.fill(0, g * nP, (g + 1) * nP);
        l.hired[g] = g % 4 ? 11 : 0;
        if (g % 6) {
          l.from[g * nP] = 1;
          l.from[g * nP + 2] = 3;
          l.from[g * nP + nP - 1] = 7;
        }
      }
    }
  }
  fixture(mode, world, tables, need, got);
}
const bare = read('aurelith.runtime.json');
delete bare.methods;
delete bare.methodsteps;
delete bare.professions;
bare.buildings.rows = [{ id: 'toy', output: 'grain', outPerJobWeek: 1 }];
fixture('generic', { dims: { nStates: 1 }, fiscal: {}, flows: { wageBase: new Float64Array(1) },
  households: { cash: Float64Array.of(.01), jobless: Float64Array.of(0), incomeAcc: Float64Array.of(0), svcHired: Float64Array.of(22) },
  labour: { hired: Float64Array.of(2), from: Float64Array.of(2) },
  buildings: [{ type: 'toy', state: 0, emp: [2], wage: 3.1, capacity: 2, acct: { wages: 0 }, cash: 6 }]
}, index(bare), new Float64Array(1), new Float64Array(1));

const cwd = import.meta.dirname;
execFileSync('dotnet', ['build', '-c', 'Release', '--nologo', '-p:NuGetAudit=false'], { cwd, stdio: 'inherit' });
const results = execFileSync('dotnet', ['bin/Release/net8.0/PaymentChecks.dll'],
  { cwd, input: cases.map(c => JSON.stringify(c.packet)).join('\n'), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  .trim().split(/\r?\n/);
assert.equal(results.length, cases.length);
let callbacks = 0;
for (const [i, { name, ctx, expected, trace }] of cases.entries()) {
  const got = payroll(ctx, nativeHooks, c => applyPayments(c, JSON.parse(results[i])));
  assert.deepEqual(got, trace, name + ' income hooks');
  for (let b = 0; b < ctx.world.buildings.length; b++) {
    const a = ctx.world.buildings[b], e = expected.world.buildings[b];
    assert.equal(a.cash, e.cash, name + ' building cash ' + b);
    assert.equal(a.acct.wages, e.acct.wages, name + ' wage bill ' + b);
  }
  for (const [parent, fields] of Object.entries({
    households: ['cash','incomeAcc','svcHired','employed','jobless'], labour: ['from','hired'], flows: ['wageBase']
  })) for (const key of fields) {
    const a = ctx.world[parent][key], e = expected.world[parent][key];
    if (e) assert.deepEqual(Buffer.from(a.buffer), Buffer.from(e.buffer), name + ' ' + key);
  }
  assert.deepEqual(ctx.scratch, expected.scratch, name + ' scratch');
  callbacks += got.length;
}
const sv = labourParams(tables).sv;
assert.ok(cases[4].ctx.scratch.lab.svcPaid[labourParams(tables).nP + sv] > 0);
assert.ok(callbacks > 0);
console.log(cases.length, 'payroll cases matched with', callbacks, 'ordered income hooks');
console.log('Opening base64 request and reply lengths', cases[0].packet.data.length, JSON.parse(results[0]).data.length);
