import {spawnSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {MAPS} from '../../ui/session.js';
import {loadTables} from '../../data/load.js';
import {createSim} from '../../core/tick.js';
import {makeEnvelope} from '../../saves/envelope.js';
import {nativeParameters,orderedValue} from '../Tools/native-data.mjs';
// The generated browser reference places worker/detail.js beside views/.
const {recordOverseas,transport}=await import(pathToFileURL(resolve(process.argv[2],'Runtime/views/transport-ui.mjs')));

const dll=fileURLToPath(new URL('./bin/Release/net8.0/TransportViewChecks.dll',import.meta.url));
for(const map of MAPS) {
  if(process.argv.length>3 && !process.argv.slice(3).includes(map.id)) continue;
  const {tables,hash}=await loadTables([map.tables,map.map].map(p=>new URL('../../'+p,import.meta.url)));
  const sim=createSim({tables,tablesHash:hash,seed:'transport-check'});
  const w=sim.world;
  const data=Object.fromEntries(Object.entries(tables).map(([table,t])=>[table,{table,schemaVersion:1,rows:t.rows,index:Object.fromEntries(t.index)}]));
  w.legs.held=Float64Array.from({length:w.dims.nStates*4},(_,i)=>i%11+0.25);
  w.legs.shortPts=Float64Array.from({length:w.dims.nStates*3},(_,i)=>i*5.2);
  w.legs.over=Float64Array.from({length:tables.legs.rows.length*6},(_,i)=>i%13);
  const input=JSON.stringify({save:makeEnvelope(sim),data,parameters:nativeParameters(tables)},orderedValue);
  const result=spawnSync('dotnet',[dll],{input,encoding:'utf8',maxBuffer:200*1024*1024});
  if(result.status!==0) throw Error(result.stderr||String(result.error));
  const actual=JSON.parse(result.stdout);
  for(let week=0;week<=54;week++) {
    w.week=week;
    w.nations.par[0]=1+week/100;
    recordOverseas(sim);
  }
  recordOverseas(sim);
  assert.deepEqual(actual.none,{});
  for(const route of ['freight','overseas']) {
    const reference=JSON.parse(JSON.stringify(transport(sim,0,route)));
    assert.deepEqual(actual['ui/'+route],reference);
    console.log(map.id,route,'matches including rolling history and populated bottlenecks');
  }
}
