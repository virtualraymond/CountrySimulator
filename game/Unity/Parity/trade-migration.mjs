import '../../saves/envelope.js';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { encodeValue } from '../../saves/codec.js';
import { migrateTariffExceptions,applyTradeLaw } from '../../core/trade/tariffs.js';

const source=readFileSync(new URL('../Tools/views/trade-migration.mjs',import.meta.url),'utf8')
  .replace("from '../saves/codec.js'","from '"+new URL('../../saves/codec.js',import.meta.url).href+"'")
  .replace("from '../core/trade/tariffs.js'","from '"+new URL('../../core/trade/tariffs.js',import.meta.url).href+"'");
const moduleUrl=process.argv[2]?pathToFileURL(resolve(process.argv[2],'Runtime/views/trade-migration.mjs')):
  'data:text/javascript;base64,'+Buffer.from(source).toString('base64');
const {tradeMigrationInputs,applyTradeMigration}=await import(moduleUrl);
const envelope=readFileSync(new URL('../../saves/envelope.js',import.meta.url),'utf8');
const start=envelope.indexOf("if (filled.includes('nations.tariffImp'))");
const end=envelope.indexOf('const slots = needSlots(tables);',start);
assert.ok(start>=0 && end>start);
const reference=new Function('world','tables','filled','migrateTariffExceptions','applyTradeLaw',
  '"use strict";\n'+envelope.slice(start,end));
const tables={nations:{index:new Map([['a',0],['b',1],['c',2]])},goods:{index:new Map([['grain',0],['tools',1],['fish',2]])}};
function seed() {
  return {dims:{nGoods:3,nNations:3},
    nations:{tariffLevel:Int8Array.of(0,1,2),tariffImp:Int8Array.of(0,2,-3,1,-1,0,1,2,3),
      tariffExp:Int8Array.of(3,-1,0,1,0,3,-3,-2,-1),
      tariffImpWk:Int32Array.from({length:9},(_,i)=>34+i),tariffExpWk:Int32Array.from({length:9},(_,i)=>43+i)},
    trade:{soldAvg:Float64Array.of(3.5,0,-0,7,100),exceptions:[
      {nation:'a',good:'grain',kind:'protect'},{nation:'a',good:'fish',kind:'embargo'},
      {nation:'c',good:'grain',kind:'protect'},{nation:'b',good:'tools',kind:'subsidise'},
      {nation:'c',good:'grain',kind:'protect'},{nation:'b',good:'fish',kind:'embargo'},
      {nation:'a',good:'fish',kind:'subsidise'},{nation:'b',good:'retired',kind:'protect'},
      {nation:'retired',good:'fish',kind:'subsidise'}]},
    ai:{aimed:[{n:1},{n:0},{n:2},{n:0}]},diplo:{warPts:[{importer:2},{importer:0},{importer:0},{importer:1}]}};
}
const tests=[];
const refs=w=>[w.trade?.exceptions,w.ai?.aimed,w.diplo?.warPts];
function fixture(label,filled,edit=()=>{}) {
  const current=seed();
  edit(current);
  const expected=structuredClone(current),before=refs(current),original=refs(expected),sales=current.trade?.soldAvg;
  const packet=tradeMigrationInputs(current,tables,filled);
  assert.deepStrictEqual(encodeValue(current),encodeValue(expected));
  reference(expected,tables,filled,migrateTariffExceptions,applyTradeLaw);
  tests.push({packet,check(reply) {
    applyTradeMigration(current,reply);
    assert.deepStrictEqual(encodeValue(current),encodeValue(expected),label);
    assert.strictEqual(current.trade?.soldAvg,sales);
    for (const [i,records] of refs(current).entries()) {
      if(!records)continue;
      const want=refs(expected)[i];
      assert.equal(records===before[i],want===original[i],label+' list identity');
      assert.deepStrictEqual(records.map(x=>before[i].indexOf(x)),want.map(x=>original[i].indexOf(x)),label+' record order');
    }
  }});
}
for(const filled of [[],['nations.tariffImp'],['trade.soldAvg'],['nations.tariffImp','trade.soldAvg']]) {
  fixture('mixed',filled);
  fixture('free',filled,w=>w.nations.tariffLevel.fill(0));
  fixture('protected',filled,w=>w.nations.tariffLevel.fill(2));
  fixture('no law rows',filled,w=>{delete w.nations.tariffLevel;});
  fixture('no targeting',filled,w=>{delete w.ai;delete w.diplo;});
  fixture('embargo only',filled,w=>{w.trade.exceptions=w.trade.exceptions.filter(e=>e.kind==='embargo');});
  fixture('no exceptions',filled,w=>{delete w.trade.exceptions;});
  fixture('all cleared',filled,w=>{w.nations.tariffLevel.fill(0);w.trade.exceptions=[];});
}
fixture('missing columns',[],w=>{delete w.nations.tariffImp;delete w.nations.tariffExp;delete w.trade;});
const input=tests.map(t=>JSON.stringify(t.packet)).join('\n')+'\n';
const lines=execFileSync('dotnet',['bin/Release/net8.0/Parity.dll','tradeMigration'],
  {cwd:import.meta.dirname,windowsHide:true,input,encoding:'utf8'}).trim().split(/\r?\n/);
assert.equal(lines.length,tests.length);
tests.forEach((t,i)=>t.check(JSON.parse(lines[i])));
console.log(tests.length,'trade migration fixtures matched tariff levels, cooldowns, sales history, targeting and retained references');
