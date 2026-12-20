import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { decodeValue } from '../../saves/codec.js';
import { COMMANDS } from '../../core/finance/centralbank.js';

const source=readFileSync(new URL('../Tools/views/bank-orders.mjs',import.meta.url),'utf8')
  .replaceAll("from '../core/","from '"+new URL('../../core/',import.meta.url).href);
const {bankOrders}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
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
  const n=w.dims.nNations-1,cases=[];
  function check(kind,args,opts={}) {
    const {law=3,standard=2,finance=true,manual=3,tech=true,panic=1,played=0,nation=tables.nations.rows[n].id}=opts;
    const cmd={kind,args,nation};
    const columns=(base,keys)=>Object.fromEntries(keys.map(k=>[k,base[k].slice()]));
    function context() {
      const world={dims:w.dims,week:w.week,central:finance?columns(w.central,['manual','rateTarget','rate','limitFactor','card']):null,
        banks:columns(w.banks,['panic']),credit:columns(w.credit,['foreignLimit','controls']),
        nations:columns(w.nations,['standard','par','metalPar','banking']),
        continent:{bullion:columns(w.continent.bullion,['parNoted'])}};
      const nat=world.nations;
      nat.standard[n]=standard;
      nat.banking[n]=law;
      nat.par[n]=1.036;
      world.continent.bullion.parNoted[n]=.7;
      if(w.nations.tech) nat.tech=w.nations.tech.slice().fill(+tech);
      if(finance) {
        world.central.manual[n]=manual;
        world.central.card[n]=played;
      }
      world.banks.panic[n]=panic;
      const events=[];
      const record=event=>events.push({event,card:world.central?.card[n],standard:nat.standard[n]});
      return {world,tables,events,alert:record,reason:record};
    }
    const actual=context(),expected=context();
    COMMANDS[kind](expected,cmd);
    const driver=bankOrders(actual,cmd),first=driver.next();
    assert.equal(first.value.phase,'bankOrders');
    cases.push({packet:first.value.packet,verify:reply=>{
      assert.ok(driver.next(reply).done);
      assert.deepStrictEqual(actual.events,expected.events);
      assert.deepStrictEqual(actual.world,expected.world);
      if(expected.events.length) refusals.add(expected.events[0].event.code);
      else {success++;accepted.add(kind);}
      count++;
    }});
  }
  for(const kind of Object.keys(COMMANDS)) {
    check(kind,undefined,{nation:0});
    check(kind,null,{finance:false,nation:'unknown'});
    check(kind,{}, {finance:false});
    check(kind,undefined);
  }
  for(const [kind,key,lo,hi] of [['setBankRate','rate',.02,.10],['setLendingLimit','factor',.75,1.75],
    ['setForeignLimit','share',0,.4]]) {
    for(const x of [lo,hi,lo-.0001,hi+.0001,(hi+lo)/2,-0,String(hi),NaN,Infinity,null,true,[],{}])
      check(kind,{[key]:x},{manual:4});
    for(const auto of [true,'yes',0,false,[],{}]) check(kind,{auto});
    check(kind,{auto:true},{law:2});
    check(kind,{[key]:hi},{tech:false});
  }
  for(const on of [true,false,0,1,null,{},'false']) check('capitalControls',{on});
  for(const card of ['none','bad',1,null,'lend','bailout','fail','suspend_gold']) {
    for(const opts of [{panic:0},{law:1},{law:2},{tech:false},{played:2},{standard:0},{standard:1},
      {standard:2},{standard:3},{standard:3,played:3}]) check('crisisCard',{card},opts);
  }
  const input=cases.map(c=>JSON.stringify(c.packet)).join('\n')+'\n';
  const replies=execFileSync('dotnet',['bin/Release/net8.0/BankOrderChecks.dll',dir,id],{cwd,input,encoding:'utf8'})
    .trim().split(/\r?\n/);
  assert.equal(replies.length,cases.length);
  cases.forEach((c,i)=>c.verify(JSON.parse(replies[i])));
}
assert.equal(accepted.size,5);
assert.equal(refusals.size,12);
console.log({count,success,refusals:[...refusals]});
