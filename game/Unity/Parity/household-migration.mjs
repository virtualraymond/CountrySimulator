import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { encodeValue,decodeValue } from '../../saves/codec.js';
import { TAX,N_TAX } from '../../core/fiscal/consts.js';

// Exercise the actual post-fill blocks without creating a campaign. Fail
// explicitly if either boundary moves instead of substituting a second model.
const source=readFileSync(new URL('../../saves/envelope.js',import.meta.url),'utf8');
function block(from,to) {
  const first=source.indexOf(from),last=source.indexOf(to,first+from.length);
  assert.ok(first>=0 && last>first,'Missing envelope boundary '+from);
  return source.slice(first,last);
}
const script=[
  block('const sameList =','// ---- Tables changed'),
  block('const oldNeedSlots =','// Grow only axes'),
  'export function reference(world,fresh,filled,cur,slots,notes,TAX,N_TAX) {',
  block("if (filled.includes('fiscal.landPerWorker'))","if (filled.includes('nations.tariffImp'))"),
  block('if (world.households?.mix && fresh.households?.mix','mergeTradePurse(world);'),
  '}'
].join('\n');
const {reference}=await import('data:text/javascript;base64,'+Buffer.from(script).toString('base64'));

const tests=[];
function add(label,values) {
  const packet=encodeValue({nations:2,states:2,landChanged:false,priorSlots:null,slots:[],...values});
  const p=decodeValue(packet),notes=[];
  const world={dims:{nNations:p.nations,nStates:p.states},fiscal:{rate:p.rate},ai:{taxBaseOk:p.taxBaseOk},
    households:{mix:p.mix,needSpend:1}};
  reference(world,{households:{mix:p.initialMix}},p.landChanged?['fiscal.landPerWorker']:[],
    {needSlots:p.priorSlots},p.slots,notes,TAX,N_TAX);
  const expected={};
  for (const key of ['rate','taxBaseOk']) {
    const value=p[key] && encodeValue(p[key]);
    if (!isDeepStrictEqual(value,packet[key])) expected[key]=value;
  }
  if (notes.length) {
    assert.deepEqual(notes,[{kind:'save-needs-changed'}]);
    assert.ok(!('needSpend' in world.households));
    expected.mix=encodeValue(world.households.mix);
  }
  tests.push({label,packet,expected});
}
const f=(...xs)=>Float64Array.of(...xs);
const rates=(...land)=>f(...land.flatMap(x=>[.4,x,.11,.03,.12]));
const flags=new Uint8Array(10).fill(1);
const mix=f(1,2,3,4),initialMix=f(10,11,12,13,14,15);
const changed={mix,initialMix,priorSlots:['a','b'],slots:['b','c','a']};
add('no fields',{});
add('unchanged tax law',{rate:rates(.25,.05),taxBaseOk:flags});
add('tax conversion with mix',{...changed,landChanged:true,rate:rates(.05,0),taxBaseOk:flags});
add('rounding, negative zero',{landChanged:true,rate:rates(.0000005,-0)});
add('clear forecasts with unchanged rates',{landChanged:true,rate:rates(-1,0),taxBaseOk:flags});
add('unchanged zero forecasts',{landChanged:true,rate:rates(.1,.25),taxBaseOk:new Uint8Array(10)});
add('all old positions',{landChanged:true,nations:5,rate:rates(.05,.1,.15,.2,.25)});
add('same slots',{mix,initialMix:f(11,12,13,14),priorSlots:['a','b'],slots:['a','b']});
add('same width reordered',{mix,initialMix:f(11,12,13,14),priorSlots:['a','b'],slots:['b','a']});
add('same width no header',{mix,initialMix:f(11,12,13,14),slots:['a','b']});
add('old layout',{mix:Float64Array.from({length:70},(_,i)=>i+1),initialMix,
  slots:['modern_goods/autos','staple_food/grain','new/slot']});
add('bad prior stride',{...changed,mix:f(1,2,3)});
add('bad fresh stride',{...changed,initialMix:f(1,2,3)});
add('first duplicate wins',{...changed,priorSlots:['b','b']});
add('empty old layout',{...changed,priorSlots:[],mix:f()});
add('missing initial mix',{...changed,initialMix:null});
add('missing prior mix',{...changed,mix:null});
add('special floats',{...changed,mix:f(-0,Number.MIN_VALUE,Infinity,NaN)});
const input=tests.map(t=>JSON.stringify(t.packet)).join('\n')+'\n';
const output=execFileSync('dotnet',['bin/Release/net8.0/Parity.dll','householdMigration'],
  {cwd:import.meta.dirname,input,encoding:'utf8'}).trim().split(/\r?\n/);
assert.equal(output.length,tests.length);
tests.forEach(({label,expected},i)=>assert.deepEqual(JSON.parse(output[i]),expected,label));
console.log('Household migration:',tests.length,'browser fixtures matched.');
