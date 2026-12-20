import { execFileSync } from 'node:child_process';
import { deepStrictEqual } from 'node:assert';
import { resolve, join } from 'node:path';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { loadTables } from '../../data/load.js';
import { decodeValue, encodeValue } from '../../saves/codec.js';
import { COMMAND_HANDLERS } from '../../core/tick.js';

// Exercise stage zero in isolation. No simulation week, stage or clock advances.
const dir = resolve(process.argv[2] ?? resolve(import.meta.dirname, '../Assets/StreamingAssets/Ledger'));
const { tables } = await loadTables(['tables', 'aurelith'].map(s => pathToFileURL(resolve(import.meta.dirname, '../../data', s))));
const opening = JSON.parse(readFileSync(join(dir, 'ch1.json'), 'utf8'));
const {setup, nations, states, mods, dims, week, startYear, progress} = opening.state;
opening.state = {setup, nations, states:{nation:states.nation}, mods, dims, week, startYear, progress, alerts:[]};
const world = decodeValue(opening.state);
const nation=tables.nations.rows[0].id, good=tables.goods.rows[0].id;
const state=tables.states.rows[world.states.nation.indexOf(0)].id;
const foreign=tables.states.rows[world.states.nation.findIndex(n=>n!==0)].id;
const [a,b]=tables.buildings.rows.map(r=>r.id);
const plan = order => ({kind:'set_plan_order',nation,args:{order}});
opening.inbox = [{...plan(['state']),seq:9},{...plan(['industry']),seq:2},
  {kind:'unknown',seq:'15'},{kind:'unknown',seq:9.5},{kind:'unknown',seq:2**53}];
const actions = [{player:{kind:'defer',args:{commands:[plan(['other']),{...plan(['state']),src:'event'}]}}},
  {drain:true},{drain:true},{player:{kind:'missing',seq:44},drain:true},
  {issue:{...plan([]),args:{order:[],receiptId:'ignored'}}},{reload:true}];
const send=(kind,args,id=nation)=>actions.push({player:{kind,nation:id,args},receipt:true,drain:true});
send('progress_setup',{player:nation,difficulty:'hard'});
send('choose_path',{set:'A'});
for(const law of ['planned','market','mixed','traditional','economic_system.market_economy','economic_system.planned_economy',
  'economic_system.mixed_economy','economic_system.traditional_order',null,'other']) send('set_economic_system',{law});
for(const order of [[],['state','state'],['other','hh_staple','industry','state'],['hh_staple'],['bad'],['state',1],{},false,null])
  send('set_plan_order',{order});
for(const kind of ['set_economic_system','set_plan_order','set_decree','set_store_order']){
  send(kind,{},'missing');
  send(kind,undefined);
}
for(const args of [{good,buildingType:'bad'},{good,buildingType:a},{good,buildingType:b},{good,on:false},
  {good,buildingType:a,on:1},{good,on:null},{good,buildingType:b,on:0}]) send('set_decree',args);
send('set_store_order',{state:foreign});
send('set_store_order',{state});
for(const qtyWeek of [5,-1.5,'3',false,null,0,2.5]) send('set_store_order',{state,good,qtyWeek});
send('set_output_mod',{},null);
send('set_output_mod',{state},null);
for(const mult of [0,-1,10,11,3.25,null,false,true,undefined,'','2.2','0xa','0b11','0o7',[],[4],{},'bad'])
  send('set_output_mod',{state,good,mult},null);
actions.push({reload:true},{player:plan(['other']),drain:true});

const opts = {cwd:import.meta.dirname, encoding:'utf8'};
execFileSync('dotnet',['build','-c','Release','--nologo'],{...opts,stdio:'inherit'});
const actual = JSON.parse(execFileSync('dotnet',['bin/Release/net8.0/CommandChecks.dll',dir],
  {...opts,input:JSON.stringify({opening,actions}),maxBuffer:32*1024*1024}));

const inbox=opening.inbox;
const resume=()=>inbox.reduce((next,c)=>Number.isSafeInteger(c.seq)?Math.max(next,c.seq+1):next,0);
let seq=resume();
const issue=cmd=>inbox.push({...cmd,src:cmd.src ?? 'ai'});
const handlers={...COMMAND_HANDLERS,defer(ctx,cmd){cmd.args.commands.forEach(ctx.issue);}};
for (const [i,action] of JSON.parse(JSON.stringify(actions)).entries()) {
  const {player,receipt,drain,reload}=action;
  if(player){
    if(receipt){player.args ??= {};player.args.receiptId='desktop-'+seq;}
    inbox.push({...player,seq:seq++});
  }
  if(action.issue) issue(action.issue);
  if(reload) seq=resume();
  const before=inbox.slice(), reasons=[], receipts=[];
  if(drain) for(const cmd of inbox.splice(0)){
    let rejection;
    const ctx={world,tables,issue,reason:r=>reasons.push({week,...r}),alert(a){
      if(a.kind==='command-rejected') rejection=a.code;
      world.alerts.push({week,...a});
    }};
    if(!handlers[cmd.kind]) ctx.alert({kind:'command-unknown',command:cmd.kind});
    else {
      handlers[cmd.kind](ctx,cmd);
      if(cmd.args?.receiptId && cmd.src!=='ai') receipts.push(cmd.kind.replaceAll('_',' ')+
        (rejection?' declined · '+rejection.replaceAll('_',' '):' accepted'));
    }
  }
  const {econ,planOrder:plan,decrees,storeOrders:stores}=world.nations;
  const expected={before,after:inbox,reasons,receipts,alerts:world.alerts,setup:world.setup,econ:encodeValue(econ),
    plan,decrees,stores,output:encodeValue(world.mods.output)};
  for(const key of Object.keys(expected)) deepStrictEqual(actual[i][key],expected[key],'action '+i+' '+key);
}
console.log(actions.length,'queue, dispatch, receipt and save checks matched browser behavior');
