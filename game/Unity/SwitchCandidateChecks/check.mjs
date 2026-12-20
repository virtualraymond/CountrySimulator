import '../../core/stages/politics.js';
import assert from 'node:assert/strict';
import { execFileSync,spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { decodeValue } from '../../saves/codec.js';
import { createRng } from '../../core/rng.js';

const moduleUrl=src=>'data:text/javascript;base64,'+Buffer.from(src).toString('base64');
const shared=new URL('../../core/finance/investment.js',import.meta.url);
const hooks=moduleUrl(readFileSync(shared,'utf8').replace(/from '([.][^']+)'/g,(_,path)=>"from '"+new URL(path,shared).href+"'")+
  '\nexport {methodsOf,ownersRetool,marginWeek};');
const {switchCandidates}=await import(hooks);
const source=readFileSync(new URL('../Tools/views/switch-candidates.mjs',import.meta.url),'utf8')
  .replace('../core/finance/investment.js',hooks)
  .replaceAll("from '../core/","from '"+new URL('../../core/',import.meta.url).href);
const {nativeSwitchCandidates}=await import(moduleUrl(source));
const cwd=import.meta.dirname;
const dir=resolve(process.argv[2]??resolve(cwd,'../Assets/StreamingAssets/Ledger'));
const read=name=>readFileSync(resolve(dir,name));
execFileSync('dotnet',['build','-c','Release','--nologo','-p:NuGetAudit=false'],{cwd,stdio:'inherit'});
const proc=spawn('dotnet',['bin/Release/net8.0/SwitchCandidateChecks.dll'],{cwd,stdio:['pipe','pipe','inherit']});
const closed=once(proc,'close');
const reader=createInterface({input:proc.stdout})[Symbol.asyncIterator]();
let cases=0,proposals=0,water=0;
async function solve(packet) {
  proc.stdin.write(JSON.stringify(packet)+'\n');
  const line=await reader.next();
  assert(!line.done);
  return JSON.parse(line.value);
}
try {
  for (const {id} of JSON.parse(read('catalog.json'))) {
    const tables=JSON.parse(read(id+'.runtime.json'));
    for(const t of Object.values(tables))t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
    const w=decodeValue(JSON.parse(gunzipSync(read(id+'.opening.gz'))).state);
    const N=w.dims.nNations;
    async function check(n,owned,hosted) {
      const ctx={world:w,tables,rng:createRng('methods')};
      const initial=ctx.rng.getState();
      const expected=switchCandidates(ctx,n,Infinity,owned,hosted);
      const gen=nativeSwitchCandidates(ctx,n,Infinity,owned,hosted);
      let request=gen.next();
      while (!request.done) {
        assert.equal(request.value.phase,'switchCandidates');
        request=gen.next(await solve(request.value.packet));
      }
      assert.deepStrictEqual(ctx.rng.getState(),initial);
      assert.deepStrictEqual(request.value,expected);
      for (const [i,c] of expected.entries()) {
        assert.strictEqual(request.value[i].alt,c.alt);
        if (c.alt.id.includes('water_turbines')) water++;
      }
      cases++;
      proposals+=expected.length;
      return expected;
    }
    const owners=Array.from({length:N},()=>[]),hosts=Array.from({length:N},()=>[]);
    for (const [i,b] of w.buildings.entries()) {
      const host=w.states.nation[b.state];
      owners[b.ownerNation??host]?.push(i);
      hosts[host]?.push(b);
    }
    for (let n=0;n<N;n++) await check(n,owners[n],hosts[n]);
    if(!tables.methods || !tables.techs || !w.nations.tech) continue;
    w.week=79;
    w.nations.tech.fill(1);
    for(let n=0;n<Math.min(8,N);n++) await check(n,owners[n].slice().reverse(),hosts[n]);
    const s=tables.states.rows.findIndex((x,i)=>x.river && w.states.nation[i]>=0);
    const dry=tables.states.rows.findIndex((x,i)=>!x.river && w.states.nation[i]>=0);
    if(s<0 || dry<0 || !tables.methods.index.has('powerstation.coal_dynamos')) continue;
    const n=w.states.nation[s],coal=tables.goods.index.get('coal');
    w.nations.econ[n]=1;
    for(const state of [s,dry]) w.markets.pe[state*w.dims.nGoods+coal]=1e7;
    const base={type:'powerstation',method:'powerstation.coal_dynamos',state:s,capacity:3,ownerNation:n};
    w.buildings=[base,{...base,state:dry},{...base,method:'powerstation.water_turbines_river_sites',capacity:1,ownerNation:(n+1)%N},
      ...[{hold:1},{closed:true},{plot:1},{ramp:{}},{playerMethod:true},{bankHeld:1},{capacity:0},{methodWeek:78},{ownerType:4},{}]
        .map(options=>({...base,...options}))];
    w.sites=[{retool:{b:w.buildings.length-1}}];
    const offers=await check(n);
    assert.equal(offers.length,1);
    assert.equal(offers[0].b,0);
    assert.ok(offers[0].k>0);
    w.nations.econ[n]=3;
    assert.equal((await check(n)).length,0);
  }
  const pack=data=>Buffer.from(Float64Array.from(data).buffer).toString('base64');
  const tie=await solve({levels:pack([0,5,2,0,6,6]),quotes:pack([4,0,10,3,99,5,11,27,6,11,9,6,10,8,0,10,1,23,5,10])});
  const bytes=Buffer.from(tie.selected,'base64');
  assert.equal(bytes.length,24);
  assert.equal(bytes.readInt32LE(4),99);
  assert.equal(bytes.readDoubleLE(8),52);
  assert.equal(bytes.readDoubleLE(16),.25);
  assert.ok(proposals && water);
  console.log({cases,proposals,water});
} finally {
  proc.stdin.end();
  await closed;
}
