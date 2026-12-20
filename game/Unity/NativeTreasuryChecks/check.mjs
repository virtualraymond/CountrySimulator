import {createSim,COMMAND_HANDLERS} from '../../core/tick.js';
import {dateOf} from '../../core/state.js';
import {run,bandNow} from '../../core/ai/treasury.js';
import {makeEnvelope} from '../../saves/envelope.js';
import {loadTables,loadSource} from '../../data/load.js';
import {canonicalJson} from '../../core/hash.js';
import {GAME_VERSION} from '../../worker/host.js';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';

const sources=['tables','map'].map(s=>new URL('../../tests/fixtures/'+s+'/',import.meta.url));
const {tables,hash}=await loadTables(sources);
const raw=Object.assign({},...(await Promise.all(sources.map(loadSource))).map(s=>s.raw));
for(const key in raw) raw[key].rows=tables[key].rows;
const cases=[canonicalJson(raw)],expected=[];
const dials={B:1,repay:.1,worksOn:.07,k:.2,lag:2};
for(const force of [false,true]) for(const mode of ['normal','auto','unclaimed','preview']) for(const cash of [-100,5,160,300,800]){
  const sim=createSim({tables,tablesHash:hash,seed:'7'});
  const nation=tables.nations.rows[0].id;
  const save=()=>makeEnvelope(sim,{nation,gameVersion:GAME_VERSION});
  const w=sim.world, a=w.ai, reasons=[];
  w.week=55;
  w.nations.treasury[0]=cash;
  a.override={spend:{0:10},q:{0:{jobless:mode==='auto'?.12:.02}}};
  a.worksWeeks[0]=2;
  a.isAI[0]=mode==='normal'?1:0;
  a.shortWeeks[0]=20; a.surplusWeeks[0]=20;
  if(force){
    w.fiscal.on.fill(0);
    w.fiscal.level.fill(1);
    w.fiscal.collect.fill(.95);
    w.nations.debt.fill(0);
    w.nations.education[0]=1;
    w.schools={level:Array(w.dims.nNations).fill(2)};
    w.fiscal.need[12]=20;
    w.nations.revenueYear[0]=120;
    w.nations.tariffExp[0]=-2;
  }
  cases.push(JSON.stringify({mode,dials,save:save()}));
  const ctx={world:w,tables,date:dateOf(w.week,w.startYear),handlers:COMMAND_HANDLERS,
    issue:cmd=>sim.inbox.push({...cmd,src:'ai'}),reason:r=>reasons.push({week:w.week,...r})};
  if(mode==='preview') a.band[0]=bandNow(w,0,dials);
  else run(ctx,0,dials,{works:mode!=='unclaimed',tariff:mode==='auto'?'off':mode==='unclaimed'?'direct':'campaign'});
  expected.push(JSON.parse(JSON.stringify({state:save().state,inbox:sim.inbox,reasons})));
}
const cwd=import.meta.dirname;
if(!process.argv[2])execFileSync('dotnet',['build','-c','Release'],{cwd,stdio:'inherit',windowsHide:true});
const out=execFileSync('dotnet',[process.argv[2]??'bin/Release/net8.0/NativeTreasuryChecks.dll'],{
  cwd,input:cases.join('\n')+'\n',encoding:'utf8',windowsHide:true,maxBuffer:32*1024*1024
});
const actual=out.trim().split(/\r?\n/).map(s=>JSON.parse(s));
assert.equal(actual.length,expected.length);
for(let i=0;i<actual.length;i++) assert.deepEqual(actual[i],expected[i]);
console.log('Native treasury matched',actual.length,'decisions,',actual.flatMap(r=>r.inbox).length,'orders and',actual.flatMap(r=>r.reasons).length,'reasons');
