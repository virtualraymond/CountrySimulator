import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { weekly } from '../../core/finance/bonds.js';
import { decodeValue } from '../../saves/codec.js';

const content=resolve(process.argv[2] ?? resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const {bondInputs,applyBonds,bondMonthInputs,applyBondMonth}=await import(pathToFileURL(resolve(content,'Runtime/views/bonds.mjs')));
const read=name=>readFileSync(resolve(content,name));
function dotnet(args,input) {
  const result=spawnSync('dotnet',args,{cwd:import.meta.dirname,encoding:'utf8',input,maxBuffer:64*1024*1024});
  if (result.error) throw result.error;
  if (result.status) throw Error(result.stdout+result.stderr);
  return result.stdout.trim();
}

function fixture(tables,base,mode) {
  const world=structuredClone(base), nat=world.nations, cr=world.credit, events=[];
  const ctx={world,tables,events,date:{year:1837,month:1,monthEnd:mode!=='mid'},
    reason:r=>events.push(['reason',r]),alert:a=>events.push(['alert',a])};
  if (mode==='opening') return ctx;
  if (mode==='absent') { delete cr.bonds; return ctx; }
  world.week=52;
  cr.bonds=[]; cr.defaults=[]; nat.debt.fill(0);
  world.fiscal.auto.fill(1);
  if (mode==='legacy') {
    delete world.fiscal;
    delete nat.spell;
    delete nat.serviceBreach;
    nat.avgSet.fill(0);
    nat.tariffWeek.fill(3.73);
  }
  for (const [i,b] of world.buildings.entries()) {
    b.acct={revenue:(i%4+1)/17,inputs:(i%5+1)/13};
    b.cash=mode==='limit' ? 0 : (i%5)/7;
    if (i%11===3) b.closed=true;
  }
  nat.ringWeeks=52; nat.resWeeks=52;
  nat.resSum.fill(0); nat.resRing.fill(0);
  nat.treasury.fill(100);
  for (let n=0;n<world.dims.nNations;n++) {
    nat.outAvg[n]=mode==='limit' ? .001 : 3+n/47;
    nat.revAvg[n]=mode==='limit' ? 0 : 7/37;
    nat.outputYear[n]=nat.outAvg[n]*52;
    nat.revenueYear[n]=nat.revAvg[n]*52;
    if (nat.spell) {
      nat.spell[n]=mode==='exit' ? 1 : 0;
      nat.spellWeek[n]=12;
    }
    if (mode==='limit' || mode==='issue') nat.treasury[n]=-7.84;
    if (mode==='breach') nat.unpaid[n]=1;
    if (mode==='issue') nat.ownersCash[n]=100;
    nat.standard[n]=n%4;
    world.banks.gold[n]=300;
    world.banks.conf[n]=n%2 ? 17 : 55;
    cr.defaults.push({nation:n,week:13,kind:'partial'},{nation:n,week:52-30*52,kind:'full'});
    for (let j=0;j<6;j++) {
      const face=j===0 ? 0 : 3.25+j/31;
      const holderType=['owners','bank','foreign'][j%3];
      cr.bonds.push({id:cr.nextId++,issuer:n,holderType,holder:holderType==='foreign' ? (n+1)%world.dims.nNations : n,
        face,rate:.013+j/73,start:j===1 ? world.week : j===2 ? world.week-520 : -17,
        term:j===3 ? 0 : 520,kind:j===3 ? 'perpetual' : '10y',purpose:'deficit'});
      nat.debt[n]+=face;
    }
  }
  if (world.fiscal) {
    world.flows.taxWeek.fill(.0007);
    world.flows.levyWeek?.fill(.0065);
  }
  return ctx;
}

dotnet(['build','-c','Release']);
let count=0, events=0, claims=0;
const actions=new Set();
for (const {id,hash} of JSON.parse(read('catalog.json'))) {
  const tables=JSON.parse(read(id+'.runtime.json'));
  for (const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const {state:w}=JSON.parse(gunzipSync(read(id+'.opening.gz')));
  const {dims,week,startYear,nations,credit,banks,central,fiscal}=w;
  const base=decodeValue({dims,week,startYear,nations,credit,banks,central,fiscal,fin:{},
    states:{nation:w.states.nation},continent:{bullion:w.continent.bullion,rate:w.continent.rate},
    markets:{price:w.markets.price,base:w.markets.base,demand:w.markets.demand},
    flows:Object.fromEntries(['bankOp','treasuryOut','taxWeek','levyWeek'].filter(k=>w.flows[k]).map(k=>[k,w.flows[k]])),
    buildings:w.buildings.map(({state,cash,ownerType,shares,acct,plot,closed})=>({state,cash,ownerType,shares,acct,plot,closed}))});
  const modes=['opening','absent','mid','legacy','limit','issue','breach','exit'];
  const cases=modes.map(mode=>fixture(tables,base,mode));
  function pass(key,inputs,apply) {
    const input=cases.map(ctx=>JSON.stringify(inputs(ctx))).join('\n');
    const results=dotnet(['bin/Release/net8.0/BondChecks.dll',content,id,hash,key],input).split(/\r?\n/);
    assert.equal(results.length,cases.length);
    cases.forEach((ctx,i)=>apply(ctx,JSON.parse(results[i])));
  }
  pass('service',bondInputs,applyBonds);
  pass('month',bondMonthInputs,applyBondMonth);
  cases.forEach((actual,i)=>{
    const expected=fixture(tables,base,modes[i]);
    weekly(expected);
    const label=id+' '+modes[i];
    for (const key of ['nations','credit','banks','flows','fiscal','continent']) {
      const a=actual.world[key], b=expected.world[key];
      if (!b) { assert.equal(a,b); continue; }
      assert.deepEqual(Object.keys(a).sort(),Object.keys(b).sort(),label+' '+key);
      for (const field of Object.keys(b)) assert.deepEqual(a[field],b[field],label+' '+key+'.'+field);
    }
    assert.equal(actual.events.length,expected.events.length,label);
    expected.events.forEach(([type,e],j)=>{
      assert.deepEqual(actual.events[j],[type,e],label+' event '+j);
      actions.add(e.act??e.kind);
      events++;
    });
    claims+=expected.world.credit.bonds?.length??0;
    count++;
  });
}
for (const act of ['issue','default_spell','default_end','reschedule','tax-crisis']) assert.ok(actions.has(act),act);
console.log(`BondChecks: ${count} fixtures, ${claims} outstanding claims and ${events} ordered events matched.`);
