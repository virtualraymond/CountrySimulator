import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {MAPS} from '../../ui/session.js';
import {loadTables} from '../../data/load.js';
import {createSim} from '../../core/tick.js';
import {newCampaign} from '../../core/politics/campaigns.js';
import {makeEnvelope} from '../../saves/envelope.js';
import {nativeParameters,orderedValue} from '../Tools/native-data.mjs';

// The packaged adapter uses a copied module tree. Resolve its imports to the
// browser files directly so these checks exercise the current browser model.
const aliases={'./laweffects.js':'ui/kit/laweffects.js','./seats.js':'ui/screens/interests.js',
  './law-columns.js':'ui/screens/laws.js'};
const views=new URL('../Tools/views/',import.meta.url);
const hook=registerHooks({resolve(spec,ctx,next){
  if(ctx.parentURL?.startsWith(views.href)){
    const path=aliases[spec]??(spec.startsWith('../')?spec.slice(3):null);
    if(path)return next(new URL('../../'+path,import.meta.url).href,ctx);
  }
  return next(spec,ctx);
}});
const {laws}=await import('../Tools/views/laws.mjs');
hook.deregister();

const dll=fileURLToPath(new URL('./bin/Release/net8.0/TransactionChecks.dll',import.meta.url));
let failures=0;
function compare(a,b,path='laws'){
  if(typeof a==='object'&&typeof b==='object'&&a&&b){
    assert.equal(Array.isArray(a),Array.isArray(b),path);
    assert.deepEqual(Object.keys(a).sort(),Object.keys(b).sort(),path);
    for(const key of Object.keys(b))compare(a[key],b[key],path+'.'+key);
  }else if(a!==b&&failures++<20)console.log(path,JSON.stringify(a)?.slice(0,64),'expected',JSON.stringify(b)?.slice(0,64));
}
for(const source of MAPS){
  const {tables,hash}=await loadTables([source.tables,source.map].map(path=>new URL('../../'+path,import.meta.url)));
  const sim=createSim({tables,tablesHash:hash,seed:'law-check'});
  const data=Object.fromEntries(Object.entries(tables).map(([name,t])=>[name,{...t,index:Object.fromEntries(t.index)}]));
  const parameters=nativeParameters(tables);
  for(const mode of source.id==='aurelith'?['opening','campaign','demand']:['opening']){
    if(mode==='campaign'){
      const p=sim.world.politics;
      const c=newCampaign(sim.world,0,1,p.law[1]===0?1:0);
      c.phase=1;
      c.setbacks=2;
      c.patron.push(2);
    }
    if(mode==='demand'){
      sim.world.politics.campaign[0]=null;
      sim.world.diplo.impose=[{target:0,leader:1,lg:9,step:1,stage:'open',enacted:0}];
    }
    const input=[data,makeEnvelope(sim),parameters].map(x=>JSON.stringify(x,orderedValue)).join('\n')+'\n';
    const result=spawnSync('dotnet',[dll,'laws'],{input,encoding:'utf8',maxBuffer:128*1024*1024});
    if(result.status!==0)throw Error(result.stderr||String(result.error));
    const expected=JSON.parse(JSON.stringify(laws(sim,0)));
    compare(JSON.parse(result.stdout).laws,expected);
    assert.equal(failures,0);
    console.log(source.id,mode,expected?.groups?.length,'law groups and all details match');
  }
}
