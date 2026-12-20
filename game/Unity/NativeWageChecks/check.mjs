import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { deepStrictEqual } from 'node:assert';
import { gunzipSync } from 'node:zlib';
import { decodeValue, encodeValue } from '../../saves/codec.js';
import { payWages, derive, recordWeek, monthEnd } from '../../core/labour/market.js';
import '../../core/tick.js';

const dir = resolve(process.argv[2]);
const opts = { cwd: import.meta.dirname, windowsHide: true };
if(!process.argv.includes('--no-build')) execFileSync('dotnet',['build','-c','Release'],opts);
for (const id of ['test5','mid12','aurelith']) {
  const read = suffix => readFileSync(join(dir,id+suffix));
  const tables = JSON.parse(read('.runtime.json'));
  for(const t of Object.values(tables)) t.index = new Map(t.rows.map((r,i)=>[r.id,i]));
  const save = JSON.parse(gunzipSync(read('.opening.gz')));
  for (const close of [false,true]) {
    const w = decodeValue(save.state), reasons = [];
    const {labour:l, households:h, buildings:B, dims:{nStates:S}} = w;
    const P = l.profIds.length, sv = l.profIds.indexOf('servants');
    const scratch = {emp:{nB:B.length,J:Array(h.cash.length).fill(0),svNeed:Array(S).fill(1),svGot:Array(S).fill(.7)}};
    const ctx = {world:w,tables,scratch,reason:r=>reasons.push({week:w.week,...r}),alert:a=>w.alerts.push({week:w.week,...a})};
    if (close) {
      l.months=5;
      if(w.politics) w.politics.outMult.fill(0,0,4);
      if(sv>=0) {
        h.svcWant[0]=3; h.cash[0]=0;
        l.hired[sv]=2.1; l.from[sv*P+sv]=2.1; l.svLast[0]=3; l.noted[sv]=0;
      }
      const b=B.find(x=>!x.plot && x.emp?.length);
      Object.assign(b,{excessMonth:2,quitMonth:3,poachedMonth:.5,poachFrom:8,
        shares:[{type:4,lv:2},{type:4,lv:1,heldBy:0},{type:3,lv:3}]});
      b.acct.profit=3.2;
      if(l.plotIn) {l.plotIn[0]=3;l.plotQuit[0]=.15;l.plotOut[0]=1;}
    }
    const input = JSON.stringify({save:{...save,state:encodeValue(w)},scratch,close});
    const result = JSON.parse(execFileSync('dotnet',['bin/Release/net8.0/NativeWageChecks.dll',dir,id],
      {...opts,input,maxBuffer:256*1024*1024}));
    payWages(ctx); derive(ctx); recordWeek(ctx); if(close) monthEnd(ctx);
    deepStrictEqual(result.reasons,reasons);
    deepStrictEqual(result.paid,[...scratch.lab.svcPaid]);
    const actual=decodeValue(result.state);
    for(const key of Object.keys(w)) deepStrictEqual(actual[key],w[key],id+' '+key);
    console.log(id,close?'month':'week',B.length,'buildings',reasons.length,'reasons',w.alerts.length,'alerts');
  }
}
