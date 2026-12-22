import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {decodeValue,encodeValue} from '../../saves/codec.js';
import {dateOf} from '../../core/state.js';
import * as feeds from '../../core/progress/feeds.js';
import * as losses from '../../core/progress/losses.js';
import * as paths from '../../core/progress/paths.js';
import * as verdict from '../../core/progress/verdict.js';

const dir=process.argv[2], map=process.argv[3]??'aurelith';
const tables=JSON.parse(readFileSync(join(dir,map+'.runtime.json')));
for(const t of Object.values(tables))t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
const env=JSON.parse(gunzipSync(readFileSync(join(dir,map+'.opening.gz'))));
const input=[],expected=[];
for(const [week,mode] of [[0,'opening'],[51,'year'],[15*52,'fork'],[30*52-1,'deadline'],
    [65*52-1,'final'],[20,'default'],[21,'commission'],[17,'collapse'],[22,'risk'],
    [51,'511'],[51,'512'],[51,'1536'],[571,'boundary'],[571,'unordered']]){
  const world=decodeValue(env.state),p=world.progress,reasons=[];
  world.week=week;
  world.setup.player=0;
  world.setup.difficulty=mode==='commission'?0:1;
  if(mode==='default'||mode==='commission'){
    world.credit.defaults.push({nation:0,week:0,kind:'partial'},{nation:0,week,kind:'full'});
  }
  if(['511','512','1536'].includes(mode)){
    const count=Number(mode), sample=world.buildings.find(b=>b.acct && !b.plot);
    while(world.buildings.length<count)world.buildings.push(structuredClone(sample));
    world.buildings.length=count;
    p.pin.inc[0]=1;p.feed.inc[0]=123.25;
    world.households.heads[0]=-2;world.households.heads[1]=0;
    if(world.pop?.famState)world.pop.famState[0]=count===511?0:1;
  }
  if(mode==='boundary'||mode==='unordered'){
    const history=world.credit.defaults;
    for(const prior of mode==='boundary'?[50,51,52]:[52,50,51])
      history.push({nation:0,week:prior,kind:'partial'});
    history.push({nation:1,week,kind:'full'},{nation:0,week,kind:'reschedule'});
    p.defSeen=history.length;
    history.push({nation:0,week,kind:'full'},{nation:0,week,kind:'partial'});
  }
  if(mode==='collapse'||mode==='risk'){
    world.nations.treasury[0]=1;
    p.pin.spendWeek[0]=1;p.feed.spendWeek[0]=100;
    p.pin.unrest[0]=1;p.feed.unrest[0]=56;
    if(mode==='collapse')p.feed.regimeFell[0]=1;
    p.lastOwner[1]=world.states.nation[1]===0?1:0;
  }
  input.push(JSON.stringify({...env,week,state:encodeValue(world)}));
  world.pop?.famState?.fill(0); // Legacy flags in the native input must have no effect.
  const date=dateOf(week,world.startYear);
  const ctx={world,date,tables,reason:r=>reasons.push({week,...r}),alert:a=>world.alerts.push({week,...a})};
  const wasOver=p.over;
  feeds.weekly(ctx);losses.scanDefaults(ctx);losses.regimeCheck(ctx);losses.statesLost(ctx);
  losses.commission(ctx);
  const fire=!!wasOver||!p.over;
  paths.weekly(ctx);verdict.accumulate(ctx);
  if(date.weekOfYear===51){losses.markYear(ctx);paths.yearEnd(ctx);verdict.closeYear(ctx);}
  if(p.over&&!p.scored){verdict.score(ctx,{early:true});p.scored=1;}
  delete p.feed.famineShare; delete p.pin.famineShare; delete p.yearAcc.famineMax;
  expected.push({mode,values:JSON.parse(JSON.stringify(encodeValue({progress:p,verdict:world.verdict,alerts:world.alerts,reasons,fire})))});
}
const actual=execFileSync('dotnet',[join(import.meta.dirname,'bin/Release/net8.0/NativeProgressChecks.dll'),dir,map],
  {input:input.join('\n')+'\n',encoding:'utf8',maxBuffer:256*1024*1024}).trim().split(/\r?\n/).map(line=>JSON.parse(line));
assert.equal(actual.length,expected.length);
for(const [i,{mode,values}] of expected.entries()){
  for(const k of Object.keys(values))assert.deepEqual(actual[i][k],values[k],mode+' '+k);
}
console.log(map,actual.length,'native progress fixtures matched');
