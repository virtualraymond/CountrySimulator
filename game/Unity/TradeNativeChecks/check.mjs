import {nativeParameters,orderedValue} from '../Tools/native-data.mjs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {MAPS} from '../../ui/session.js';
import {loadTables} from '../../data/load.js';
import {createSim} from '../../core/tick.js';
import {makeEnvelope} from '../../saves/envelope.js';
import {decodeValue} from '../../saves/codec.js';
import {COMMANDS,chargeTariff,paySubsidy,chargeExportTariff,expireOverrides,payAcross} from '../../core/trade/tariffs.js';
import {ensureCentres,sizeCentres} from '../../core/trade/centre.js';
import {noteTrade,roll} from '../../core/trade/book.js';
import {weekly,sellTo,buyFrom} from '../../core/trade/overseas.js';

const dll=fileURLToPath(new URL('./bin/Release/net8.0/TradeNativeChecks.dll',import.meta.url));
for(const map of MAPS.filter(m=>['test5','mid12','aurelith'].includes(m.id))) {
  const {tables,hash}=await loadTables([map.tables,map.map].map(p=>new URL('../../'+p,import.meta.url)));
  const sim=createSim({tables,tablesHash:hash,seed:'trade-check'});
  const {world:w}=sim,week=w.week=3,reasons=[];
  const ctx={...sim,reason:r=>reasons.push({week,...r}),alert:a=>w.alerts.push({week,...a})};
  const nation=tables.nations.rows[0].id,good=tables.goods.rows[1].id;
  const orders=[
    {kind:'setTariff',nation,args:{level:0}},
    {kind:'setTariffLevel',nation,args:{dir:'export',good,level:1}},
    {kind:'setTariffLevel',nation,args:{dir:'import',good,level:-2}},
    {kind:'tariffException',nation,args:{good,kind:'embargo'}},
    {kind:'override',nation,args:{kind:'embargo',target:tables.nations.rows[1].id,weeks:2}}
  ];
  if(tables.legs?.rows.length) w.trade.overrides.push({nation,kind:'close_leg',leg:tables.legs.rows[0].id,until:week});
  const data=Object.fromEntries(Object.entries(tables).map(([table,t])=>[table,{table,schemaVersion:1,rows:t.rows,index:Object.fromEntries(t.index)}]));
  const lots=[];
  const o=w.continent.overseas;
  if(o) for(const side of [1,-1]) {
    const i=o.side.findIndex(x=>x===side);
    if(i>=0) lots.push({r:Math.floor(i/w.dims.nGoods),g:i%w.dims.nGoods,side});
  }
  const input=JSON.stringify({save:makeEnvelope(sim),data,orders,lots,parameters:nativeParameters(tables)},orderedValue);
  const result=spawnSync('dotnet',[dll],{input,encoding:'utf8',maxBuffer:200*1024*1024});
  if(result.status!==0) throw Error(result.stderr||String(result.error));
  const actual=JSON.parse(result.stdout);
  ensureCentres(w,tables);
  for(const cmd of orders) COMMANDS[cmd.kind](ctx,cmd);
  expireOverrides(ctx);
  weekly(ctx);
  chargeTariff(ctx,0,123.456,.1,1);
  paySubsidy(ctx,0,0,321.654,.2,1,'import');
  chargeExportTariff(ctx,0,0,42,.15,1);
  noteTrade(w,0,1,1,19.23);
  sizeCentres(ctx);
  roll(w,0);

  for(const {r,g,side} of lots) {
    if(side>0) sellTo(ctx,r,g,13.25,0);
    else buyFrom(ctx,r,g,26003.125,0);
  }
  payAcross(ctx,4,0,4,1,123.45,'redeem');

  const idx=w.buildings.findLastIndex(b=>b.type==='trade_centre');
  if(idx>=0) w.buildings.splice(idx,1);
  ensureCentres(w,tables);
  const save=makeEnvelope(sim);
  assert.deepEqual(actual.rng,save.rng.streams);
  assert.deepEqual(actual.reasons,reasons);
  for(const key of Object.keys(save.state))
    assert.deepEqual(decodeValue(actual.state[key]),decodeValue(save.state[key]));
  console.log(map.id,'native trade matched all state columns, reasons, alerts and RNG');
}
