import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { decodeValue, encodeValue } from '../../saves/codec.js';
import { monthStart, needs, decide, separate, match, plotsStep, settleGroups, fitStaff } from '../../core/labour/market.js';
import { settle } from '../../core/labour/plots.js';

const cwd = import.meta.dirname;
const root = resolve(process.argv[2]);
const read = name => readFileSync(resolve(root,name));
const plain = x => JSON.parse(JSON.stringify(x,(_,v)=>ArrayBuffer.isView(v)?Array.from(v):v));
function compare(a,b,path) {
  if (a===b) return;
  if (a&&b&&typeof a==='object'&&typeof b==='object') {
    for (const k of new Set([...Object.keys(a),...Object.keys(b)])) compare(a[k],b[k],path+'.'+k);
    return;
  }
  assert.fail(path+' native '+a+' expected '+b);
}
execFileSync('dotnet',['build','-c','Release','-p:NuGetAudit=false'],{cwd,stdio:'inherit'});
for (const id of process.argv.length>3?process.argv.slice(3):['test5','mid12','aurelith','earth1836','earth']) {
  const tables=JSON.parse(read(id+'.runtime.json'));
  for (const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  for (const mode of id==='test5'?['weekly','fit','absent','stale','axis']:['weekly','fit']) {
    const save=JSON.parse(gunzipSync(read(id+'.opening.gz')));
    const world=decodeValue(save.state), reasons=[], scratch={};
    const ctx={world,tables,scratch,reason:r=>reasons.push({week:world.week,...r}),alert:a=>world.alerts.push({week:world.week,...a})};
    monthStart(ctx); needs(ctx); decide(ctx);
    if (mode==='fit') {
      const b=world.buildings.find(b=>!b.plot&&b.emp?.some(x=>x>0));
      if(b)b.mothballed=true;
    }
    save.state=encodeValue(world);
    reasons.length=0;
    const input=JSON.stringify({save,scratch:plain({emp:scratch.emp,lab:scratch.lab})});
    separate(ctx);match(ctx);plotsStep(ctx);settleGroups(ctx);
    if (mode!=='weekly') {
      settle(ctx);
      if (mode==='absent') delete scratch.emp;
      if (mode==='stale') scratch.emp.nB=-1;
      if (mode==='axis') scratch.emp.J=[];
      fitStaff(ctx);
    }
    const native=JSON.parse(execFileSync('dotnet',['bin/Release/net8.0/AllocationChecks.dll',root,id,mode],
      {cwd,input,maxBuffer:512*1024*1024}));
    compare(native.reasons,reasons,id+'.reasons');
    compare(native.scratch,plain({emp:scratch.emp,lab:scratch.lab}),id+'.scratch');
    compare(decodeValue(native.state),world,id+'.world');
    console.log(id,mode,reasons.length,'reasons, scratch and world matched');
  }
}
