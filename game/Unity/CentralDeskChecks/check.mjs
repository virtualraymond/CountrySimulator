import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { run } from '../../core/ai/central.js';
import { COMMANDS, GATE } from '../../core/finance/centralbank.js';

const content=resolve(process.argv[2] ?? resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const {centralDesk}=await import(pathToFileURL(resolve(content,'Runtime/views/central-desk.mjs')));
function dotnet(args,input) {
  const result=spawnSync('dotnet',args,{cwd:import.meta.dirname,encoding:'utf8',input});
  if (result.error) throw result.error;
  if (result.status) throw Error(result.stdout+result.stderr);
  return result.stdout.trim();
}
const tables={nations:{rows:[{id:'test'},{id:'other'}],index:new Map([['test',0],['other',1]])},
  techs:{rows:[{id:GATE.LIMITS}],index:new Map([[GATE.LIMITS,0]])}};
function fixture(o) {
  const a={qIn:new Float64Array([0,0,0,0,.01,.05,.06,0]),override:{q:{1:o.q}},
    stuckWeeks:[0,o.weeks??52],stuck:[0,o.stuck??0],limMonth:[0,o.month??-1],
    recent:[[],Array.from({length:20},(_,week)=>({week}))]};
  const c={rate:[0,.02],rateTarget:[0,o.rate??.05],manual:[0,o.manual??0],limitFactor:[0,o.factor??1]};
  const world={week:1000,ai:a,central:o.absent?null:c,
    banks:o.noBanks?null:{failures:[0,o.failed?1:0],noFailUntil:[0,o.until??585]},
    nations:{banking:[0,o.off?1:3],standard:[0,o.gold?2:0],tech:[0,o.noTech?0:1]}};
  const events=[];
  const observe=value=>events.push({value,month:a.limMonth[1],stuck:a.stuck[1],manual:c.manual[1]});
  const ctx={world,tables,date:{year:1836,month:0,monthEnd:!!o.end},handlers:o.noHandlers?{}:COMMANDS,
    reason:observe,issue:cmd=>{observe(cmd); COMMANDS[cmd.kind](ctx,cmd);}};
  if (o.noIssue) delete ctx.issue;
  return {ctx,events,d:{stance:o.growth?'growth':'guardian',r:o.r??0}};
}
const cases=[{absent:true},{off:true},{noTech:true},{noBanks:true},{noIssue:true},{noHandlers:true},
  {rate:.04},{rate:.04+1e-12},{rate:.04+1.1e-12},{rate:.042,manual:1},
  {rate:.0425-1e-12,manual:1},{rate:.0425-2e-12,manual:1},{rate:.0425,manual:1},
  {stuck:1},{weeks:51},{weeks:53},{factor:1.25},{factor:1.25+1e-10},
  {month:1836*12-1},{month:1836*12-1,end:true},{month:1836*12,end:true}];
for (const growth of [true,false]) for (const gold of [true,false])
  for (const until of [584,585]) for (const lendGrowth of [-.11,.1,.1000001,.4])
    for (const priceRise of [-.2,.018,.4]) cases.push({gold,growth,until,failed:true,
      q:{priceRise,lendGrowth,goldLost:.125,jobless:'ignored'},r:-.005,factor:1.22});
dotnet(['build','-c','Release']);
const trials=cases.map(o=>{
  const f=fixture(o), gen=centralDesk(f.ctx,1,f.d);
  const {phase,packet}=gen.next().value;
  assert.equal(phase,'centralDesk');
  return {f,gen,packet};
});
const input=trials.map(t=>JSON.stringify(t.packet)).join('\n');
const results=dotnet(['bin/Release/net8.0/CentralDeskChecks.dll'],input).split(/\r?\n/);
assert.equal(results.length,cases.length);
let commands=0,reasons=0;
trials.forEach(({f,gen},i)=>{
  const expected=fixture(cases[i]), label=JSON.stringify(cases[i]);
  const units=run(expected.ctx,1,expected.d);
  assert.deepEqual(gen.next(JSON.parse(results[i])),{done:true,value:units},label);
  assert.deepEqual(f.events,expected.events,label);
  assert.deepEqual(f.ctx.world,expected.ctx.world,label);
  for (const event of f.events) if (event.value.kind==='ai') reasons++; else commands++;
});
console.log('CentralDeskChecks:',cases.length,'cases,',commands,'commands and',reasons,'reasons matched.');
