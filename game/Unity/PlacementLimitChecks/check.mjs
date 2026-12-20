import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const content=resolve(process.argv[2] ?? resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
await import('../../core/stages/politics.js');
await import(pathToFileURL(resolve(content,'Runtime/core/stages/politics.js')));
const browser=new URL('../../core/finance/investment.js?placement-limits',import.meta.url).href;
const hook=registerHooks({load(url,c,next) {
  const m=next(url,c);
  if (url===browser) return {...m,source:m.source+'\nexport {employNow,countLimits};\n'};
  return m;
}});
const {employNow,countLimits}=await import(browser);
hook.deregister();
const {placementLimits}=await import(pathToFileURL(resolve(content,'Runtime/views/placement-limits.mjs')));
function dotnet(args,input) {
  const r=spawnSync('dotnet',args,{cwd:import.meta.dirname,encoding:'utf8',input,maxBuffer:32*1024*1024});
  if (r.error) throw r.error;
  if (r.status) throw Error(r.stdout+r.stderr);
  return r.stdout.trim();
}

const table=rows=>({rows,index:new Map(rows.map((r,i)=>[r.id,i]))});
const staff=[{profession:'hands',qty:1.65},{profession:'operatives',qty:.32}];
const tables={goods:table([]),professions:table(['hands','cottagers','operatives'].map(id=>({id}))),
  buildings:table(['farm','orchard','stock','coalmine','timbercamp','office','fishery'].map(id=>({id,staff:id==='office'?[]:staff}))),
  methods:table([{id:'fast',building:'farm',staff:[{profession:'operatives',qty:.87}]}])};
const types=tables.buildings.rows.length;
const world={week:42,labour:{},households:{employed:[]}};
const local={cells:types*2,offset:Int32Array.of(0,0,0,0,types),buildings:[
  {state:1,type:'farm',capacity:2.3,emp:[.1234],method:'fast',moth:.3,hiredWk:40},
  {state:1,type:'farm',capacity:.4,emp:[],hiredWk:41},
  {state:1,type:'farm',capacity:.1,emp:[2],mothballed:true},
  {state:1,type:'orchard',capacity:2,emp:[2,.3],moth:-1,hiredWk:40,ownerGroup:1},
  {state:1,type:'orchard',capacity:3,emp:[6,7],closed:true,hiredWk:42},
  {state:1,type:'stock',capacity:5,emp:[3],plot:true},
  {state:1,type:'office',capacity:1},
  {state:1,type:'unknown',capacity:13},
  {state:4,type:'farm',capacity:1.3},
  {state:4,type:'farm',capacity:1,emp:[1,2],moth:4},
  {state:4,type:'fishery',capacity:0},
  {state:4,type:'timbercamp',capacity:7.5,emp:new Float64Array([5,3])},
  {state:4,type:'coalmine',capacity:4.75,emp:[4.5,7],hiredWk:42},
  {state:4,type:'coalmine',capacity:-3}
],sites:[
  {state:1,type:'farm',size:3,retool:true},{state:1,type:'stock',size:.4},
  {state:1,type:'orchard',size:6,done:true},{state:1,type:'fishery',size:1,abandoned:true},
  {state:1,type:'timbercamp',size:2.25},{state:4,type:'coalmine',size:2},
  {state:4,type:'unknown',size:.1},{state:4,type:'unknown',size:.2},{state:4,leg:1,size:1}
]};
const fixtures=[
  [{world,tables},local],
  [{world:{...world,labour:null},tables},local],
  [{world:{...world,households:{}},tables},local],
  [{world,tables},{...local,cells:0,sites:[],buildings:[]}],
  [{world,tables:{goods:table([]),buildings:table([{id:'farm',public:true}])}},
    {cells:1,offset:[0],buildings:[{state:0,type:'farm',capacity:.23,emp:[.1]}],sites:[]}]
];
dotnet(['build','-c','Release']);
let cells=0,keys=0;
for (const [ctx,view] of fixtures) {
  const reference=employNow(ctx,view),expected=countLimits(view.buildings,view.sites);
  const gen=placementLimits(ctx,view),{phase,packet}=gen.next().value;
  assert.equal(phase,'placementLimits');
  const r=dotnet(['bin/Release/net8.0/PlacementLimitChecks.dll'],JSON.stringify(packet));
  const {done,value:{employ,used}}=gen.next(JSON.parse(r));
  assert.ok(done);
  assert.ok(used instanceof Map);
  assert.deepEqual([...used],[...expected]);
  keys+=used.size;
  for (const s of view.offset.length===1?[0]:[1,4]) for (let t=0;t<ctx.tables.buildings.rows.length;t++) {
    assert.deepEqual(employ(s,t),reference(s,t));
    cells++;
  }
}
console.log('PlacementLimitChecks:',fixtures.length,'fixtures,',cells,'staffing cells and',keys,'ordered land limit entries matched.');
