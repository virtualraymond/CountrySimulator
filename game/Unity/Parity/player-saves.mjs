// Run after the Windows player layout and settlement check. The comparison
// reads the player's own output, including the pre-publication day-six save.
import {readFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import assert from 'node:assert/strict';
import {createSim,runInterimDay,runWeek} from '../../core/tick.js';
import {makeEnvelope,openEnvelope,checkEnvelope} from '../../saves/envelope.js';
import {setupCommand} from '../../ui/screens/setup.js';
import {GAME_VERSION} from '../../worker/host.js';

const root=resolve(process.argv[2]), output=resolve(process.argv[3]);
const read=path=>JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,''));
const capture=name=>read(join(output,'Ledger'+name+'.json'));
const tables=read(join(root,'aurelith.runtime.json'));
for(const t of Object.values(tables))t.index=new Map(t.rows.map((row,i)=>[row.id,i]));
const tablesHash=read(join(root,'catalog.json')).find(m=>m.id==='aurelith').hash;
const opening=capture('Opening'), daily=capture('Daily'), weekly=capture('Weekly');
const {seed,nation}=opening;
assert.equal(opening.tablesHash,tablesHash);
const sim=createSim({tables,tablesHash,seed,network:!!opening.state.trade.network});
sim.inbox.push({...setupCommand(opening.inbox[0].args.difficulty,nation),seq:0});
function compare(actual,expected,path) {
  if(isDeepStrictEqual(actual,expected))return;
  if(actual&&expected&&typeof actual==='object'&&typeof expected==='object') {
    for(const k of new Set([...Object.keys(actual),...Object.keys(expected)]))
      compare(actual[k],expected[k],path+'.'+k);
  }
  throw Error(path+' differs: player '+String(actual).slice(0,65)+' browser '+String(expected).slice(0,65));
}
function check(name,actual,reference) {
  checkEnvelope(actual);
  const expected=makeEnvelope(reference,{nation,gameVersion:GAME_VERSION});
  compare(actual,JSON.parse(JSON.stringify(expected)),name);
  console.log(name,'matched browser save including all arrays, pending commands and random streams');
}
check('Opening',opening,sim);
sim.openingCount=sim.inbox.length;
for(let day=0;day<6;day++)runInterimDay(sim);
check('Day six',daily,sim);
if(process.argv.includes('--restore'))compare(capture('Resumed'),weekly,'Player day-six resume');
for(const [name,source] of [['Week one',sim],['Browser resume from player day six',openEnvelope(daily,{tables,tablesHash}).sim]]) {
  runWeek(source);
  source.world.alerts.splice(0);
  check(name,weekly,source);
}
