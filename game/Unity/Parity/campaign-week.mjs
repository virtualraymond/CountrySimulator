// Default to the first Aurelith month. Optional arguments select the week count and catalog map ID.
// Pass the generated content directory. All writes and the observation hook
// stay in a private copy, including when a shared runtime is being rebuilt.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { runWeek, COMMAND_HANDLERS } from '../../core/tick.js';
import { openEnvelope, makeEnvelope } from '../../saves/envelope.js';
import { decodeTyped, encodeTyped } from '../../saves/codec.js';

const network=process.argv.includes('--network'), reload=process.argv.includes('--reload');
const map=process.argv[4]??'aurelith';
assert.match(map,/^[a-z0-9_-]+$/);
const weeks=Number(process.argv[3]??4);
assert.ok(Number.isInteger(weeks)&&weeks>=1&&weeks<=52);
const source=resolve(process.argv[2]??resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const parent=join(tmpdir(),process.env.CODEX_THREAD_ID??'ledger-parity');
await mkdir(parent,{recursive:true});
const root=await mkdtemp(join(parent,'campaign-week-'));
const file=name=>join(root,name);
const json=async name=>JSON.parse(await readFile(file(name),'utf8'));
const save=(name,obj)=>writeFile(file(name),JSON.stringify(obj));
console.log('Campaign week scratch',root);
for(const name of ['catalog.json',map+'.runtime.json',map+'.json',map+'.opening.gz','Runtime'])
  await cp(join(source,name),file(name),{recursive:true});

const tables=await json(map+'.runtime.json');
for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
const opening=JSON.parse(gunzipSync(await readFile(file(map+'.opening.gz'))));
const entry=(await json('catalog.json')).find(m=>m.id===map);
assert.equal(opening.tablesHash,entry.hash);
assert.equal(opening.week,0);
assert.equal(opening.state.alerts.length,0);
if(network) opening.state.trade.network=true;
// A neutral opening has no selected view. Leave its player, orders and RNG intact.
opening.nation??=tables.nations.rows.find(n=>n.playable!==false && n.id!=='unclaimed').id;
const {nation,gameVersion}=opening;
if(process.argv.includes('--legacy')) {
  const w=opening.state,N=w.dims.nNations;
  const shrink=(a,width)=>{
    const values=decodeTyped(a),stride=values.length/N;
    const old=new values.constructor(N*width);
    assert.ok(stride>width);
    for(let n=0;n<N;n++)old.set(values.subarray(n*stride,n*stride+width),n*width);
    return encodeTyped(old);
  };
  for(const k of ['level','need','spendTotal'])w.fiscal[k]=shrink(w.fiscal[k],13);
  w.flows.spendWeek=shrink(w.flows.spendWeek,13);
  w.nations.tech=shrink(w.nations.tech,3);
  for(const k of ['prog','exp','cost','spread'])w.research[k]=shrink(w.research[k],3);
  for(const k of ['first','firstWeek'])w.research[k]=encodeTyped(decodeTyped(w.research[k]).slice(0,3));
  for(const k of ['law','since','window'])w.politics[k]=shrink(w.politics[k],17);
  w.politics.lawLayout=4;
  delete w.politics.eduLayout;
  delete w.diplo.blocs;
  delete w.trade.soldAvg;
  delete w.nations.serviceBreach;
  w.nations.lastDefault=encodeTyped(new Int32Array(N).fill(-1));
  delete w.fiscal.landPerWorker;
  delete w.nations.tariffImp;
  delete w.politics.moodHistory;
  w.labour.p10=2;
  // Reconstruct an old purse by moving cash out of its current holder.
  w.nations.ownersCash=encodeTyped(decodeTyped(w.nations.ownersCash).map(x=>x-1));
  w.trade.cash=encodeTyped(new Float64Array(N).fill(1));
  opening.needSlots.reverse();
  delete w.flows.treasuryDepositLoss;
}
if(process.argv.includes('--timers')) {
  const index=tables.nations.index.get(nation);
  const s=tables.states.rows[decodeTyped(opening.state.states.nation).indexOf(index)].id;
  opening.state.events.timers.push(
    {week:0,nation:index,kind:'setBankRate',args:{auto:true}},
    {week:0,nation,kind:'set_store_order',args:{state:s,good:tables.goods.rows[0].id,qtyWeek:0}},
    {week:0,nation:index,kind:'missing-timer',args:{}},
    {week:1,nation,kind:'setBankRate',args:{rate:3}},
    {week:3,nation:index,kind:'setBankRate',args:{auto:true}});
}
await save('campaign-opening.json',opening);
const {sim}=openEnvelope(opening,{tables,tablesHash:entry.hash});

const orders=process.argv.includes('--orders');
const schedule={};
if(orders) {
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
    command('setResearchAuto',{on:true}),command('buyLicence',{tech:'missing'}),
    ...['schools','health','workplace_safety','social_security','home_affairs','police'].map(k=>command('set_'+k,{level:1}))
  ];
  schedule[2]=[command('quarantine',{on:false}),command('set_works_pause',{paused:false}),command('debug_free_freight',{on:false}),
    command('set_store_order',{state,good,qtyWeek:0}),command('setBankRate',{rate:2})];
  const {openingKinds}=await import(pathToFileURL(file('Runtime/views/opening-orders.mjs')));
  assert.deepEqual([...openingKinds].sort(),Object.keys(COMMAND_HANDLERS).sort());
  const tested=new Set(Object.values(schedule).flat().map(c=>c.kind));
  for(const kind of openingKinds) {
    assert.ok(Object.hasOwn(COMMAND_HANDLERS,kind),'Unknown order '+kind);
    assert.ok(tested.has(kind),'Missing campaign exercise for '+kind);
  }
  console.log(openingKinds.length,'of',Object.keys(COMMAND_HANDLERS).length,'opening commands routed through C#');
  await save('player-orders.json',schedule);
}

