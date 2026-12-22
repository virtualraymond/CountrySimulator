import '../../core/tick.js';
import { privateQuote } from '../../core/finance/investment.js';
import { decodeValue } from '../../saves/codec.js';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { equal, deepStrictEqual, ok } from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir=resolve(process.argv[2]);
const {quoteOwner}=await import(pathToFileURL(resolve(dir,'Runtime/views/private-quotes.mjs')));
const read=file=>readFileSync(resolve(dir,'aurelith.'+file));
const tables=JSON.parse(read('runtime.json'));
for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
const world=decodeValue(JSON.parse(gunzipSync(read('opening.gz'))).state);
const ctx={world,tables}, cases=[];
let funded=0,smaller=0,rejected=0,short=0;
for(let i=0;i<160;i++) {
  const n=i%world.dims.nNations;
  const available=[0,25,50,80,110,140,800][i%7];
  const room=Float64Array.from(world.banks.room,()=>i%3?2000:0);
  const byHost=[],cache=new Map();
  const items=Array.from({length:5},(_,j)=>({c:{
    state:j,type:'test',host:i%9===0?(n+1)%world.dims.nNations:n,
    whole:i%2===0,scale:100,perUnit:{exp:[-1,4,12,25,90][j],cost:100,T:j/4},
    place:{staff:{prof:0,perCap:5,free:i%11===0?1:100},own:{ring:i%5===0,exp:12},
      employ:{share:i%13===0?.5:1,hired:false},moth:i%17===0,room:i%19===0?0:Infinity}
  }}));
  const expected=items.map(({c})=>{
    // The historical no-lender outcome preserves sizing and returns.
    const copy=structuredClone(c), quote=privateQuote(ctx,n,copy,available,new Float64Array(room.length),0,[]);
    quote.loan=copy.funding.loan=0;
    if(quote.size<quote.planned)quote.size=copy.funding.size=quote.equity/copy.perUnit.cost;
    if(!quote.why)funded++;
    if(quote.why==='owners_cash')short++;
    if(quote.size<quote.planned)smaller++;
    if(quote.why)rejected++;
    return {quote,copy};
  });
  const quote=j=>quoteOwner(ctx,n,items[j].c,available,room,0,byHost,cache,items.slice(j+1),new Map(),new Map());
  const first=quote(0), step=first.next();
  equal(step.value.phase,'privateQuotes');
  cases.push({packet:step.value.packet,check(reply){
    for(let j=0;j<items.length;j++){
      const result=j===0?first.next(reply):quote(j).next();
      equal(result.value.loan,0);
      equal(result.value.lender,null);
      if(!result.value.why)equal(result.value.cost,result.value.equity);
      deepStrictEqual(result,{done:true,value:expected[j].quote});
      deepStrictEqual(items[j].c,expected[j].copy);
    }
  }});
}
const options={cwd:import.meta.dirname,encoding:'utf8',windowsHide:true,maxBuffer:32*1024*1024};
execFileSync('dotnet',['build','-c','Release'],options);
const input=cases.map(c=>JSON.stringify(c.packet)).join('\n')+'\n';
const answers=execFileSync('dotnet',['bin/Release/net8.0/Parity.dll','privateQuotes'],{...options,input}).trim().split(/\r?\n/);
equal(answers.length,cases.length);
cases.forEach(({check},i)=>check(JSON.parse(answers[i])));
ok(funded&&smaller&&rejected&&short);
console.log('800 private quotes matched',{funded,smaller,rejected,short});
