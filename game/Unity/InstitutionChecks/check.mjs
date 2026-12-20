import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { runInterimDay } from '../../core/tick.js';
import { L, NLG } from '../../core/politics/consts.js';
import { makeEnvelope, openEnvelope } from '../../saves/envelope.js';

const content = resolve(process.argv[2] ?? resolve(import.meta.dirname, '../Assets/StreamingAssets/Ledger'));
const { institutionPacket, applyGrowth } = await import(pathToFileURL(resolve(content, 'Runtime/views/institutions.mjs')));
const read = name => readFileSync(resolve(content, name));
const tables = JSON.parse(read('aurelith.runtime.json'));
for (const table of Object.values(tables)) table.index = new Map(table.rows.map((r,i) => [r.id,i]));
const tablesHash = JSON.parse(read('catalog.json')).find(m => m.id === 'aurelith').hash;
const open = data => openEnvelope(data, {tables, tablesHash}).sim;
const opening = gunzipSync(read('aurelith.opening.gz')).toString();
function reload(sim) {
  const loaded = open(JSON.stringify(makeEnvelope(sim)));
  assert.equal(loaded.world.dayOfWeek, sim.world.dayOfWeek);
  assert.equal(loaded.world.institutionDays, sim.world.institutionDays);
  assert.deepEqual(rows(loaded.world), rows(sim.world));
  return loaded;
}
const rows = w => ({schools:w.schools, workplace:w.workplace, health:w.health,
  police:w.security?.police, home_affairs:w.security?.home_affairs, socsec:w.socsec});

function fixture() {
  const sim = open(opening), w = sim.world;
  assert.equal(w.week, 0);
  assert.ok(w.dims.nNations >= 7);
  const row = () => ({
    level:Array.from({length:w.dims.nNations}, (_,i) => [1,1,1,1,1,5,5][i%7]),
    size:Array.from({length:w.dims.nNations}, (_,i) => [.5,1.8,.9999,1.0001,1,3.4,2.2][i%7])
  });
  w.schools = row(); w.workplace = row(); w.health = row(); w.socsec = row();
  w.security = {police:row(), home_affairs:row()};
  for (let n=0; n<w.dims.nNations; n++) {
    const law = n===5 ? 0 : 2;
    for (const field of ['education','healthSystem','poorRelief','policing','internalSecurity'])
      w.nations[field][n] = law;
    w.politics.law[n*NLG+L.WORKING_HOURS] = law;
  }
  w.diplo.union.fill(-1);
  w.diplo.union[0] = w.diplo.union[1] = 0;
  w.diplo.blocs = [{leader:0, members:[0,1], principles:{advanced_research:2}}];
  return sim;
}

function dotnet(args, input) {
  const result = spawnSync('dotnet', args, {cwd:import.meta.dirname, encoding:'utf8', input});
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stdout+result.stderr);
  return result.stdout.trim().split(/\r?\n/);
}
dotnet(['build','-c','Release']);
let checks = 0, frames = 0;
function compare(reference, native, days, label) {
  const before = JSON.stringify(rows(native.world));
  const packet = institutionPacket(native);
  assert.equal(JSON.stringify(rows(native.world)), before, 'Reading a packet mutated the paused state');
  const results = dotnet(['bin/Release/net8.0/InstitutionChecks.dll'], JSON.stringify({packet,days})+'\n');
  assert.equal(results.length, days.length);
  for (const [i,day] of days.entries()) {
    while ((reference.world.dayOfWeek ?? 0)<day) runInterimDay(reference);
    applyGrowth(native,day,results[i]);
    assert.equal(native.world.dayOfWeek, day);
    assert.equal(native.world.institutionDays, day);
    assert.equal(native.world.week, 0);
    const actual = rows(native.world);
    for (const [name,expected] of Object.entries(rows(reference.world))) {
      for (const field of ['level','size']) {
        assert.deepEqual(actual[name][field], expected[field], label+' day '+day+' '+name+'.'+field);
        checks += expected[field].length;
      }
    }
    frames++;
  }
}

const reference = fixture(), native = fixture();
compare(reference,native,[1,2,3],'daily');
for (const state of Object.values(rows(native.world))) {
  assert.ok(state.size[0] > .5 && state.size[1] < 1.8);
  assert.equal(state.size[2],1);
  assert.equal(state.size[3],1);
  assert.equal(state.size[4],1);
  assert.equal(state.size[5],0);
}
assert.ok(native.world.schools.size[0] > native.world.health.size[0]);
compare(reload(reference),reload(native),[4,5,6],'midweek reload');
compare(fixture(),fixture(),[1,2,3,4,5,6],'continuous');
compare(fixture(),fixture(),[6],'single jump');
const legacy = fixture();
legacy.world.dayOfWeek = 3;
delete legacy.world.institutionDays;
compare(reload(legacy),reload(legacy),[4,5,6],'calendar-only save');
compare(open(opening),open(opening),[1,6],'unmodified opening');
console.log('Institution growth matched '+checks+' size and level values across '+frames+' interim snapshots.');
