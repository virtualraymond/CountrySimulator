// node Unity/NativeOrderChecks/campaign.mjs CONTENT [weeks=6] [map=aurelith] [--network] [--reload] [--trace] [--trace-week=N]
// Always exercise the opening orders, deferred orders and timers from Parity/campaign-week.
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {createInterface} from 'node:readline';
import {gunzipSync} from 'node:zlib';
import {COMMAND_HANDLERS as historicalHandlers,runWeekDays} from '../../core/tick.js';
const {buyLicence: retiredPurchase, ...COMMAND_HANDLERS}=historicalHandlers;
import {createLedger} from '../../core/ledger.js';
import {PHASE2_CHECKS} from '../../core/trade/checks.js';
import {PHASE3_CHECKS} from '../../core/finance/checks.js';
import {decodeTyped} from '../../saves/codec.js';
import {openEnvelope,makeEnvelope} from '../../saves/envelope.js';
import {compare} from '../NativeChecks/compare.mjs';

const network=process.argv.includes('--network'),reload=process.argv.includes('--reload'),trace=process.argv.includes('--trace');
const traceWeek=Number(process.argv.find(arg=>arg.startsWith('--trace-week='))?.split('=')[1]);
const args=process.argv.slice(2).filter(x=>!x.startsWith('--'));
const content=resolve(args[0]),weeks=Number(args[1]??6),map=args[2]??'aurelith';
assert.match(map,/^[a-z0-9_-]+$/);
assert.ok(Number.isInteger(weeks)&&weeks>=2&&weeks<=52);
const json=path=>JSON.parse(readFileSync(path,'utf8'));
const tables=json(join(content,map+'.runtime.json'));
for(const table of Object.values(tables))table.index=new Map(table.rows.map((r,i)=>[r.id,i]));
const tablesHash=json(join(content,'catalog.json')).find(x=>x.id===map).hash;
const opening=JSON.parse(gunzipSync(readFileSync(join(content,map+'.opening.gz'))));
assert.equal(opening.tablesHash,tablesHash);
if(network) opening.state.trade.network=true;
opening.nation??=tables.nations.rows.find(n=>n.playable!==false&&n.id!=='unclaimed').id;
const {nation,gameVersion}=opening;
{
  const index=tables.nations.index.get(nation);
  const s=tables.states.rows[decodeTyped(opening.state.states.nation).indexOf(index)].id;
  opening.state.events.timers.push(
    {week:0,nation:index,kind:'setBankRate',args:{auto:true}},
    {week:0,nation,kind:'set_store_order',args:{state:s,good:tables.goods.rows[0].id,qtyWeek:0}},
    {week:0,nation:index,kind:'missing-timer',args:{}},
    {week:1,nation,kind:'setBankRate',args:{rate:3}},
    {week:3,nation:index,kind:'setBankRate',args:{auto:true}});
}
let {sim}=openEnvelope(opening,{tables,tablesHash});
const schedule={};
{
  const state=tables.states.rows.find((s,i)=>sim.world.states.nation[i]===tables.nations.index.get(nation)).id;
  const good=tables.goods.rows[0].id;
  const building=sim.world.buildings.find(b=>!b.plot&&!b.closed&&sim.world.states.nation[b.state]===tables.nations.index.get(nation));
  const target=building.id;
  const partner=tables.nations.rows.find(x=>x.id!==nation&&x.playable!==false).id;
  const command=(kind,args)=>({kind,args,nation});
  schedule[0]=[
    command('progress_setup',{player:nation,difficulty:'standard'}),
    command('set_plan_order',{order:['industry','industry']}),
    command('setBankRate',{rate:.05}),command('setLendingLimit',{factor:1}),
    command('set_works_pause',{paused:true}),command('set_works',{level:1,on:true}),
    command('set_store_order',{state,good,qtyWeek:2}),command('set_decree',{good,on:false}),
    command('set_output_mod',{state,good,mult:1}),command('set_economic_system',{law:'unknown'}),
    command('choose_path',{set:'A'}),command('set_plan_order',{order:['state','other']}),
    command('debug_free_freight',{on:true}),command('set_private_ban',{on:false}),
    command('set_auto_build',{on:false}),command('set_auto_budget',{on:false}),
    command('set_repay',{pace:0,keep:0}),command('set_works_autopause',{on:true}),
    command('setForeignLimit',{share:.2}),command('capitalControls',{on:true}),
    command('set_idle',{building:target,op:'idle'}),command('set_method',{building:target,method:'missing'}),
    command('downsize',{building:-1}),command('state_build',{state,type:building.type,size:1}),
    command('state_build_move',{index:0,dir:1}),command('state_build_cancel',{index:0}),
    command('state_site_cancel',{site:-1}),command('debug_political_events',{off:false}),
    command('press_claim',{state}),command('movement_bolster',{movement:-1}),
    command('movement_suppress',{movement:-1}),command('movement_cancel_action',{movement:-1}),
    command('repay_now',{amount:5}),command('issue_bond',{face:100,kind:'10y'}),
    command('nudge',{kind:'licence',type:building.type,rate:.01}),command('lend_abroad',{to:nation,amount:10}),
    command('buy_held',{building:target}),command('nationalize',{building:target,levels:0}),
    command('event_choose',{card:-1,choice:'A'}),command('decree',{}),command('reform_government',{mask:0}),
    command('set_law',{step:'missing'}),command('startCampaign',{lawGroup:0,step:1}),
    command('concede',{group:0,lawGroup:1,step:0}),command('patronage',{group:2}),command('cancelCampaign',{}),
    command('proposeAgreement',{to:partner,kind:'treaty'}),command('improveRelations',{to:partner}),
    command('recallEmbassy',{to:partner}),command('cancelAgreement',{to:partner,kind:'treaty'}),
    command('retaliate',{with:partner,good}),command('truce',{with:partner}),
    command('formBloc',{}),command('inviteToBloc',{target:partner}),command('imposeLaw',{target:partner}),
    command('imposeAnswer',{choice:'A'}),command('askToJoin',{leader:partner}),command('adoptPrinciple',{group:'missing'}),
    command('changePrinciple',{group:'missing'}),command('leaveBloc',{}),
    command('crisisCard',{choice:'invalid'}),command('quarantine',{on:true}),
    command('set_tax_on',{tax:'head',on:true}),command('set_tax',{tax:'head',rate:.1}),
    command('set_duty',{good,rate:.1}),command('set_spending',{line:'admin',level:.75}),
    command('set_stamp',{kind:'invalid',rate:0}),command('setStandard',{standard:'silver'}),
    command('suspendGold',{}),command('setTariff',{level:1}),command('tariffException',{good,kind:null}),
    command('setTariffLevel',{good,dir:'import',level:1}),command('override',{cancel:99}),
    command('researchQueue',{ids:[]}),command('setAutoMethods',{on:true}),
    command('setResearchAuto',{on:true}),
    ...['schools','health','workplace_safety','social_security','home_affairs','police'].map(k=>command('set_'+k,{level:1}))
  ];
  schedule[2]=[command('quarantine',{on:false}),command('set_works_pause',{paused:false}),command('debug_free_freight',{on:false}),
    command('set_store_order',{state,good,qtyWeek:0}),command('setBankRate',{rate:2})];
}
const kinds=Object.keys(COMMAND_HANDLERS).sort();
assert.deepEqual([...new Set(Object.values(schedule).flat().map(c=>c.kind))].sort(),kinds);
let sequence=sim.inbox.reduce((max,c)=>Number.isSafeInteger(c.seq)?Math.max(max,c.seq+1):max,0);
for(const cmd of Object.values(schedule).flat()){
  cmd.seq=sequence++;
  cmd.args.receiptId='desktop-'+cmd.seq;
}
const parent=join(tmpdir(),process.env.CODEX_THREAD_ID??'ledger-orders');
mkdirSync(parent,{recursive:true});
const root=mkdtempSync(join(parent,'campaign-orders-'));
const file=name=>join(root,name+'.json');
const prefix=map+' seed='+opening.seed+' network='+network+' reload='+reload;
try {
  execFileSync('dotnet',['build',join(import.meta.dirname,'campaign.runner/campaign.csproj'),'-c','Release',
    '-v:q','--artifacts-path',join(root,'artifacts'),'-o',join(root,'bin')],{stdio:'inherit',windowsHide:true});
  writeFileSync(file('opening'),JSON.stringify(opening));
  const child=spawn('dotnet',[join(root,'bin/campaign.dll'),content,map,root],{stdio:['pipe','pipe','inherit'],windowsHide:true});
  const exit=once(child,'close');
  const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
  try {
    assert.deepEqual(JSON.parse((await lines.next()).value).sort(),kinds);
    console.log(prefix,kinds.length,'native command kinds');
    let total=0,differences=0;
    function check(actual,expected,label){
      try {compare(actual,expected,label);return true;}
      catch(error){
        console.error(error.message);
        if((label.endsWith(' reasons')||label.endsWith(' alerts'))&&Array.isArray(actual)&&Array.isArray(expected)){
          const i=Number(error.message.slice(label.length+1).split(/[.:]/)[0]);
          if(Number.isInteger(i)) console.error('native',JSON.stringify(actual[i]),'browser',JSON.stringify(expected[i]));
        }
        differences++;
        return false;
      }
    }
    for(let week=1;week<=weeks;week++){
      const before=differences;
      const inspect=trace||week===traceWeek;
      const label=prefix+' week '+week;
      const first=week===1?schedule[0]:[],late=week===1?schedule[2]:[];
      child.stdin.write(JSON.stringify({opening:first,late,trace:inspect,reload})+'\n');
      assert.equal((await lines.next()).value,'settled',label+' native settlement');
      const events=json(file('events'));
      sim.inbox.push(...first);
      if(late.length){sim.openingCount=sim.inbox.length;sim.inbox.push(...late);}
      const receipts=[],stages=[];
      const handlers=Object.fromEntries(Object.entries(COMMAND_HANDLERS).map(([kind,fn])=>[kind,(ctx,cmd)=>{
        const start=ctx.world.alerts.length;
        const result=fn(ctx,cmd);
        if(cmd.args?.receiptId&&cmd.src!=='ai'){
          const code=ctx.world.alerts.slice(start).findLast(a=>a.kind==='command-rejected')?.code;
          receipts.push(kind.replaceAll('_',' ')+(code?' declined · '+code.replaceAll('_',' '):' accepted'));
        }
        return result;
      }]));
      const snapshot=()=>JSON.parse(JSON.stringify(makeEnvelope(sim,{nation,gameVersion})));
      function boundary(id){
        if(inspect){
          const actual=json(file('phase-'+stages.length)),expected=snapshot();
          if(!check(actual,expected,label+' '+id)){
            for(const key of Object.keys(expected.state))check(actual.state[key],expected.state[key],label+' '+id+' '+key);
          }
        }
        stages.push(id);
      }
      const days=runWeekDays(sim,{handlers,onStage:boundary,ledger:createLedger(sim.world.fin?PHASE3_CHECKS:PHASE2_CHECKS)});
      let step=days.next();
      while(!step.done){boundary('yield:'+step.value);step=days.next();}
      const receiptMatch=check(events.receipts,receipts,label+' receipts');
      assert.equal(receipts.length,week===1?schedule[0].length:week===2?schedule[2].length:0);
      if(receiptMatch)total+=receipts.length;
      if(receiptMatch&&receipts.length)console.log(label,receipts.length,'ordered receipts matched');
      check(events.trace,stages,label+' trace');
      const alerts=sim.world.alerts.splice(0);
      check(events.alerts,JSON.parse(JSON.stringify(alerts)),label+' alerts');
      check(events.reasons,JSON.parse(JSON.stringify(step.value.reasons)),label+' reasons');
      const actual=json(file('save')),expected=snapshot();
      if(!check(actual,expected,label+' save')){
        for(const key of ['nations','flows','banks','trade']){
          if(!actual.state[key]||!expected.state[key])continue;
          for(const part of Object.keys(expected.state[key]))check(actual.state[key][part],expected.state[key][part],label+' '+key+'.'+part);
        }
        for(const key of Object.keys(expected.state))check(actual.state[key],expected.state[key],label+' '+key);
      }
      if(reload)({sim}=openEnvelope(expected,{tables,tablesHash}));
      if(before===differences)console.log(label,'complete save,',alerts.length,'alerts and',events.reasons.length,'reasons matched');
    }
    console.log(total,'receipts matched across',weeks,'weeks');
    assert.equal(differences,0,'Comparison failures');
  } finally {
    child.stdin.end();
    const [code]=await exit;
    if(code!==0)process.exitCode=1;
  }
} finally {rmSync(root,{recursive:true,force:true});}
