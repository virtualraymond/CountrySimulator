import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { deepStrictEqual } from 'node:assert';
import { gunzipSync } from 'node:zlib';
import { decodeValue, encodeValue } from '../../saves/codec.js';
import { split, payDividend, payGovDividend } from '../../core/finance/dividends.js';
import { cover } from '../../core/finance/firms.js';
import '../../core/tick.js';

const dir = resolve(process.argv[2]);
const opts = { cwd: import.meta.dirname, windowsHide: true };
if(!process.argv.includes('--no-build')) execFileSync('dotnet',['build','-c','Release'],opts);
for (const id of ['test5','aurelith']) {
  const read = suffix => readFileSync(join(dir,id+suffix));
  const tables = JSON.parse(read('.runtime.json'));
  for(const t of Object.values(tables)) t.index = new Map(t.rows.map((r,i)=>[r.id,i]));
  const save = JSON.parse(gunzipSync(read('.opening.gz')));
  const w = decodeValue(save.state), reasons=[], actions=[], outcomes=[];
  const ctx = {world:w,tables,scratch:{},reason:r=>reasons.push({week:w.week,...r}),alert:a=>w.alerts.push({week:w.week,...a})};
  const {buildings:B,nations:N,states:S,dims:{nNations:count}}=w;
  for(let n=0;n<count;n++) {
    N.econ[n]=n%4;
    if(w.bureau) w.bureau.d[n]=n%3/8;
    const bs=B.flatMap((row,i)=>!row.plot && S.nation[row.state]===n?[i]:[]);
    if(bs.length<2)continue;
    const [b,other]=bs;
    Object.assign(B[b],{ownerType:3,ownerNation:n,foundingLevels:0,cash:50,shares:[{lv:1,id:n,type:3,cash:-1},{lv:2,id:n,type:4,cash:-2}]});
    if(N.spell) N.spell[n]=1;
    N.treasury[n]=.5;
    const abroad=(n+1)%count;
    for(const type of [b,other]) actions.push({kind:'private',b:type,n,x:3.781});
    actions.push({kind:'private',b,n:abroad,x:2.01},{kind:'government',b,n,x:2.7});
    actions.push({kind:'cover',b,n,x:1.1,share:0},{kind:'cover',b,n,x:2.4,share:1},{kind:'cover',b,n,x:2.7,share:1});
    Object.assign(B[other],{ownerType:3,ownerNation:abroad});
    actions.push({kind:'cover',b:other,n:abroad,x:1.1});
  }
  const input = JSON.stringify({save:{...save,state:encodeValue(w)},actions});
  const result = JSON.parse(execFileSync('dotnet',['bin/Release/net8.0/DividendChecks.dll',dir,id],
      {...opts,input,maxBuffer:256*1024*1024}));
  for(const {kind,b,n,x,share} of actions) {
    const bd=B[b];
    if(kind==='private') outcomes.push(split(w,tables,bd.type,bd.state,n,bd),payDividend(ctx,b,n,x));
    if(kind==='government') outcomes.push(payGovDividend(ctx,b,n,x));
    if(kind==='cover') outcomes.push(cover(ctx,b,x,share==null?null:bd.shares[share]));
  }
  deepStrictEqual(result.outcomes,outcomes);
  deepStrictEqual(result.reasons,reasons);
  const actual=decodeValue(result.state);
  for(const key of Object.keys(w)) deepStrictEqual(actual[key],w[key],id+' '+key);
  console.log(id,actions.length,'payments and covers',outcomes.length,'results');
}
