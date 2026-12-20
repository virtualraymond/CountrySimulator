import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {MAPS} from '../../ui/session.js';
import {loadTables} from '../../data/load.js';
import {createSim} from '../../core/tick.js';
import {makeEnvelope} from '../../saves/envelope.js';
import {nativeParameters,orderedValue} from '../Tools/native-data.mjs';
import {walkPrice,walkBuilding,walkService,finishActs} from '../../worker/why-walks.js';

const dll=fileURLToPath(new URL('./bin/Release/net8.0/WhyWalkChecks.dll',import.meta.url));
for(const map of MAPS.filter(m=>['test5','mid12','aurelith'].includes(m.id))) {
  const {tables,hash}=await loadTables([map.tables,map.map].map(p=>new URL('../../'+p,import.meta.url)));
  const sim=createSim({tables,tablesHash:hash,seed:'why-walks'});
  const w=sim.world, m=w.markets;
  const data=Object.fromEntries(Object.entries(tables).map(([table,t])=>[table,{table,schemaVersion:1,rows:t.rows,index:Object.fromEntries(t.index)}]));
  const cases=[];
  for(let s=0;s<Math.min(3,w.dims.nStates);s++){
    cases.push({n:0,s,service:'haulage'});
    for(let g=0;g<Math.min(12,w.dims.nGoods);g++){
      const i=s*w.dims.nGoods+g;
      const basis=m.base?.[i]??tables.goods.rows[g].basePrice??1;
      m.price[i]=basis*[1.5,.6,1][g%3];
      m.band[i]=g===0?1:0;
      m.demand[i]=15; m.supply[i]=g%3===1?25:5;
      cases.push({n:g%3===1?w.states.nation[s]:-1,s,g});
    }
  }
  for(let b=0;b<Math.min(15,w.buildings.length);b++){
    const x=w.buildings[b];
    x.acct.revenue=203; x.acct.inputs=108; x.acct.wages=29;
    x.run=b%2?.5:1;
    cases.push({n:-1,b});
  }
  const input=JSON.stringify({save:makeEnvelope(sim),data,parameters:nativeParameters(tables),cases},orderedValue);
  const result=spawnSync('dotnet',[dll],{input,encoding:'utf8',maxBuffer:200*1024*1024});
  if(result.status!==0) throw Error(result.stderr||String(result.error));
  const actual=JSON.parse(result.stdout);
  cases.forEach(({n:me,s,g,b,service},i)=>{
    const out={links:[],also:[],acts:[]},env={sim,me};
    if(b!=null) walkBuilding(env,w.buildings[b],out);
    else if(service) walkService(env,s,service,out);
    else walkPrice(env,s,g,out);
    finishActs(out);
    assert.deepEqual(actual[i],JSON.parse(JSON.stringify(out)));
  });
  console.log(map.id,cases.length,'explanations matched browser links, actions and stops');
}
