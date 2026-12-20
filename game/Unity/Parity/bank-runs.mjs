import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { deepStrictEqual } from 'node:assert';
import { join,resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { decodeValue } from '../../saves/codec.js';
import { weekly } from '../../core/finance/banks.js';
import { HOLDER } from '../../core/money.js';

const root=resolve(process.argv[2]), read=name=>readFileSync(join(root,name));
const {runInputs,applyRuns}=await import(pathToFileURL(join(root,'Runtime/views/bank-runs.mjs')));
const opts={cwd:import.meta.dirname,encoding:'utf8',windowsHide:true,maxBuffer:16*1024*1024};
execFileSync('dotnet',['build','-c','Release'],opts);
let count=0;
for(const {id} of JSON.parse(read('catalog.json'))) {
  const {state}=JSON.parse(gunzipSync(read(id+'.opening.gz')));
  const tables=JSON.parse(read(id+'.runtime.json'));
  for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const {banks,nations,central,continent,dims}=state;
  for(const v of [0,1,2,3]) {
    const w=decodeValue({banks,nations,central,continent,dims,week:17});
    w.credit={loans:[]};
    w.flows={bankOp:new Float64Array(0)};
    for(let n=0;n<w.dims.nNations;n++) {
      const b=w.banks;
      if(v===0) continue;
      w.nations.banking[n]=v;
      w.nations.standard[n]=n%4;
      w.nations.ownersCash[n]=81;
      b.conf[n]=n%2?90:12; b.capital[n]=n%3?200:-10;
      b.silver[n]=250; b.gold[n]=n%2?4:15; b.deposits[n]=500;
      b.loans[n]=131; b.hoard[n]=n%2?20:0; b.hoardGold[n]=b.hoard[n]*w.nations.par[n];
      b.hoardSilver[n]=0; b.running[n]=n%2; b.calling[n]=n%3===1?1:0;
      b.freezeUntil[n]=n%5===4?100:0;
      for(const owner of [n,(n+1)%w.dims.nNations])
        w.credit.loans.push({kind:'term',principal:64,arrears:1.5,bType:HOLDER.OWNERS,bId:owner,bank:n,cur:n});
    }
    function context(world) {
      const events=[];
      return {world,tables,date:{monthEnd:false},events,reason:r=>events.push(r),alert:a=>events.push(a)};
    }
    const ref=context(w), actual=context(structuredClone(w));
    weekly(ref);
    const input=JSON.stringify(runInputs(actual))+'\n';
    const result=JSON.parse(execFileSync('dotnet',['bin/Release/net8.0/Parity.dll','bankRuns'],{...opts,input}));
    applyRuns(actual,result);
    deepStrictEqual(actual.events,ref.events,id+' bank run records '+v);
    deepStrictEqual(actual.world,ref.world,id+' bank balances '+v);
    count+=w.dims.nNations;
  }
}
console.log(count,'bank snapshots matched for runs, returning coin, lending room and repayments');