// Save all unfiltered records before journal truncation and player filtering.
// These are otherwise transient and do not survive in the envelope.
const worker=file('Runtime/settlement.mjs');
const sourceText="import {writeFile} from 'node:fs/promises';\n"+await readFile(worker,'utf8');
const anchor='const {reasons,scratch} = part.value;';
assert.equal(sourceText.split(anchor).length,2,'Expected a unique settlement completion point');
await writeFile(worker,sourceText.replace(anchor,anchor+
  "\n    await writeFile(join(content,'campaign-events.json'),JSON.stringify({reasons,alerts:sim.world.alerts}));"));

const opts={cwd:import.meta.dirname,stdio:'inherit',windowsHide:true};
execFileSync('dotnet',['build','Parity.csproj','-c','Release','-o',file('bin'),
  '-p:IntermediateOutputPath='+file('obj')+'/'],opts);
execFileSync('dotnet',[file('bin/Parity.dll'),root,'campaign-week',String(weeks),...(reload?['reload']:[])],opts);
for(let week=1;week<=weeks;week++) {
  const actual=await json('campaign-native-'+week+'.json');
  const events=await json('events-'+week+'.json');
  if(orders && week===1) {
    let seq=sim.inbox.reduce((max,c)=>Number.isSafeInteger(c.seq)?Math.max(max,c.seq+1):max,0);
    for(const day of [0,2]) {
      if(day===2)sim.openingCount=sim.inbox.length;
      for(const c of schedule[day])sim.inbox.push({...c,args:{...c.args,receiptId:'desktop-'+seq},seq:seq++});
    }
  }
  const receipts=[];
  const handlers=orders?Object.fromEntries(Object.entries(COMMAND_HANDLERS).map(([kind,fn])=>[kind,(ctx,cmd)=>{
    const first=ctx.world.alerts.length;
    const result=fn(ctx,cmd);
    if(cmd.args?.receiptId && cmd.src!=='ai') {
      const code=ctx.world.alerts.slice(first).findLast(a=>a.kind==='command-rejected')?.code;
      receipts.push(kind.replaceAll('_',' ')+(code?' declined · '+code.replaceAll('_',' '):' accepted'));
    }
    return result;
  }])):COMMAND_HANDLERS;
  const {reasons}=runWeek(sim,{handlers});
  if(receipts.length) {
    assert.equal(await readFile(file('receipt-'+week+'.txt'),'utf8'),'Week '+week+' · '+receipts.join(' · '));
    console.log(receipts.length,'ordered command receipts matched in week',week);
  }
  const alerts=sim.world.alerts.splice(0);
  const expected=makeEnvelope(sim,{nation,gameVersion});
  await save('campaign-browser.json',expected);
  await save('campaign-browser-events.json',{reasons,alerts});

  const errors=[];
  function compare(a,b,path) {
    if(isDeepStrictEqual(a,b)) return;
    if(errors.length>=30) return;
    if(a && b && typeof a==='object' && typeof b==='object') {
      if(a.$ta && a.$ta===b.$ta) {
        const x=decodeTyped(a),y=decodeTyped(b);
        for(let i=0;i<Math.max(x.length,y.length);i++) if(!Object.is(x[i],y[i])) {
          errors.push(path+'['+i+'] '+x[i]+' vs '+y[i]); return;
        }
      }
      if(Array.isArray(a)===Array.isArray(b)) {
        for(const k of new Set([...Object.keys(a),...Object.keys(b)])) {
          if(errors.length>=30) break;
          compare(a[k],b[k],path+'.'+k);
        }
        return;
      }
    }
    errors.push(path+' '+String(a).slice(0,90)+' vs '+String(b).slice(0,90));
  }
  // Compare the JSON wire representation, including typed-array bytes and key presence.
  const browser=await json('campaign-browser.json'), browserEvents=await json('campaign-browser-events.json');
  for(const [label,a,b] of [['save',actual,browser],['reasons',events.reasons,browserEvents.reasons],['alerts',events.alerts,browserEvents.alerts]]) {
    if(isDeepStrictEqual(a,b)) continue;
    const start=errors.length;
    compare(a,b,label);
    if(start===errors.length) errors.push(label+' differs');
  }
  if(errors.length) throw Error('Campaign mismatches (native vs browser)\n'+errors.join('\n'));
  assert.equal(actual.week,week);
  console.log(`${map}${network?' network':''}${reload?' reload':''} week ${week} matched the complete save, ${reasons.length} reasons and ${alerts.length} alerts.`);
}
if(process.argv.includes('--ledger-fault')) {
  // Only the disposable worker copy is changed. A production imbalance must
  // fail the last day before results, autosave or next-week publication.
  const weekFile=file('Runtime/week.mjs'), code=await readFile(weekFile,'utf8');
  const close="const breaks=yield {phase:'ledgerClose'";
  assert.equal(code.split(close).length,2);
  await writeFile(weekFile,code.replace(close,'world.flows.made[0]+=1e10;\n  '+close));
  execFileSync('dotnet',[file('bin/Parity.dll'),root,'campaign-week','1','fault'],opts);
}
await rm(root,{recursive:true,force:true});
