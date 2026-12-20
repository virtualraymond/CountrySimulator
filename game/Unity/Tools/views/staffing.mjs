import { ensureStaff, linesOf } from '../core/labour/market.js';
import { labourParams } from '../core/labour/params.js';
import { stepOf } from '../core/labour/landReform.js';
import { HOLDER } from '../core/money.js';

// Send one binary row per non-plot building. Old professions are retained
// until the player has reassigned workers to the current recipe.
export function staffingInputs(ctx) {
  const {world:w,tables:t}=ctx, B=w.buildings,L=w.labour,lp=labourParams(t);
  const N=w.dims.nNations;
  const rows=B.map(b=>b.plot ? null : linesOf(t,lp,b));
  let length=0;
  for (let i=0;i<B.length;i++) {
    const b=B[i];
    if (b.plot) continue;
    // New establishments use the expected-price initializer. Existing staff,
    // including legacy saves, are reconciled in C#.
    if (!Array.isArray(b.emp)) ensureStaff(w,t,b);
    length+=64+rows[i].length*20+b.emp.length*12;
  }
  const bytes=Buffer.allocUnsafe(length);
  let p=0;
  const integer=x=>{p=bytes.writeInt32LE(x,p);};
  const number=x=>{p=bytes.writeDoubleLE(x,p);};
  for (let i=0;i<B.length;i++) {
    const b=B[i], lines=rows[i];
    if (b.plot) continue;
    const pub=b.ownerType===HOLDER.TREASURY||t.buildings?.rows[t.buildings.index.get(b.type)]?.public===true;
    integer(i);integer(w.states.nation[b.state]);
    integer((b.closed?1:0)|(b.mothballed?2:0)|(pub?4:0));
    number(b.capacity);number(b.moth??0);number(b.run);number(b.wage??0);
    integer(lines.length);
    for (const x of lines) {integer(x.p);number(x.lad);number(x.perCap);}
    const known=Array.isArray(b.empP)&&b.empP.length===b.emp.length;
    integer(known?b.emp.length:~b.emp.length);
    for (let j=0;j<b.emp.length;j++) {integer(known?b.empP[j]:-1);number(b.emp[j]);}
  }
  return {week:w.week,prof:lp.nP,servants:lp.sv,working:Array.from(lp.WP,Boolean),
    reform:Array.from({length:N},(_,i)=>stepOf(w,t,i)),
    previous:L.lrPrev?.length===N?Array.from(L.lrPrev):null,
    data:bytes.toString('base64',0,p)};
}

export function applyStaffing(ctx,answer) {
  const {world:w}=ctx,L=w.labour,B=w.buildings,nS=w.dims.nStates,N=w.dims.nNations;
  if (ctx.date.weekOfMonth===0) L.wageMonth.set(L.wage);
  if (L.emancWeek?.length!==N) L.emancWeek=new Int32Array(N).fill(-1);
  L.lrPrev=Int8Array.from(answer.reform);
  for(const n of answer.emancipated) L.emancWeek[n]=w.week;
  const nB=B.length, F=size=>new Float64Array(size);
  const e=ctx.scratch.emp={nB,need:new Array(nB),full:new Array(nB),req:new Array(nB),got:new Array(nB),
    lay:new Uint8Array(nB),cut:new Array(nB).fill(null),crewNeed:F(nS),crewGot:F(nS),
    svNeed:F(nS),svGot:F(nS),J:F(w.households.cash.length)};
  const bytes=Buffer.from(answer.data,'base64');
  let p=0;
  const int=()=>{const v=bytes.readInt32LE(p);p+=4;return v;};
  const num=()=>{const v=bytes.readDoubleLE(p);p+=8;return v;};
  for(let i=0;i<nB;i++) {
    const b=B[i];
    b.runPlan=b.run;
    if(b.plot)continue;
    b.capStaff=num();
    const n=int();
    b.opened??=w.week;
    b.empP=new Array(n); b.emp=new Array(n);
    e.need[i]=F(n);e.full[i]=F(n);e.req[i]=F(n);e.got[i]=F(n);
    for(let j=0;j<n;j++) {
      b.empP[j]=int(); b.emp[j]=num(); e.full[i][j]=num(); e.need[i][j]=num();
    }
    for(let j=int();j>0;j--) {
      const prof=int(),x=num();
      if (w.politics?.fired) w.politics.fired[b.state*answer.prof+prof]+=x;
      b.firedMonth=(b.firedMonth??0)+x;
    }
  }
  if(p!==bytes.length)throw Error('Staffing result length mismatch');
}
