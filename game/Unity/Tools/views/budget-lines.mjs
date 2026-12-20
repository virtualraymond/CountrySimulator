import { HOLDER } from '../core/money.js';
import { hhPayIn } from '../core/people.js';
import { BAND, LINE, N_LINE } from '../core/fiscal/consts.js';
import { bookSpend, OBL_LINES } from '../core/fiscal/budget.js';
import { Wf, noteIncome } from '../core/fiscal/taxes.js';
import { linesOf } from '../core/labour/market.js';
import { labourParams } from '../core/labour/params.js';

export function budgetLineInputs({world:w,tables}) {
  const {nNations:N,nStates:S}=w.dims, F=w.fiscal, L=w.labour, H=w.households;
  const P=L.wp.length, nat=w.states.nation, bonds=w.credit?.bonds??[], sites=w.sites??[];
  const lp=labourParams(tables), types=[], ids=new Map();
  const records=F.obl4?.length===N*OBL_LINES.length*4 ? F.obl4 : null;
  let bytes=N*(32+8*(N_LINE+OBL_LINES.length*4))+P+S*(10+24*P)+18*bonds.length+19*sites.length;
  for (const b of w.buildings) bytes+=64+9*(b.shares?.length??0)+18*(b.emp?.length??0);
  const data=Buffer.allocUnsafe(bytes);
  let pos=0;
  const num=v=>{pos=data.writeDoubleLE(v,pos);};
  const int=v=>{pos=data.writeInt16LE(v,pos);};
  for (let n=0;n<N;n++) {
    data[pos++]=w.nations.publicSpending[n];
    data[pos++]=F.forced[n]?1:0;
    int(w.nations.poorRelief[n]);
    num(w.socsec?.size?.[n]??2); num(F.pace[n]); num(w.nations.debt[n]);
    for (let i=0;i<=LINE.WORKS;i++) num(F.level[n*N_LINE+i]);
    if (records) for (let i=0;i<OBL_LINES.length*4;i++) num(records[n*OBL_LINES.length*4+i]);
  }
  for (let p=0;p<P;p++) data[pos++]=L.wp[p]?1:0;
  for (let s=0;s<S;s++) {
    int(nat[s]); num(Wf(w,tables,s));
    if (!(w.nations.poorRelief[nat[s]]>0)) continue;
    for (let p=0;p<P;p++) if (L.wp[p]) {
      const i=s*P+p;
      num(L.supply[i]); num(H.employed[i]); num(H.onPlot?.[i]??0);
    }
  }
  for (const b of bonds) { int(b.issuer); num(b.rate); num(b.face); }
  let projects=0;
  for (const site of sites) {
    if (site.done || site.abandoned || site.retool || site.ownerType!==HOLDER.TREASURY) continue;
    int(site.owner); data[pos++]=site.purpose==='state'?1:0;
    num(site.cost??0); num(site.weeks); projects++;
  }
  // Retain the original building order for both the cost and wage sums.
  // Fully private buildings need only their occupied welfare-eligible lines.
  for (let i=0;i<w.buildings.length;i++) {
    const b=w.buildings[i], s=b.state;
    const mixed=b.shares?.length>1;
    const owner=b.ownerType===HOLDER.TREASURY || b.ownerType===undefined || mixed;
    const staff=w.nations.poorRelief[nat[s]]>0 && !b.plot && !b.mothballed && !b.closed && b.capacity>0 && b.emp;
    if (!owner && !staff) continue;
    const start=pos;
    pos=data.writeInt32LE(i,pos);
    int(s);
    data[pos++]=(owner?1:0)|(b.ownerType===undefined?2:0)|(b.ownerType===HOLDER.TREASURY?4:0)|(mixed?8:0);
    if (owner) {
      if (!ids.has(b.type)) { ids.set(b.type,types.length); types.push(b.type); }
      int(ids.get(b.type)); int(b.ownerNation??nat[s]);
      num(b.run); num(b.acct?.wages); num(b.acct?.inputs); num(b.acct?.revenue);
      if (mixed) {
        int(b.shares.length);
        for (const x of b.shares) { data[pos++]=x.type===HOLDER.TREASURY && x.heldBy==null?1:0; num(x.lv); }
      }
    }
    const offset=pos;
    pos+=2;
    let count=0;
    if (staff) {
      const lines=linesOf(tables,lp,b);
      for (let j=0;j<lines.length;j++) {
        const E=b.emp[j];
        if (!(E>0) || !L.wp[lines[j].p]) continue;
        if (!count) num(b.wage??0);
        int(lines[j].p); num(lines[j].lad); num(E);
        count++;
      }
    }
    if (!owner && !count) pos=start;
    else data.writeInt16LE(count,offset);
  }
  return {nations:N,states:S,professions:P,records:!!records,bonds:bonds.length,projects,types,
    data:data.toString('base64',0,pos)};
}

export function applyBudgetLines({world:w},result) {
  const F=w.fiscal, {nNations:N,nStates:S}=w.dims, data=Buffer.from(result.data,'base64');
  let pos=0;
  const num=()=>{const x=data.readDoubleLE(pos);pos+=8;return x;};
  const int=()=>{const x=data.readInt32LE(pos);pos+=4;return x;};
  for (let n=0;n<N;n++) {
    const flags=int();
    for (let l=0;l<=LINE.WORKS;l++) if (flags&(1<<l)) F.level[n*N_LINE+l]=num();
    if (flags&512) F.works[n]=0;
  }
  F.need.fill(0);
  for (let i=int();i>=0;i=int()) {
    const flags=data[pos++], b=w.buildings[i];
    if (flags&1) b.ownerType=HOLDER.TREASURY;
    if (flags&2) b.runCap=num();
  }
  const count=N*OBL_LINES.length*4;
  if (F.obl4?.length!==count) F.obl4=new Float64Array(count);
  for (let n=0;n<N;n++) {
    const fund=num();
    if (w.research?.fund) w.research.fund[n]=fund;
    for (let l=0;l<N_LINE;l++) F.need[n*N_LINE+l]=num();
  }
  for (let i=int();i>=0;i=int()) {
    const line=data[pos++], b=w.buildings[i], s=b.state, n=b.ownerNation??w.states.nation[s];
    const paid=hhPayIn(w,HOLDER.TREASURY,n,s,num(),'wages');
    bookSpend(w,n,line,paid,s);
    noteIncome(w,BAND.LOWER,s,paid);
  }
  for (let s=0;s<S;s++) {
    const n=w.states.nation[s];
    let paid=0;
    for (let p=int();p>=0;p=int()) paid+=hhPayIn(w,HOLDER.TREASURY,n,s,num(),{prof:p});
    if (paid>0) bookSpend(w,n,LINE.RELIEF,paid,s);
  }
  if (pos!==data.length) throw Error('Fiscal lines packet size mismatch');
}
