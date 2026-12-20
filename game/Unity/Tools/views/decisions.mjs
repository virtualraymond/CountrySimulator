// Inputs depend on the live market, laws and recipes. Do not mutate the
// buildings here, especially before the first construction wage is evaluated.
import { labourParams } from '../core/labour/params.js';
import { linesOf, signals, floorOf, decisionMargin, expectedWeek, pinOf, nationMean } from '../core/labour/market.js';
import { salesShare } from '../core/production.js';
import { HOLDER } from '../core/money.js';
import { CONSTRUCTION } from '../core/finance/construction.js';

export function decisionInputs(ctx, native=false, omitStaff=false) {
  const { world:w, tables, scratch:{emp:e} } = ctx, lp = labourParams(tables), rows=[];
  for (let b=0; b<w.buildings.length; b++) {
    const bd=w.buildings[b];
    if (bd.plot || bd.mothballed || bd.closed || !(bd.capacity>0)) continue;
    const lines=linesOf(tables,lp,bd), {wage,cool,hireWait}=bd;
    const row={b,wage,cool,hireWait};
    if (!omitStaff) {
      row.emp=Array.from(bd.emp);
      row.full=Array.from(e.full[b]);
      row.need=Array.from(e.need[b]);
    }
    rows.push(row);
    if (bd.ownerType===HOLDER.TREASURY || tables.buildings?.rows[tables.buildings.index.get(bd.type)]?.public===true) {
      const p=lines[0]?.p ?? lp.generic, pq=p===lp.co ? lp.ha : p;
      row.ladder=lines[0]?.lad ?? 1;
      row.stateWage=w.labour.wage[bd.state*lp.nP+pq];
      if (bd.type===CONSTRUCTION) row.meanIndex=w.states.nation[bd.state]*lp.nP+pq;
      continue;
    }
    let staff=0, need=0;
    for (let i=0;i<lines.length;i++) {staff+=bd.emp[i]; need+=e.need[b][i];}
    const {sig,floor}=ctx.scratch.nativeSignals?.[b] ?? {sig:signals(w,tables,b),floor:floorOf(w,lp,bd,lines)};
    const priced=wage<floor-1e-12 ? {...bd,wage:floor} : bd;
    const expectation=ctx.scratch.nativeExpectations?.[b];
    const dm=expectation?.dm ?? decisionMargin(w,tables,priced,lines,sig,staff,need);
    const x=expectation?.x ?? expectedWeek(w,tables,priced,lines,priced.wage);
    const {id,capacity,opened,grewWeek,grewLv,coverShortWk,wageWk,vacWk,hireFail}=bd;
    Object.assign(row,{id,capacity,opened,grewWeek,grewLv,coverShortWk,wageWk,vacWk,hireFail,
      subsidised:!!bd.subsidised, floor, m:sig.m,res:sig.res,rho:sig.rho,pm:sig.pm,
      dm, rev:x.rev,cost:x.cost,tau:pinOf(w,bd)?.tau,
      sold:expectation?.sold ?? (dm.under || sig.pm ? 1 : salesShare(w,tables,priced))});
  }
  return {week:w.week,test:lp.test,native,rows};
}

// Avoid sending repeated decimal keys and line arrays through the weekly pipe.
export function encodeDecisions(ctx) {
  const {week,test,rows}=decisionInputs(ctx,true,true);
  const buf=Buffer.allocUnsafe(rows.length*160);
  let i=0;
  const int=x=>{i=buf.writeInt32LE(x,i);},num=x=>{i=buf.writeDoubleLE(x,i);};
  for(const r of rows) {
    int(r.b);
    const pub=r.ladder!=null;
    buf[i++]=(pub?1:0)|(r.subsidised?2:0)|(r.pm?4:0)|(r.dm?.under?8:0)|
      (r.tau==='hold'?16:0)|(typeof r.tau==='number'?32:0);
    int(r.cool??0);int(r.hireWait??0);
    if(pub){num(r.ladder);num(r.stateWage);int(r.meanIndex??-1);continue;}
    num(r.wage);num(r.floor);num(r.m);num(r.res);num(r.rho);num(r.capacity);
    num(r.rev);num(r.cost);num(r.sold);num(r.grewLv??0);
    int(r.opened??-52);int(r.grewWeek??-1000000000);int(r.wageWk??-1000000000);
    int(r.coverShortWk??-1000000000);int(r.vacWk??0);int(r.hireFail??0);
    num(r.dm.m);num(r.dm.wageShare);
    if(r.dm.under){num(r.dm.rev);num(r.dm.cost);}
    if(typeof r.tau==='number')num(r.tau);
  }
  return {week,test,data:buf.toString('base64',0,i)};
}

export function decodeDecisions(ctx,result) {
  const buf=Buffer.from(result.data,'base64'),e=ctx.scratch.emp,buildings=ctx.world.buildings;
  const fields=['wage','idleSales','revE','costE','wageWk','vacWk'];
  let i=0;
  const int=()=>{const x=buf.readInt32LE(i);i+=4;return x;};
  const num=()=>{const x=buf.readDoubleLE(i);i+=8;return x;};
  while(i<buf.length){
    const b=int(),bd=buildings[b],mask=buf[i++];
    bd.cool=int();bd.hireWait=int();bd.floorWk=mask&2?null:num();
    for(let j=0;j<fields.length;j++)if(mask&(4<<j))bd[fields[j]]=num();
    const req=e.req[b];
    for(let j=0;j<req.length;j++)req[j]=num();
    if(mask&1){
      const cuts=e.cut[b]=new Float64Array(req.length);
      for(let j=0;j<cuts.length;j++)cuts[j]=num();
    }
  }
  ctx.world.labour.wk=result.wk;
  for(const r of result.reasons){r.actor.id=buildings[r.actor.id].id;ctx.reason(r);}
}

export function applyDecisions(ctx,result) {
  const {world:w,tables,scratch:{emp:e}}=ctx;
  let means;
  for (const {b,fields,req,cut,reference} of result.rows) {
    const bd=w.buildings[b];
    Object.assign(bd,fields);
    if (reference) {
      // Browser fallback for callers without a native national mean. This
      // snapshot must include only wage changes preceding the first such row.
      means ??= nationMean(w,tables,labourParams(tables));
      const mean=means[reference.index];
      if (mean>0 && reference.ladder>0) bd.wage=mean/reference.ladder;
    }
    e.req[b].set(req);
    if (cut) e.cut[b]=Float64Array.from(cut);
  }
  w.labour.wk=result.wk;
  for (const reason of result.reasons) ctx.reason(reason);
}
