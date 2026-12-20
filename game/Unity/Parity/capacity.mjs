import { readFileSync } from 'node:fs';
import { join,resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { deepStrictEqual } from 'node:assert';
import { gunzipSync } from 'node:zlib';
import { decodeValue } from '../../saves/codec.js';
import { allocateCapacity, legGraph } from '../../core/trade/legs.js';

const dir=resolve(process.argv[2]);
const {capacityInputs,applyCapacity}=await import(pathToFileURL(join(dir,'Runtime/views/capacity.mjs')));
const read=name=>readFileSync(join(dir,name));
const opts={cwd:import.meta.dirname,windowsHide:true,encoding:'utf8',maxBuffer:16*1024*1024};
execFileSync('dotnet',['build','-c','Release'],opts);
let count=0;
for(const id of ['test5','mid12','aurelith']) {
  const tables=JSON.parse(read(id+'.runtime.json'));
  for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const {state}=JSON.parse(gunzipSync(read(id+'.opening.gz')));
  const w=decodeValue(state), G=legGraph(tables);
  for(const free of [false,true]) {
    w.trade.freeFreight=free;
    const routes=structuredClone(w.trade.routes);
    for(let i=0;i<G.n;i++) {
      w.legs.closed[i]=+(i%11===0);
      for(let m=0;m<=3;m++)
        routes.push({order:50000+i/7,waiting:i%5,good:0,legs:[i],modes:[m]});
    }
    for(let s=0;s<w.dims.nStates;s++) {
      routes.push({order:12,waiting:2,good:0,legs:[s],modes:[4]});
      routes.push({order:10,waiting:0,good:0,legs:[],modes:[],sea:{port:s}});
    }
    const actual=structuredClone(routes),world=structuredClone(w);
    const expectedReasons=[],reasons=[];
    const ctx={world,tables,reason:r=>reasons.push(r)};
    const packet=capacityInputs(ctx,actual);
    const reply=execFileSync('dotnet',['bin/Release/net8.0/Parity.dll','capacity'],
      {...opts,input:JSON.stringify(packet)+'\n'}).trim();
    const expected=allocateCapacity(w,tables,routes,r=>expectedReasons.push(r));
    const changed=applyCapacity(ctx,actual,reply);
    deepStrictEqual(changed,expected,id+' repricing flags');
    deepStrictEqual(world.legs,w.legs,id+' capacity accounting');
    deepStrictEqual(actual,routes,id+' orders and freight splits');
    deepStrictEqual(reasons,expectedReasons,id+' full and free transitions');
    count+=actual.length;
  }
}
console.log(count,'freight allocations matched, including closed links, port closures and free freight');
