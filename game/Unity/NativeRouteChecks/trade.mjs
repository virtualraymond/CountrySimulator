import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {loadTables} from '../../data/load.js';
import {createSim} from '../../core/tick.js';
import {MAPS} from '../../ui/session.js';
import {nativeParameters} from '../Tools/native-data.mjs';
import {encodeValue} from '../../saves/codec.js';
import {createHistory} from '../../worker/history.js';
import {isDeepStrictEqual} from 'node:util';

// Pass a private UI revision while the presentation and simulation branches are separate.
const cwd=import.meta.dirname,ref=process.argv[2];
const src=ref?execFileSync('git',['show',ref+':game/Unity/Tools/views/trade.mjs'],{cwd,encoding:'utf8'}):
  readFileSync(new URL('../Tools/views/trade.mjs',import.meta.url),'utf8');

if(!src.includes('journal.tradeRecords')) throw Error('Select the Trade UI branch revision, for example 6eabc4ce');
const source=src.replace("import * as journal from './interface.mjs';","export let journal={};")
  .replace(/from '\.\.\//g, "from '"+new URL('../../',import.meta.url).href);
const {trade,journal}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
execFileSync('dotnet',['build','-c','Release'],{cwd,windowsHide:true});
function check(a,b,path='trade'){
  if(isDeepStrictEqual(a,b))return;
  if(a && b && typeof a==='object' && typeof b==='object')
    for(const k of new Set([...Object.keys(a),...Object.keys(b)]))check(a[k],b[k],path+'.'+k);
  throw Error(path+' actual '+JSON.stringify(a)?.slice(0,100)+' expected '+JSON.stringify(b)?.slice(0,100));
}
for(const map of MAPS.filter(m=>!process.argv[3]||process.argv.slice(3).includes(m.id))){
  const {tables,hash}=await loadTables([map.tables,map.map].map(path=>new URL('../../'+path,import.meta.url)));
  const sim=createSim({tables,tablesHash:hash,seed:'7'});
  const {world:w}=sim, player=w.states.nation[0], nation=tables.nations.rows[player].id;
  const raw={},ids={};
  for(const [table,{rows}] of Object.entries(tables)){
    raw[table]={table,rows,schemaVersion:1};
    ids[table]=rows.map(r=>r.id);
  }
  const parameters=nativeParameters(tables);
  const reasons=[];
  for(const changed of [false,true]){
    if(changed){
      for(let g=0;g<w.dims.nGoods;g++){
        w.markets.supply[g]=g%2?0:66;
        w.markets.demand[g]=g%2?42:0;
      }
      const good=ids.goods[1];
      sim.inbox.push({kind:'setTariffLevel',nation,args:{good,dir:'import',level:3}},
        {kind:'tariffException',nation,args:{kind:'embargo',good}});
      w.trade.overrides.push({kind:'guarantee',nation,good,until:26});
      reasons.push({week:0,kind:'finance',act:'guarantee',actor:{id:nation},target:{id:good},amount:7});
      const route=w.trade.routes.find(r=>r.src>=0&&r.dst>=0);
      if(route){
        route.flow=1e6; route.avg=42;
        reasons.push({week:0,kind:'trade',act:'start',target:{type:'good',id:ids.goods[route.good]},
          where:{from:ids.states[route.src],to:ids.states[route.dst]}});
      }
    }
    const hist=createHistory({dims:w.dims});
    hist.push({week:w.week,reasons,arrays:{}});
    journal.tradeRecords=(_,query)=>hist.reasons(query);
    const save={format:'lon-save',saveVersion:1,gameVersion:'test',tablesHash:null,
      seed:'7',rng:{seed:'7',streams:{}},week:w.week,inbox:sim.inbox,ids,state:encodeValue(w)};
    const actual=JSON.parse(execFileSync('dotnet',['bin/Release/net8.0/NativeRouteChecks.dll'],{
      cwd,windowsHide:true,input:JSON.stringify({tables:raw,save,parameters,reasons,player}),maxBuffer:500000000
    }));
    const expected=JSON.parse(JSON.stringify(trade(sim,player)));
    check(actual,expected);
    console.log(map.id,changed?'orders':'opening',actual.desk.length,'desk rows',actual.live.length,'live routes');
  }
}
