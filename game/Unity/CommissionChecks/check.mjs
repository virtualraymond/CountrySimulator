import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { gunzipSync } from 'node:zlib';

const dir=resolve(process.argv[2]??resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const read=name=>readFileSync(resolve(dir,name));
const views=new URL('../Tools/views/',import.meta.url);
const hooks=registerHooks({
  resolve(spec,ctx,next) {
    if(ctx.parentURL?.startsWith(views.href)&&spec.startsWith('../core/')) return next('../../'+spec,ctx);
    return next(spec,ctx);
  },
});
const {commission:native}=await import('../Tools/views/commission.mjs');
const {commission}=await import('../../core/progress/losses.js');
const {decodeValue}=await import('../../saves/codec.js');
hooks.deregister();

const tables=JSON.parse(read('aurelith.runtime.json'));
for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
const {state}=JSON.parse(gunzipSync(read('aurelith.opening.gz')));
const fields=['dims','progress','nations','states','banks','fin','flows','credit','fiscal','continent','central'];
const opening=decodeValue(Object.fromEntries(fields.filter(key=>key in state).map(key=>[key,state[key]])));
function context(world,monthEnd) {
  const events=[];
  const record=event=>events.push({event,month:Array.from(world.progress.commissionMonth),
    cash:Array.from(world.nations.treasury),faces:world.credit?.bonds?.map(b=>b.face)});
  return {world,tables,events,date:{monthEnd},alert:record,reason:record};
}

function fixture(mode) {
  const w=structuredClone(opening), p=w.progress, N=w.nations;
  w.week=130;
  p.commissionUntil.fill(130);
  if(mode!=='expired') p.commissionUntil.set([131,132,130,133]);
  p.commissionMonth.set([1.25,0,3.75,4]);
  p.commissionPaid.set([11,21,32,34]);
  p.commissionTariff.set([110,220,330,440]);
  N.treasury.fill(500);
  N.tariffWeek.set([101.3,250,345,-2]);
  N.debt.set([120,77,444,22]);
  N.par.set([.95,1.05,1.75,.61]);
  w.banks.gold.fill(5e5);
  w.banks.silver.fill(5e5);
  w.credit.bonds=[];
  function add(issuer,holderType,holder,face) {
    w.credit.bonds.push({id:w.credit.bonds.length,issuer,holderType,holder,face,rate:.06,term:520});
  }
  add(1,'foreign',0,42);
  add(0,'owners',0,13.7);
  add(2,'bank',2,444);
  add(0,'bank',0,72.95);
  add(1,'owners',1,35);
  add(0,'bank',0,0);
  add(0,'foreign',1,33.35);
  add(3,'owners',3,22);
  if(mode==='limited') {N.treasury[0]=12.151; N.debt[1]=11.171;}
  if(mode==='overpaid') {N.debt[0]=800;N.tariffWeek[0]=1200;}
  if(mode==='negative') {N.treasury[0]=-2;N.debt[1]=-50;}
  if(mode==='empty') w.credit.bonds=[];
  if(mode==='legacy') {delete w.credit;delete N.debt;delete N.tariffWeek;}
  if(mode==='interbank') {w.banks.gold.fill(0);w.banks.silver.fill(0);}
  return w;
}
execFileSync('dotnet',['build','-c','Release','--nologo'],{cwd:import.meta.dirname,stdio:'inherit'});
const worker=spawn('dotnet',['bin/Release/net8.0/CommissionChecks.dll',dir],{cwd:import.meta.dirname,stdio:['pipe','pipe','inherit']});
const closed=once(worker,'close');
const lines=createInterface({input:worker.stdout})[Symbol.asyncIterator]();

async function drive(g) {
  let step=g.next();
  while(!step.done) {
    const {packet,phase}=step.value;
    assert.ok(['commission'].includes(phase));
    worker.stdin.write(JSON.stringify(packet)+'\n');
    step=g.next(JSON.parse((await lines.next()).value));
  }
  return step.value;
}



try {
  for(const mode of ['expired','regular','limited','overpaid','negative','empty','legacy','interbank']) {
    for(const end of [false,true]) {
      const w=fixture(mode);
      const actual=context(w,end), expected=context(structuredClone(w),end);
      const out=w.flows.treasuryOut.slice();
      commission(expected);
      await drive(native(actual));
      assert.deepEqual(actual.events,expected.events);
      assert.deepEqual(w,expected.world);
      assert.deepEqual(w.flows.treasuryOut,out);
      assert.equal(w.progress.commissionMonth[2],3.75);
      if(mode==='regular') {
        assert.equal(w.nations.debt[1],0);
        assert.equal(w.progress.commissionTariff[3],438);
        assert.equal(w.progress.commissionMonth[3],end?0:4);
      }
      if(mode==='overpaid') assert.ok(w.credit.bonds.filter(b=>b.issuer===0).every(b=>b.face===0));
      if(mode==='interbank') assert.ok(w.credit.loans.length>opening.credit.loans.length);
    }
    console.log(mode,'weekly and month-end commission matched');
  }
} finally {
  worker.stdin.end();
  await closed;
}
