import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {upgradeWl99} from '../../core/labour/init.js';
import {encodeValue} from '../../saves/codec.js';

// Bind the packaged view directly to its source modules without regenerating content.
const source=readFileSync(new URL('../Tools/views/wealth-migration.mjs',import.meta.url),'utf8')
  .replaceAll("from '../","from '"+new URL('../../',import.meta.url).href);
const {wealthMigrationInputs,applyWealthMigration}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const tests=[];
let skipped=0;
function add(label,world) {
  const expected=structuredClone(world),wl=world.households?.wl,notes=world.households?.lvlNote;
  upgradeWl99(expected);
  const packet=wealthMigrationInputs(world);
  if (packet===null) {
    assert.deepEqual(encodeValue(world),encodeValue(expected),label);
    skipped++;
  } else tests.push({label,world,wl,notes,packet,expected});
}
for (const p10 of [1,2]) {
  const max=p10===1 ? 40 : 99;
  const levels=Uint8Array.from({length:max+1},(_,i)=>i);
  const fixture=(name,wl,lvlNote)=>add(name+' v'+p10,{
    labour:{p10,other:3},households:{wl,lvlNote,cash:Float64Array.of(12.345,98),incE:Float64Array.of(23.5)}
  });
  fixture('all levels',levels,new Int8Array(levels.length).fill(-1));
  fixture('without notes',levels.slice());
  fixture('short notes',levels.slice(),new Int8Array(2));
  fixture('long notes',Uint8Array.of(0,1,max,255),new Int8Array(10).fill(-1));
  fixture('plain arrays',[0,1,5,max/4,max/2,max,255],[]);
  fixture('empty',new Uint8Array(),new Int8Array());
  fixture('fractional',Float64Array.from({length:401},(_,i)=>max*i/400),new Int8Array(401));
  fixture('extended bounds',Float64Array.of(-Infinity,-1,NaN,-0,1e-9,1e5,Infinity),new Int8Array(7));
}
for (const p10 of [undefined,null,0,3,4,'1',true])
  add('skip version '+p10,{labour:{p10},households:{wl:Uint8Array.of(21)}});
add('no households',{labour:{p10:1}});
add('no wealth',{labour:{p10:2},households:{}});
add('no labour',{households:{wl:Uint8Array.of(10)}});
const lines=execFileSync('dotnet',['bin/Release/net8.0/Parity.dll','wealthMigration'],{
  cwd:import.meta.dirname,encoding:'utf8',windowsHide:true,
  input:tests.map(t=>JSON.stringify(t.packet)).join('\n')+'\n'
}).trim().split(/\r?\n/);
assert.equal(lines.length,tests.length);
for(const [i,t] of tests.entries()) {
  applyWealthMigration(t.world,JSON.parse(lines[i]));
  assert.deepEqual(encodeValue(t.world),encodeValue(t.expected),t.label);
  assert.equal(t.world.households.wl,t.wl,t.label+' level reference');
  assert.equal(t.world.households.lvlNote,t.notes,t.label+' note reference');
  assert.equal(wealthMigrationInputs(t.world),null,t.label+' repeat');
}
console.log(tests.length,'wealth migrations and',skipped,'skipped saves matched browser values and references');
