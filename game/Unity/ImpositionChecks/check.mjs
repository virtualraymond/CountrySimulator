import '../../core/stages/politics.js';
import assert from 'node:assert/strict';
import { execFileSync,spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { decodeValue } from '../../saves/codec.js';
import { runImpositions } from '../../core/politics/imposition.js';
import { L,NLG } from '../../core/politics/consts.js';
import { lawInfo } from '../../core/politics/laws.js';

const moduleUrl=src=>'data:text/javascript;base64,'+Buffer.from(src).toString('base64');
const shared=new URL('../../core/politics/imposition.js',import.meta.url);
const hooks=moduleUrl(readFileSync(shared,'utf8').replace(/from '([.][^']+)'/g,(_,path)=>"from '"+new URL(path,shared).href+"'")+
  '\nexport {drop,bump};');
const source=readFileSync(new URL('../Tools/views/impositions.mjs',import.meta.url),'utf8')
  .replace('../core/politics/imposition.js',hooks)
  .replaceAll("from '../core/","from '"+new URL('../../core/',import.meta.url).href);
const {impositions}=await import(moduleUrl(source));
const cwd=import.meta.dirname;
const dir=resolve(process.argv[2]??resolve(cwd,'../Assets/StreamingAssets/Ledger'));
const read=name=>readFileSync(resolve(dir,name));
execFileSync('dotnet',['build','-c','Release','--nologo','-p:NuGetAudit=false'],{cwd,stdio:'inherit'});
const proc=spawn('dotnet',['bin/Release/net8.0/ImpositionChecks.dll'],{cwd,stdio:['pipe','pipe','inherit']});
const closed=once(proc,'close');
const reader=createInterface({input:proc.stdout})[Symbol.asyncIterator]();
const acts=new Set();
let cases=0,draws=0;
try {
  for (const {id} of JSON.parse(read('catalog.json'))) {
    const tables=JSON.parse(read(id+'.runtime.json'));
    for(const t of Object.values(tables))t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
    const w=decodeValue(JSON.parse(gunzipSync(read(id+'.opening.gz'))).state);
    const N=w.dims.nNations,lg=L.EDUCATION;
    async function check(opts={},rolls=[]) {
      const {active=true,done=false,lost=false,busy=false,on=false,human=false,ask=false,age=300,mixed=false}=opts;
      function context() {
        const events=[],week=420;
        const world={...w,week,setup:{...w.setup,player:human?1:-1},politics:structuredClone(w.politics),diplo:structuredClone(w.diplo)};
        const P=world.politics,D=world.diplo;
        if (active) {
          D.blocs=[{leader:0,members:[0,1,2,3],cohesion:3,principles:{advanced_research:1}}];
          D.union.fill(0);
          D.rel.fill(95);
          P.law[lg]=lost?0:1;
          P.law[NLG+lg]=done?1:0;
          P.impositionUntil=new Int32Array(N);
          P.campaign[1]=busy?{lg:L.PRESS,target:1,checks:1}:on?{lg,target:1,checks:1}:null;
          if (world.nations.tech) world.nations.tech=world.nations.tech.slice().fill(1);
          const x={leader:0,target:1,lg,step:1,start:week-age,stage:ask?'ask':'open',enacted:on?1:0};
          D.impose=[x];
          if (mixed) {
            P.law[2*NLG+lg]=1;
            P.law[3*NLG+lg]=0;
            D.impose.push({...x,target:2},{...x,target:3,leader:2});
          }
        }
        let i=0;
        return {world,tables,events,reason:r=>{events.push(r);acts.add(r.act);},alert:a=>events.push(a),
          rng:{stream:name=>{events.push(name);return {next:()=>{const roll=rolls[i++]??.99;events.push(roll);return roll;}};}}};
      }
      const a=context(),b=context();
      runImpositions(b);
      const gen=impositions(a);
      let request=gen.next();
      while (!request.done) {
        assert.equal(request.value.phase,'impositions');
        proc.stdin.write(JSON.stringify(request.value.packet)+'\n');
        const line=await reader.next();
        assert(!line.done);
        request=gen.next(JSON.parse(line.value));
      }
      assert.deepStrictEqual(a.events,b.events);
      assert.deepStrictEqual(a.world.politics,b.world.politics);
      assert.deepStrictEqual(a.world.diplo,b.world.diplo);
      draws+=a.events.filter(x=>typeof x==='number').length;
      cases++;
    }
    await check({active:false});
    if (!w.diplo || !lawInfo(tables) || N<4) continue;
    for(const opts of [{done:true,lost:true},{lost:true,on:true},{lost:true,busy:true},{ask:true},{human:true},
      {busy:true},{on:true},{mixed:true},{age:71},{age:143},{age:144},{age:214},{age:287}]) {
      await check(opts,[0,0]);
      await check(opts,[.999,.01]);
    }
  }
  assert.deepEqual(acts,new Set(['impose_done','impose_ended','impose_enact','impose_refused']));
  console.log({cases,draws,acts:[...acts]});
} finally {
  proc.stdin.end();
  await closed;
}
