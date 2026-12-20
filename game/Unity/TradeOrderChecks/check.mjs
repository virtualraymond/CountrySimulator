import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { decodeValue } from '../../saves/codec.js';
import { COMMANDS, TARIFF_LAW_IDS } from '../../core/trade/tariffs.js';

const source=readFileSync(new URL('../Tools/views/trade-orders.mjs',import.meta.url),'utf8')
  .replaceAll("from '../core/","from '"+new URL('../../core/',import.meta.url).href);
const {tradeOrders}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const cwd=import.meta.dirname;
const dir=resolve(process.argv[2]??resolve(cwd,'../Assets/StreamingAssets/Ledger'));
const read=name=>readFileSync(resolve(dir,name));
execFileSync('dotnet',['build','-c','Release','--nologo','-p:NuGetAudit=false'],{cwd,stdio:'inherit'});
let count=0,success=0;
const refusals=new Set(),accepted=new Set();
for (const {id} of JSON.parse(read('catalog.json'))) {
  const tables=JSON.parse(read(id+'.runtime.json'));
  for(const t of Object.values(tables))t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const w=decodeValue(JSON.parse(gunzipSync(read(id+'.opening.gz'))).state);
  const cases=[],nat=w.nations,owner=s=>w.states.nation[tables.states.index.get(s)];
  const row=tables.legs.rows.find(x=>owner(x.from)>=0);
  const n=owner(row.from),t=(n+1)%w.dims.nNations,leg=row.id;
  const nation=tables.nations.rows[n].id,target=tables.nations.rows[t].id;
  const good=tables.goods.rows[0].id,state=row.from,foreign=tables.states.rows.find(s=>owner(s.id)!==n).id;
  const remote=tables.legs.rows.find(x=>owner(x.from)!==n && owner(x.to)!==n);
  const index=n*w.dims.nGoods;
  function check(kind,args,opts={}) {
    const {age=13,law=1,player=false,bloc=false}=opts;
    const cmd={kind,args,nation:opts.nation??nation};
    const week=73;
    function context() {
      const events=[];
      const nations={};
      for(const key of ['tariffLevel','tariffImp','tariffExp','tariffImpWk','tariffExpWk']) nations[key]=nat[key].slice();
      nations.tariffLevel[n]=law;
      for(const key of ['tariffImp','tariffExp']) {
        nations[key][index]=1;
        nations[key][index+1]=-2;
        nations[key+'Wk'][index]=week-age;
      }
      const overrides=[{kind:'close_leg',nation,leg,from:1,until:2},
        {kind:'embargo',nation:target,target:nation,good,from:3,until:4},
        {kind:'guarantee',nation,good,state,from:5,until:6},{kind:'embargo',nation,target,good:null,from:6,until:7}];
      const exceptions=[{nation,good,kind:'embargo'},{nation:target,good,kind:'embargo'}];
      const world={week,dims:w.dims,nations,states:w.states,trade:opts.noTrade?null:{overrides,exceptions},
        legs:{closed:new Uint8Array(tables.legs.rows.length).fill(1)},setup:{player:player?n:-1},politics:{},
        ai:{aimed:[{n},{n:t}]},diplo:{warPts:[{importer:n},{importer:t}],union:bloc?{[n]:n}:null,
          blocs:[{leader:n,members:[n,t],principles:{market_unification:1}}]}};
      return {world,tables,events,alert:a=>events.push(a),reason:r=>events.push(r),overrides,exceptions};
    }
    const actual=context(),expected=context();
    COMMANDS[kind](expected,cmd);
    const driver=tradeOrders(actual,cmd),first=driver.next();
    assert.equal(first.value.phase,'tradeOrders');
    cases.push({packet:first.value.packet,verify:reply=>{
      assert.ok(driver.next(reply).done);
      assert.deepStrictEqual(actual.events,expected.events);
      assert.deepStrictEqual(actual.world,expected.world);
      for(const key of ['overrides','exceptions']) {
        const before=actual[key],after=actual.world.trade?.[key];
        assert.equal(before===after,expected[key]===expected.world.trade?.[key]);
        if(after) assert.deepStrictEqual(after.map(x=>before.indexOf(x)),
          expected.world.trade[key].map(x=>expected[key].indexOf(x)));
      }
      if(expected.events.length) refusals.add(expected.events[0].code);
      else {success++;accepted.add(kind);}
      count++;
    }});
  }
  for(const kind of Object.keys(COMMANDS)) {
    check(kind,undefined,{nation:0});
    check(kind,{},{nation:'unknown'});
    check(kind,undefined);
  }
  for(const on of [true,false,1,'true',null]) check('debug_free_freight',{on});
  check('debug_free_freight',{on:true},{noTrade:true});
  for(const level of [...TARIFF_LAW_IDS,0,1,2,3,.5,null,true,'2']) {
    check('setTariff',{level});
    check('setTariff',{level},{player:true});
  }
  for(const kind of [null,'embargo','subsidise',true,NaN,undefined]) check('tariffException',{good,kind});
  for(const dir of ['import','export']) {
    for(const level of [-4,-3,-2,-1,0,1,2,3,4,1.5,'0',null,true]) {
      check('setTariffLevel',{good,dir,level});
      check('setTariffLevel',{good,dir,level},{law:0});
    }
    for(const age of [0,1,2,12,13,14,1000073]) {
      check('setTariffLevel',{good,dir,level:2},{age});
      check('setTariffLevel',{good,dir,level:1},{age});
    }
  }
  check('setTariffLevel',{good,dir:'in',level:2});
  for(const cancel of [null,0,1,2,3,4,1.5,'0']) check('override',{cancel});
  for(const weeks of [null,0,1,13,26,27,1.5,'3',NaN]) check('override',{kind:'guarantee',state,good,weeks});
  for(const kind of ['bad','embargo','export_ban','guarantee','close_leg']) {
    for(const args of [{},{good,state,target,leg},{good:'bad'},{state:foreign},{state:'bad'},{state},{target},
      {target:nation},{target,good},{leg:remote?.id},{leg:'bad'}]) check('override',{kind,...args});
  }
  check('override',{kind:'embargo',target},{bloc:true});
  const input=cases.map(c=>JSON.stringify(c.packet)).join('\n')+'\n';
  const replies=execFileSync('dotnet',['bin/Release/net8.0/TradeOrderChecks.dll',dir,id],{cwd,input,encoding:'utf8'})
    .trim().split(/\r?\n/);
  assert.equal(replies.length,cases.length);
  cases.forEach((c,i)=>c.verify(JSON.parse(replies[i])));
}
assert.equal(accepted.size,5);
assert.equal(refusals.size,16);
console.log({count,success,refusals:[...refusals]});
