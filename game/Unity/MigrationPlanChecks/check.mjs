import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { decodeValue } from '../../saves/codec.js';
import { read as inputs } from '../../core/pop/inputs.js';
import { landWeeks, plan } from '../../core/pop/migration.js';
import { meta } from '../../core/pop/state.js';
import { legGraph } from '../../core/trade/legs.js';

const cwd=import.meta.dirname;
const dir=resolve(process.argv[2] ?? resolve(cwd,'../Assets/StreamingAssets/Ledger'));
const read=name=>readFileSync(resolve(dir,name));
const { migrationPlans }=await import(pathToFileURL(resolve(dir,'Runtime/views/migration-plans.mjs')));
execFileSync('dotnet',['build','-c','Release','--nologo','-p:NuGetAudit=false'],{cwd,stdio:'inherit'});
for (const {id} of JSON.parse(read('catalog.json'))) {
  const tables=JSON.parse(read(id+'.runtime.json'));
  for (const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const w=decodeValue(JSON.parse(gunzipSync(read(id+'.opening.gz'))).state);
  const m=meta(tables), S=w.dims.nStates, N=w.dims.nNations, L=legGraph(tables).n;
  const I=inputs({world:w,tables}), cases=[];
  function check(world,values=I,mf=12*4/52) {
    const ctx={world,tables};
    const LW=landWeeks(world,tables);
    const exits=world.pop.switch.migration?plan(ctx,values,mf,LW):[];
    const gen=migrationPlans(ctx,values,mf), stage=gen.next();
    assert.equal(stage.value.phase,'migrationPlans');
    cases.push({packet:stage.value.packet,gen,LW,exits});
  }
  const enabled={...w,pop:{...w.pop,switch:{...w.pop.switch,migration:true}}};
  check(enabled);
  check({...w,pop:{...w.pop,switch:{...w.pop.switch,migration:false}}});
  const column=(n,fn)=>Float64Array.from({length:n},(_,i)=>fn(i));
  const custom={...enabled,
    legs:{...w.legs,closed:column(L,i=>+(i%11===1)),canal:column(L,i=>+(i%5===1)),railOwn:column(2*L,i=>+(i%7===0))},
    pop:{...enabled.pop,n:column(S*m.nP*3,i=>100+17*(i%7)),
      ties:column(S*S,i=>i%5===1?18*i:0),freeLand:column(S,i=>i%3),
      pin:{plotHome:{[tables.states.rows[0].id]:1.7},plotShare:{'*':0.3}}},
    politics:{...w.politics,pullMult:column(S,i=>1-0.1*(i%4))},
    nations:{...w.nations,landReform:column(N,i=>i%4),immigration:column(N,i=>i%3)},
    diplo:{...w.diplo,union:column(N,i=>i%3===2?-1:0),
      blocs:[{leader:0,members:Array.from({length:N},(_,i)=>i).filter(i=>i%3!==2),principles:{freedom_of_movement:3}}]}};
  const values={...I,wage:column(S*m.nP,i=>1+5*(i%11)),u:column(S*m.nP,i=>(i%8)/7),
    wfh:column(S,i=>3+i%5),yeomanShare:column(S,i=>i%2),plotIncome:column(S,i=>i%4===1?100:0),
    plotRoom:column(S,i=>i%3===2?42:0)};
  check(custom,values,12*5/52);
  check({...custom,legs:null,politics:null,diplo:null,states:{...w.states,nation:new Int32Array(S)},
    pop:{...custom.pop,ties:new Float64Array(S*S),freeLand:new Float64Array(S),pin:null},
    households:{...w.households,onPlot:null}},
    {...values,wage:column(S*m.nP,i=>i<m.nP?1:50000),u:column(S*m.nP,i=>i<m.nP?0.5:0),
      rent:new Float64Array(S),ls:new Float64Array(S*m.nP),plotRoom:new Float64Array(S).fill(10)});
  check({...custom,legs:{...w.legs,closed:new Uint8Array(L).fill(1)}},values);
  const lines=execFileSync('dotnet',['bin/Release/net8.0/MigrationPlanChecks.dll',dir,id],
    {cwd,encoding:'utf8',input:cases.map(c=>JSON.stringify(c.packet)).join('\n'),maxBuffer:128*1024*1024}).trim().split(/\r?\n/);
  assert.equal(lines.length,cases.length);
  for (const [j,c] of cases.entries()) {
    const stage=c.gen.next(JSON.parse(lines[j]));
    assert(stage.done);
    const {LW,exits}=stage.value;
    assert.equal(LW.length,c.LW.length);
    for (let i=0;i<LW.length;i++) assert.equal(LW[i],c.LW[i],id+' case '+j+' travel '+i);
    assert.equal(exits.length,c.exits.length,id+' case '+j+' exits');
    for (let i=0;i<exits.length;i++) assert.deepStrictEqual(exits[i],c.exits[i]);
  }
  console.log(id,cases.length,'cases',S*S*cases.length,'travel cells',cases.reduce((n,c)=>n+c.exits.length,0),'exits');
}
