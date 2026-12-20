// Use the source view unless a packaged content directory is supplied.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mergeTradePurse } from '../../saves/envelope.js';
import { upgradeLevels } from '../../core/state.js';
import { encodeValue } from '../../saves/codec.js';

const source=readFileSync(new URL('../Tools/views/building-migration.mjs',import.meta.url),'utf8')
  .replace("from '../saves/codec.js'","from '"+new URL('../../saves/codec.js',import.meta.url).href+"'");
const moduleUrl=process.argv[2]?pathToFileURL(resolve(process.argv[2],'Runtime/views/building-migration.mjs')):
  'data:text/javascript;base64,'+Buffer.from(source).toString('base64');
const {buildingMigrationInputs,applyBuildingMigration}=await import(moduleUrl);
const tests=[];
let skipped=0;
function add(label,world,unchanged=false) {
  const target=structuredClone(world),reference=structuredClone(world);
  const owner=target.nations?.ownersCash,first=target.buildings?.[0],trade=target.trade;
  const packet=buildingMigrationInputs(target);
  assert.deepStrictEqual(encodeValue(target),encodeValue(world),label+' input');
  mergeTradePurse(reference);
  upgradeLevels(reference);
  function check(reply) {
    applyBuildingMigration(target,reply);
    assert.deepStrictEqual(encodeValue(target),encodeValue(reference),label);
    assert.strictEqual(target.nations?.ownersCash,owner);
    assert.strictEqual(target.buildings?.[0],first);
    assert.strictEqual(target.trade,trade);
    assert.equal(buildingMigrationInputs(target),null,label+' repeat');
  }
  if (unchanged) { assert.equal(packet,null); check(null); skipped++; }
  else { assert.ok(packet); tests.push({packet,check}); }
}

add('absent',{},true);
add('current',{trade:{exceptions:[]},buildings:[{plot:true},{levels:0},{levels:.2},{levels:12}]},true);
add('obsolete fields only',{trade:{startCash:12,boughtWeek:[1],held:[9]}});
add('null purse',{trade:{cash:null,startCash:null},buildings:null});
add('old arrays',{trade:{cash:[12.5,-8.125]},nations:{ownersCash:[7,8,9]}});
for(const count of [0,1,3,6]) {
  add('purse length '+count,{
    trade:{cash:Float64Array.from([.1,-4.72,1e-7,17,20,300].slice(0,count)),startCash:9,boughtWeek:7,held:[2,3]},
    nations:{ownersCash:Float64Array.of(.2,1e10,-0)},
    buildings:[{plot:1,built:13},{closed:true,built:8.25},{levels:0,built:44},{built:1.9,capacity:2.7},
      {built:12.5,capacity:.7},{built:null,capacity:null},{levels:'legacy',capacity:7.01},{levels:null},{}]
  });
}
add('near whole levels',{buildings:[-3,0,.1,1,2-1e-6,2,2+1e-6,2+1.000001e-6,2.9999999,11.3,9999999999]
  .flatMap(v=>[{built:v,capacity:0},{built:.1,capacity:v}])});
const output=execFileSync('dotnet',['bin/Release/net8.0/Parity.dll','buildingMigration'],{
  cwd:import.meta.dirname,windowsHide:true,input:tests.map(t=>JSON.stringify(t.packet)).join('\n')+'\n',encoding:'utf8'
});
const lines=output.trim().split(/\r?\n/);
assert.equal(lines.length,tests.length);
tests.forEach(({check},i)=>check(JSON.parse(lines[i])));
console.log(tests.length+skipped,'building migrations matched balances, levels, retained references and repeat loads');
