// dotnet build Unity/NativeChecks -c Release
// node Unity/NativeChecks/check.mjs CONTENT aurelith --weeks=4 --trace --reload --network
// --orders=FILE supplies an array of arrays of raw opening commands, indexed by week.
// --roundtrip checks only storage (with --weeks=N, browser checkpoints too). Node runs the independent browser oracle.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {createInterface} from 'node:readline';
import {parseArgs} from 'node:util';
import {gunzipSync} from 'node:zlib';
import {runWeekDays} from '../../core/tick.js';
import {earthActivity} from '../../worker/snapshot.js';
import {createLedger} from '../../core/ledger.js';
import {PHASE2_CHECKS} from '../../core/trade/checks.js';
import {PHASE3_CHECKS} from '../../core/finance/checks.js';
import {openEnvelope, makeEnvelope} from '../../saves/envelope.js';
import {compare} from './compare.mjs';

const {values: args, positionals} = parseArgs({allowPositionals: true, options: {
  weeks: {type:'string'}, orders: {type:'string'}, network: {type:'boolean'},
  reload: {type:'boolean'}, trace: {type:'boolean'}, roundtrip: {type:'boolean'}
}});
assert.equal(positionals.length, 2, 'Expected content directory and map ID');
const [content, map] = positionals;
assert.match(map, /^[a-z0-9_-]+$/);
const weeks = Number(args.weeks ?? 1);
assert.ok(Number.isSafeInteger(weeks) && weeks > 0);
if (args.roundtrip && !args.weeks) assert.ok(!args.orders && !args.reload && !args.trace);
const json = file => JSON.parse(readFileSync(file, 'utf8'));
const schedule = args.orders ? json(args.orders) : [];
assert.ok(Array.isArray(schedule) && schedule.length <= weeks && schedule.every(Array.isArray));
const data = resolve(content, map + '.runtime.json');
const tables = json(data);
for (const table of Object.values(tables)) table.index = new Map(table.rows.map((row,i) => [row.id,i]));
const opening = JSON.parse(gunzipSync(readFileSync(join(content, map + '.opening.gz'))));
const tablesHash = json(join(content,'catalog.json')).find(x => x.id === map).hash;
assert.equal(opening.tablesHash, tablesHash);
assert.equal(opening.week, 0);
if (args.network) opening.state.trade.network = true;
if (!args.roundtrip || args.weeks) opening.nation ??= tables.nations.rows.find(n => n.playable !== false && n.id !== 'unclaimed').id;
const {gameVersion, nation, seed} = opening;
const parent = join(tmpdir(), process.env.CODEX_THREAD_ID ?? 'ledger-native');
mkdirSync(parent, {recursive:true});
const dir = mkdtempSync(join(parent, 'native-'));
const file = name => join(dir, name + '.json');
writeFileSync(file('opening'), JSON.stringify(opening));
const child = spawn('dotnet', [join(import.meta.dirname,'bin/Release/net8.0/NativeChecks.dll'), dir, resolve(content), map],
  {stdio:['pipe','pipe','inherit']});
const exit = once(child,'close');
const lines = createInterface({input:child.stdout})[Symbol.asyncIterator]();
const label = map + ' seed ' + seed + ' network=' + !!opening.state.trade.network;
try {
  assert.equal((await lines.next()).value, 'ready');
  compare(json(file('save')), opening, label + ' opening');
  console.log(label + ' matched complete native opening round trip');
  if (!args.roundtrip || args.weeks) {
    let {sim} = openEnvelope(opening, {tables,tablesHash});
    const w = sim.world, n = tables.nations.index.get(nation);
    const owned = tables.states.rows.map((_,i)=>i).filter(i=>w.states.nation[i]===n);
    child.stdin.write(JSON.stringify({overview:n})+'\n');
    assert.equal((await lines.next()).value,'overview');
    const expectedView = {nation,week:w.week,states:owned.map(i=>tables.states.rows[i].id),
      population:owned.map(i=>w.households.pop[i]),treasury:w.nations.treasury[n],
      debt:w.nations.debt?.[n]??0,econ:w.nations.econ[n],result:'',alerts:[]};
    if(map==='earth1836'){
      const {landscape,atlasRails,atlasPorts}=earthActivity(w);
      const encode=v=>Buffer.from(Float32Array.from(v).buffer).toString('base64');
      expectedView.earth={version:2,landscape:encode(landscape),rails:encode(atlasRails),ports:encode(atlasPorts)};
    }
    compare(json(file('overview')),expectedView,label+' overview');
    console.log(label+' matched native campaign overview');
    const snapshot = () => JSON.parse(JSON.stringify(makeEnvelope(sim, {gameVersion,nation})));
    for (let i=0; i<weeks; i++) {
      const orders = schedule[i] ?? [];
      if (!args.roundtrip) {
        child.stdin.write(JSON.stringify({orders, trace:!!args.trace, reload:!!args.reload}) + '\n');
        assert.equal((await lines.next()).value, 'settled', 'Native week ' + (i+1) + ' failed');
      }
      const prefix = label + ' week ' + (i+1);
      const events = args.roundtrip ? null : json(file('events'));
      const names = [];
      function checkSave(name, expected, at) {
        if (!args.roundtrip) return compare(json(file(name)), expected, at);
        names.push(name);
        writeFileSync(file(name), JSON.stringify(expected));
      }
      const trace = [];
      function boundary(id) {
        const index = trace.length;
        if (events) assert.equal(events.trace[index], id, prefix + ' boundary ' + index);
        if (args.trace) checkSave('phase-' + index, snapshot(), prefix + ' ' + id);
        trace.push(id);
      }
      sim.inbox.push(...orders);
      const days = runWeekDays(sim, {onStage:boundary, ledger:createLedger(sim.world.fin ? PHASE3_CHECKS : PHASE2_CHECKS)});
      let step = days.next(), count = 0;
      while (!step.done) {
        boundary('yield:' + step.value);
        count++;
        step = days.next();
      }
      assert.equal(count, 6);
      const alerts = sim.world.alerts.splice(0);
      if (events) compare(events.trace, trace, prefix + ' trace');
      if (events) compare(events.reasons, JSON.parse(JSON.stringify(step.value.reasons)), prefix + ' reasons');
      if (events) compare(events.alerts, JSON.parse(JSON.stringify(alerts)), prefix + ' alerts');
      const expected = snapshot();
      checkSave('save', expected, prefix + ' save');
      if (args.roundtrip) {
        child.stdin.write(JSON.stringify({roundtrip:names}) + '\n');
        assert.equal((await lines.next()).value, 'copied');
        for (const name of names) compare(json(file('copy-' + name)), json(file(name)), prefix + ' ' + name);
        console.log(prefix + ' matched native storage of ' + names.length + ' browser checkpoints only');
      } else console.log(prefix + ' matched save, ' + events.reasons.length + ' reasons, ' +
        events.alerts.length + ' alerts, ' + orders.length + ' input orders, ' +
        (args.trace ? trace.length : 0) + ' intermediate saves, reload=' + !!args.reload);
      if (args.reload) ({sim} = openEnvelope(expected,{tables,tablesHash}));
    }
  }
} finally {
  child.stdin.end();
  const [code] = await exit;
  rmSync(dir, {recursive:true, force:true});
  if (code !== 0) process.exitCode = 1;
}
