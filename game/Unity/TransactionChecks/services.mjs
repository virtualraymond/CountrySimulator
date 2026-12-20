import {nativeParameters,orderedValue} from '../Tools/native-data.mjs';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {MAPS} from '../../ui/session.js';
import {loadTables} from '../../data/load.js';
import {createSim, runInterimDay} from '../../core/tick.js';
import {outputs} from '../../core/progress/public.js';
import {aiSwitch,target,fund} from '../../core/fiscal/works.js';
import {makeEnvelope} from '../../saves/envelope.js';

const dll = process.argv[2] ?? fileURLToPath(new URL('./bin/Release/net8.0/TransactionChecks.dll', import.meta.url));
for (const source of MAPS.filter(x => ['test5','aurelith'].includes(x.id))) {
  const {tables} = await loadTables([source.tables, source.map].map(path => new URL('../../' + path, import.meta.url)));
  for(const spell of [1,0]){
  const sim = createSim({tables,seed:'services'});
  const {world:w} = sim;
  w.week = 3;
  for(let i=0;i<6;i++) runInterimDay(sim);
  delete w.bureau;
  const office = w.buildings.find(b => b.type === 'government_offices');
  if (office) Object.assign(office,{staffFill:.5,inFill:[.6,.75],runPlan:.8,run:.75});
  w.fiscal.uCount[0]=1;
  w.fiscal.uRing[0]=.1;
  w.fiscal.uOverride.fill(0);
  w.fiscal.auto[0]=source.id === 'test5' ? 0 : 1;
  w.nations.spell[0]=spell;
  if(!spell){
    w.fiscal.auto[0]=1;
    w.fiscal.level[8]=1;
    const s=w.states.nation.findIndex(x=>x===0);
    w.fiscal.uOverride[s]=.5;
    w.households.labour[s]=10000;
  }
  w.flows.taxWeek[0]=20;
  w.sites.push({state:0,owner:0,ownerType:4,purpose:'works',cost:100,weeks:5,cash:1,crewWeeks:5,workDone:0});
  const result=spawnSync('dotnet',[dll,'services'],{encoding:'utf8',maxBuffer:256*1024*1024,
    input:[tables,makeEnvelope(sim),nativeParameters(tables)].map(x=>JSON.stringify(x,orderedValue)).join('\n')+'\n'});
  if(result.status!==0)throw Error(result.stderr || String(result.error));
  const [save,got]=result.stdout.trim().split(/\r?\n/).map(s=>JSON.parse(s));
  const reasons=[];
  const ctx={...sim,reason:r=>reasons.push({week:w.week,...r}),alert:a=>w.alerts.push({week:w.week,...a})};
  outputs(ctx);
  aiSwitch(ctx,0);
  target(ctx,0);
  fund(ctx,0,1);
  const expected=JSON.parse(JSON.stringify(makeEnvelope(sim)));
  for(const key of Object.keys(expected.state)) assert.deepEqual(save.state[key],expected.state[key],key);
  assert.deepEqual(got,reasons);
  if(!spell)assert.ok(w.sites.length>1);
  console.log(source.id,spell?'default funding':'site creation and bonds','passed');
  }
}
