import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { gunzipSync } from 'node:zlib';
import { decodeValue } from '../../saves/codec.js';
import { COMMAND_HANDLERS as historicalHandlers } from '../../core/tick.js';
const {buyLicence: retiredPurchase, ...COMMAND_HANDLERS}=historicalHandlers;
import { dateOf } from '../../core/state.js';
const openingKinds=Object.keys(COMMAND_HANDLERS);

const [root,map='aurelith',dll=resolve(import.meta.dirname,'bin/Release/net8.0/NativeOrderChecks.dll')]=process.argv.slice(2);
const parent=join(tmpdir(),process.env.CODEX_THREAD_ID??'native-orders');
mkdirSync(parent,{recursive:true});
const dir=mkdtempSync(join(parent,'commands-'));
try {
  const opening=JSON.parse(gunzipSync(readFileSync(join(root,map+'.opening.gz'))));
  const tables=JSON.parse(readFileSync(join(root,map+'.runtime.json')));
  for(const t of Object.values(tables)) t.index=new Map(t.rows.map((x,i)=>[x.id,i]));
  const nation=tables.nations.rows.find(n=>n.playable!==false && n.id!=='unclaimed').id;
  opening.nation=nation;
  const world=decodeValue(opening.state), n=tables.nations.index.get(nation);
  const state=tables.states.rows[world.states.nation.indexOf(n)].id,good=tables.goods.rows[0].id;
  const building=world.buildings.find(b=>!b.plot&&!b.closed&&world.states.nation[b.state]===n);
  const cases=[
    ['progress_setup',{player:nation,difficulty:'standard'}],['set_plan_order',{order:['industry','industry']}],
    ['setBankRate',{rate:.05}],['setLendingLimit',{factor:1}],['set_works_pause',{paused:true}],
    ['set_works',{level:1,on:true}],['set_store_order',{state,good,qtyWeek:2}],['set_decree',{good,on:false}],
    ['set_output_mod',{state,good,mult:1.25}],['set_economic_system',{law:'mixed'}],['choose_path',{set:'A'}],
    ['set_private_ban',{on:false}],['set_auto_build',{on:false}],['set_auto_budget',{on:false}],
    ['set_repay',{pace:0,keep:0}],['set_works_autopause',{on:true}],['setForeignLimit',{share:.2}],
    ['capitalControls',{on:true}],['repay_now',{amount:5}],['issue_bond',{face:100,kind:'10y'}],
    ['nudge',{kind:'licence',type:building.type,rate:.01}],['nudge',{kind:'subsidy',type:building.type}],
    ['nudge',{kind:'subsidy',building:building.id}],['nudge',{kind:'privatize',building:building.id,on:true}],
    ['lend_abroad',{to:nation,amount:10}],['crisisCard',{choice:'invalid'}],['quarantine',{on:true}],
    ['set_tax',{tax:'head',rate:.25}],['set_tax_on',{tax:'head',on:false}],['set_tax',{tax:'head',rate:.1}],['set_duty',{good,rate:.1}],
    ['set_spending',{line:'admin',level:.75}],['set_stamp',{kind:'invalid',rate:0}],
    ['setStandard',{standard:'silver'}],['suspendGold',{}],['researchQueue',{ids:[]}],
    ['setAutoMethods',{on:true}],['setResearchAuto',{on:true}],
    ...['schools','health','workplace_safety','social_security','home_affairs','police'].map(k=>['set_'+k,{level:1}]),
    ['set_stamp',{kind:'building',rate:.01}],['set_duty',{good:'sugar',rate:.1}],
    ['set_works',{on:false}],['set_repay',{pace:.01}],['set_store_order',{state,good,qtyWeek:0}],
    ['nudge',{kind:'guarantee',building:building.id}],['nudge',{cancel:1}],
    ['quarantine',{on:false},'ai'],['unknown-fixture',{}]
  ];
  opening.inbox=cases.map(([kind,args,src],i)=>({kind,args:{...args,receiptId:String(i)},nation,src}));
  const input=join(dir,'opening.json'),output=join(dir,'result.json');
  writeFileSync(input,JSON.stringify(opening));
  const result=JSON.parse(execFileSync('dotnet',[dll,root,map,input,output]));
  assert.deepEqual([...result.kinds].sort(),[...openingKinds].sort());
  const reasons=[],receipts=[],inbox=[];
  const ctx={world,tables,date:dateOf(world.week,world.startYear),scratch:{},handlers:COMMAND_HANDLERS,
    reason:r=>reasons.push({week:world.week,...r}),alert:a=>world.alerts.push({week:world.week,...a}),
    issue:cmd=>inbox.push({...cmd,src:cmd.src??'ai'})};
  for(const cmd of opening.inbox) {
    const first=world.alerts.length;
    if(!COMMAND_HANDLERS[cmd.kind]) {ctx.alert({kind:'command-unknown',command:cmd.kind});continue;}
    COMMAND_HANDLERS[cmd.kind](ctx,cmd);
    if(cmd.src==='ai') continue;
    const code=world.alerts.slice(first).findLast(a=>a.kind==='command-rejected')?.code;
    receipts.push(cmd.kind.replaceAll('_',' ')+(code?' declined · '+code.replaceAll('_',' '):' accepted'));
  }
  const actual=JSON.parse(readFileSync(output));
  assert.deepEqual(result.receipts,receipts);
  assert.deepEqual(result.reasons,reasons);
  assert.deepEqual(actual.inbox,inbox);
  const got=decodeValue(actual.state);
  for(const key of new Set([...Object.keys(world),...Object.keys(got)])) assert.deepEqual(got[key],world[key]);
  console.log(map,opening.inbox.length,'commands',receipts.length,'receipts and complete state matched');
} finally { rmSync(dir,{recursive:true,force:true}); }
