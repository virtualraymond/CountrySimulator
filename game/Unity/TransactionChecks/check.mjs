import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {MAPS} from '../../ui/session.js';
import {loadTables} from '../../data/load.js';
import {createSim, runInterimDay} from '../../core/tick.js';
import {advanceServices} from '../../core/progress/public.js';
import {stepSize} from '../../core/fiscal/socialSecurity.js';
import {makeEnvelope} from '../../saves/envelope.js';

const dll = fileURLToPath(new URL('./bin/Release/net8.0/TransactionChecks.dll', import.meta.url));
for (const source of MAPS.filter(x => ['test5','aurelith'].includes(x.id))) {
  const {tables} = await loadTables([source.tables, source.map].map(path => new URL('../../' + path, import.meta.url)));
  const data = Object.fromEntries(['nations','techs','startNations','professions']
    .filter(name => tables[name]).map(name => [name,{rows:tables[name].rows}]));
  for (const day of [0,3]) {
    const sim = createSim({tables, seed:'transactions'});
    const {world:w} = sim;
    w.week = 3;
    if (day) {
      w.dayOfWeek = day;
      delete w.institutionDays;
      delete w.socsec;
      delete w.security;
      delete w.workplace;
    }
    w.nations.education[0] = 1;
    w.nations.healthSystem[0] = 2;
    w.nations.poorRelief[0] = 2;
    w.schools = {level:Array(w.dims.nNations).fill(3),size:Array(w.dims.nNations).fill(1.25)};
    w.diplo = {blocs:[{leader:0,principles:{advanced_research:2}}],union:[0,...Array(w.dims.nNations-1).fill(-1)]};
    const result = spawnSync('dotnet',[dll],{encoding:'utf8',maxBuffer:256*1024*1024,
      input:JSON.stringify(data)+'\n'+JSON.stringify(makeEnvelope(sim))+'\n'});
    if (result.status !== 0) throw Error(result.stderr || String(result.error));
    const lines = result.stdout.trim().split(/\r?\n/);
    assert.equal(lines.length,7-day);
    const late=[];
    for (let i=day;i<=6;i++) {
      const got = JSON.parse(lines[i-day]);
      if (i<6) {
        runInterimDay(sim);
        late.push({kind:'late'+i});
        assert.equal(got.openingCount,1);
        assert.deepEqual(got.inbox,[{kind:'opening'},...late]);
      } else {
        advanceServices(w,tables,1);
        stepSize(w,tables,1);
        w.week++;
        delete w.dayOfWeek;
        delete w.institutionDays;
        assert.equal(got.openingCount,undefined);
        assert.deepEqual(got.inbox,[{kind:'ai'},...late]);
      }
      delete got.state.test;
      const expected=JSON.parse(JSON.stringify(makeEnvelope(sim)));
      assert.deepEqual(got.state,expected.state);
      if (i<6) assert.deepEqual(got.rng,expected.rng);
    }
    console.log(source.id,day,'through close, reloads and rollback passed');
  }
}
