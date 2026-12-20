import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// By default expose the same private recipe index builder as the package,
// without writing to the browser files. argv[2] selects a packaged view.
const core=new URL('../../core/',import.meta.url);
const production=new URL('production.js',core).href;
const hook=registerHooks({load(url,ctx,next) {
  const m=next(url,ctx);
  if (url===production) return {...m,source:m.source+'\nexport {prep};\n'};
  return m;
}});
await import(new URL('stages/politics.js',core));
await import(new URL('fiscal/index.js',core));
const {beginWeek,plan}=await import(production);
hook.deregister();
const source=readFileSync(new URL('../Tools/views/weekly-buildings.mjs',import.meta.url),'utf8')
  .replaceAll("from '../core/","from '"+core.href);
const data=s=>'data:text/javascript;base64,'+Buffer.from(s).toString('base64');
if (process.argv[2]) await import(pathToFileURL(resolve(process.argv[2],'Runtime/core/stages/politics.js')));
const {weeklyBuildingInputs,applyWeeklyBuildings}=await import(process.argv[2]
  ?pathToFileURL(resolve(process.argv[2],'Runtime/views/weekly-buildings.mjs')):data(source));
const week=readFileSync(new URL('../Tools/week.mjs',import.meta.url),'utf8');
const start=week.indexOf('export function packBuildings('),end=week.indexOf('\n}',start);
assert.ok(start>=0 && end>start);
const {packBuildings}=await import(data("import {HOOKS} from '"+new URL('hooks.js',core).href+"';\n"+week.slice(start,end+2)));

const table=rows=>({rows,index:new Map(rows.map((r,i)=>[r.id,i]))});
const tables={goods:table([{id:'grain',basePrice:1},{id:'fish',basePrice:2},{id:'fabric',basePrice:3}]),
  services:table([{id:'carting'},{id:'railfreight'}]),
  buildings:table(['mill','shop','mixed','office','plot'].map(id=>({id,public:id==='office'}))),
  methods:table([['mill',['grain']],['shop',['railfreight']],['mixed',['carting','fish','grain']]]
    .map(([building,outputs])=>({id:building+'.default',building,outputs:outputs.map(good=>({good,qty:2}))})))};
function context(buildings,week,fiscal) {
  const world={week,dims:{nGoods:3,nStates:2},buildings:structuredClone(buildings)};
  if (fiscal) world.fiscal={};
  const scratch={prod:{outdated:true},carting:Float64Array.of(12,14)};
  const events=[];
  return {world,tables,scratch,events,reason:r=>events.push(structuredClone({r,buildings:world.buildings,carting:scratch.carting,plots:scratch.prod.plots}))};
}
function building(index,extra) {
  return {id:'B'+index,type:'mill',state:index%2,capacity:4,run:.2,retool:0,runFill:[1,2],
    held:{grain:30,fish:13},sales:7,acct:{made:1,sold:2,retained:3,dividend:5,legacy:9,revDues:15,spoiled:7},...extra};
}
const tests=[];
function add(label,rows,week=50,fiscal=true) {
  const buildings=rows.map((x,i)=>building(i,x));
  const actual=context(buildings,week,fiscal),reference=context(buildings,week,fiscal);
  const plan=packBuildings(actual.world);
  tests.push({label,actual,reference,plan,accounts:actual.world.buildings.map(b=>b.acct),fills:actual.world.buildings.map(b=>b.runFill)});
}
add('empty',[]);
add('timers and plot accounts',[
  {plot:true,type:'plot',acct:{},retool:1,ramp:{w0:47,len:3},runNoted:0},
  {plot:true,type:'plot',capacity:0,acct:{revFab:4,subsist:2,extra:'leave'},ramp:{w0:50,len:1}},
  {closed:true,retool:4,ramp:{w0:31,len:5},runNoted:.3},
  {mothballed:true,runNoted:.15,runFill:null,retool:-1},
  {retool:.5,runFill:[],ramp:{w0:47,len:4}},
  {acct:{},runFill:undefined,retool:undefined}
]);
add('main goods and held weeks',[
  {moth:2},{runCap:.75,runNoted:0},{moth:4,sales:0},{runCap:0,held:{}},
  {runCap:.5,sales:-1},{runCap:.9,held:{grain:-1}},{runCap:.6,sales:undefined},
  {type:'mixed',runCap:.35},{type:'shop',runCap:.2},{type:'office',runNoted:.5},
  {type:'mixed',runNoted:.98},{runCap:0,runNoted:.05},{runNoted:0,runCap:.04999},
  {runCap:1.5,moth:1.2},{runCap:-1},{moth:9},{state:0,capacity:0,moth:2}
]);
add('no budget',[{runCap:.25},{runCap:.1,runNoted:0},{type:'shop',moth:3}],0,false);
function native(inputs) {
  const output=execFileSync('dotnet',['bin/Release/net8.0/Parity.dll','weeklyBuildings'],
    {cwd:import.meta.dirname,input:inputs.map(x=>JSON.stringify(x)).join('\n')+'\n',encoding:'utf8'});
  const replies=output.trim().split(/\r?\n/).map(x=>JSON.parse(x));
  assert.equal(replies.length,inputs.length);
  return replies;
}
const plans=native(tests.map(({plan})=>({plan})));
const updates=native(tests.map(({actual,reference,label},i)=>{
  const packet=weeklyBuildingInputs(actual,plans[i].runs);
  assert.deepEqual(actual.world,reference.world,label+' projection');
  assert.deepEqual(actual.scratch,reference.scratch,label+' projection scratch');
  beginWeek(reference);
  plan(reference);
  return packet;
}));
let reasons=0;
tests.forEach(({label,actual,reference,accounts,fills},i)=>{
  applyWeeklyBuildings(actual,updates[i]);
  assert.deepEqual(actual.events,reference.events,label+' callback order');
  assert.deepEqual(actual.world,reference.world,label+' world');
  assert.deepEqual(actual.scratch,reference.scratch,label+' scratch');
  actual.world.buildings.forEach((b,j)=>{
    assert.equal(b.acct,accounts[j],label+' account identity');
    assert.deepEqual(Object.keys(b.acct),Object.keys(reference.world.buildings[j].acct),label+' account keys');
    assert.equal(b.runFill,fills[j],label+' runFill identity');
  });
  reasons+=actual.events.length;
});
const observations=tests[2].actual.events.map(e=>e.r);
assert.ok(observations.some(r=>r.target?.id==='fish' && r.because[0].value===13/7));
assert.ok(observations.some(r=>!r.target));
assert.ok(observations.some(r=>r.because[0].value===1e9));
console.log('Weekly buildings:',tests.length,'fixtures and',reasons,'production reasons matched.');
