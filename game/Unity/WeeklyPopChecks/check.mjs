import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { decodeValue } from '../../saves/codec.js';
import { popWeekly } from '../../core/stages/population.js';
import { meta } from '../../core/pop/state.js';

const cwd=import.meta.dirname;
const dir=resolve(process.argv[2] ?? resolve(cwd,'../Assets/StreamingAssets/Ledger'));
const read=name=>readFileSync(resolve(dir,name));
const { weeklyPop }=await import(pathToFileURL(resolve(dir,'Runtime/views/weekly-pop.mjs')));
execFileSync('dotnet',['build','-c','Release','--nologo','-p:NuGetAudit=false'],{cwd,stdio:'inherit'});
for (const { id } of JSON.parse(read('catalog.json'))) {
  const tables=JSON.parse(read(id+'.runtime.json'));
  for (const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const w=decodeValue(JSON.parse(gunzipSync(read(id+'.opening.gz'))).state);
  const m=meta(tables), {nStates:S,nNations:N}=w.dims, G=S*m.nP, cases=[];
  function check(source) {
    function context() {
      const world={...source,pop:structuredClone(source.pop)}, log=[];
      // Verify that every callback sees the correct running totals, even when
      // later states in the same packet are also changing famine status.
      function note(event) {
        const s=tables.states.index.get(event.state??event.actor.id);
        const p=world.pop;
        log.push([event,p.famState[s],p.fedSum[s*m.nP],p.fedSum[(s+1)*m.nP],
          p.subWeeks?.[m.co],p.trafficAcc[s],p.weeksAcc]);
      }
      return {world,tables,reason:note,alert:note,log};
    }
    const a=context(), b=context();
    popWeekly(a);
    const gen=weeklyPop(b), first=gen.next();
    if (!source.pop?.on) {
      assert.ok(first.done);
      assert.deepEqual(a.world.pop,b.world.pop);
      return;
    }
    assert.equal(first.value.phase,'weeklyPop');
    cases.push({packet:first.value.packet,a,b,gen});
  }
  // Use only the columns consumed by this isolated stage.
  const {on,n,fedSum,famState,subWeeks,distress,distressCash,lodgAcc,portAcc,trafficAcc,weeksAcc}=w.pop;
  const base={...w,pop:{on,n,fedSum,famState,subWeeks,distress,distressCash,lodgAcc,portAcc,trafficAcc,weeksAcc}};
  check({...base,pop:{...base.pop,on:0}});
  check({...base,pop:{...base.pop,on:1}});
  const floats=(length,fn)=>Float64Array.from({length},(_,i)=>fn(i));
  const integer=(length,fn)=>Uint8Array.from({length},(_,i)=>fn(i));
  const pop={...base.pop,on:1,n:floats(G*3,i=>i%7/5),weeksAcc:3,
    fedSum:floats(G,i=>i%11/13),famState:integer(S,i=>i%2),subWeeks:integer(G,i=>i%2?255:7),
    trafficAcc:floats(S,i=>i/11),lodgAcc:floats(S,i=>i/29),portAcc:floats(S,i=>i/37),
    pin:{fed:{'*':.37,['*:'+m.ids[0]]:.61,[tables.states.rows[0].id]:.51,
      [tables.states.rows[0].id+':'+m.ids[0]]:.41}}};
  const h={...w.households,wl:floats(G,i=>i%10),heads:floats(G,i=>i%7+1),
    foodFill:floats(G,i=>i%13/14),fE:floats(G,i=>Math.floor(i/m.nP)%3===0 ? .03 : [.2,.4,.8,NaN,-Infinity][i%5])};
  const stress={...base,pop,households:h,health:{food:floats(N,i=>i%3/100),solAdd:floats(G,i=>i%3-1)},
    socsec:{size:floats(N,i=>i%8+.3)},nations:{...w.nations,poorRelief:integer(N,i=>i%4)},
    services:{sold:floats(S*m.nK,i=>i/17)},legs:{used:floats((tables.legs?.rows.length??0)*6,i=>i%19/7),
      portUsed:floats(S,i=>i/31)}};
  check(stress);
  check({...stress,pop:{...pop,subWeeks:null,distress:null,distressCash:null,famState:null,pin:null},
    households:{...h,fE:null},legs:null,health:null,socsec:null});
  // Famine thresholds are inclusive for state shares and strict for groups.
  const heads=floats(G,i=>[15,20,65][i%m.nP]??0), fE=floats(G,i=>[.199,.2,.4][i%m.nP]??1);
  heads.fill(0,m.nP,2*m.nP);
  check({...stress,pop:{...pop,famState:integer(S,i=>i===1?1:0)},
    households:{...h,heads,fE,wl:null},health:null,nations:{poorRelief:[]}});
  const out=execFileSync('dotnet',['bin/Release/net8.0/WeeklyPopChecks.dll',dir,id],
    {cwd,input:cases.map(c=>JSON.stringify(c.packet)).join('\n'),encoding:'utf8',maxBuffer:64*1024*1024});
  const results=out.trim().split('\n').map(line=>JSON.parse(line));
  assert.equal(results.length,cases.length);
  let events=0;
  for (const [i,{a,b,gen}] of cases.entries()) {
    assert.ok(gen.next(results[i]).done);
    assert.equal(b.log.length,a.log.length);
    for (let j=0;j<a.log.length;j++) assert.deepEqual(b.log[j],a.log[j]);
    for (const key in a.world.pop) assert.deepEqual(b.world.pop[key],a.world.pop[key],id+' '+i+' '+key);
    events+=a.log.length;
  }
  console.log(id,cases.length*G,'groups,',events,'ordered callbacks');
}
