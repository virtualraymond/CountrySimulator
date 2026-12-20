import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join,resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { dateOf } from '../../core/state.js';
import { encodeValue,decodeValue } from '../../saves/codec.js';
import { COMMAND_HANDLERS } from '../../core/tick.js';

const root=resolve(process.argv[2]);
const {DESKS,runAiStage}=await import(pathToFileURL(join(root,'Runtime/core/ai/index.js')));
// Isolate the scheduler, weekly observations, central bank and trade. Other desks
// consume one unit each in both runners and issue no orders.
for(const desk of DESKS) if(!['trade_watch','trade_review','central'].includes(desk.id))
  desk.cost=desk.run=()=>1;
execFileSync('dotnet',['build',import.meta.dirname,'-c','Release'],{stdio:'inherit'});
for(const map of ['test5','mid12','aurelith']) {
  const tables=JSON.parse(readFileSync(join(root,map+'.runtime.json')));
  for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  // Treat unclaimed as a scheduled nation here so its separate treasury callback is isolated too.
  for(const row of tables.nations.rows) if(row.playable===false) row.playable=true;
  const opening=JSON.parse(gunzipSync(readFileSync(join(root,map+'.opening.gz'))));
  const world=decodeValue(opening.state), reasons=[],inbox=[];
  world.ai.override={lead:[-1]};
  world.ai.deferred=[{n:0,desk:'trade_watch'}];
  world.nations.banking[0]=3;
  for(let week=0;week<52;week++) {
    world.week=week;
    if(week===4) for(let j=0;j<401;j++) world.ai.deferred.push({n:0,desk:'crisis'});
    world.flows.treasuryOut[0]=week+.5;
    runAiStage({world,tables,date:dateOf(week),scratch:{},handlers:COMMAND_HANDLERS,
      issue:cmd=>inbox.push(cmd),reason:r=>reasons.push({week,...r}),alert:a=>world.alerts.push({week,...a})});
  }
  const actual=JSON.parse(execFileSync('dotnet',[join(import.meta.dirname,'bin/Release/net8.0/NativeAiChecks.dll'),root,map]));
  const expected=JSON.parse(JSON.stringify({ai:encodeValue(world.ai),reasons,alerts:world.alerts,inbox}));
  assert.deepEqual(actual,expected);
  console.log(map,52,'AI weeks',inbox.length,'orders',reasons.length,'reasons');
}
