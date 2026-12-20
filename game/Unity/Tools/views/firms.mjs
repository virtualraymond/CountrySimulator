import {HOLDER} from '../core/money.js';
import {normShares,syncOwner,loanById,sellHeld,bankrupt,downsizeLevel,scrap} from '../core/finance/firms.js';

// Compact rows in building order. The monthly capacity check follows every
// bankruptcy, since the bank may have changed the largest holder.
function* counters(ctx,size) {
  const {world:w,tables}=ctx,B=w.buildings;
  const data=Buffer.allocUnsafe(B.length*33);
  let p=0;
  const num=x=>{p=data.writeDoubleLE(x,p);};
  for(const b of B) {
    p=data.writeInt32LE(tables.buildings?.index?.get(b.type)??-1,p);
    data[p++]=(b.plot?1:0)|(b.closed?2:0)|(b.mothballed?4:0)|(b.ownerType===HOLDER.TREASURY?8:0)|
      (b.type==='construction'?16:0);
    if(size) {
      num(b.levels??0); num(b.run??0); num(b.staffFill??1);
      p=data.writeInt32LE(b.emptyMonths??0,p);
    } else {
      num(b.capacity??0); num(b.revE===undefined?NaN:b.revE); num(b.costE===undefined?NaN:b.costE);
      p=data.writeInt32LE(b.lossWeeks??0,p);
    }
  }
  const result=yield {phase:'firms',packet:{mode:size?'size':'loss',data:data.toString('base64')}};
  const counts=Buffer.from(result.data,'base64');
  for(let i=0;i<B.length;i++) {
    const value=counts.readInt32LE(i*4);
    if(value===-1) continue;
    if(!size) B[i].lossWeeks=value;
    else {
      B[i].emptyMonths=value<0?0:value;
      if(value===-2) downsizeLevel(ctx,i);
      if(value===-3) scrap(ctx,i);
    }
  }
}

function missed(ctx,type,id,target,key,count,debt) {
  ctx.reason({kind:'default',actor:{type,id:ctx.tables.nations.rows[id].id},act:'missed',
    target:{type:target,id:key},amount:count,
    because:[{factor:'missed_months',value:count},{factor:'debt',value:debt}]});
}

function* shareChecks(ctx) {
  const w=ctx.world;
  const pending=[],rows=[],loanIds=new Set();
  function* flush() {
    const result=rows.length?yield {phase:'firms',packet:{mode:'shares',rows,week:w.week,weekOfMonth:ctx.date.weekOfMonth??0}}:null;
    let index=0;
    for(const [i,shares] of pending) {
      const b=w.buildings[i],defaults=[];
      for(const sh of shares) {
        if(sh.heldBy!=null) continue;
        const [count,debt,failed]=result.changes[index++];
        sh.missedMonths=count;
        if(debt!=null) missed(ctx,sh.type===HOLDER.TREASURY?'nation':'owners',sh.id,'building',b.id,count,debt);
        if(failed) defaults.push(sh);
      }
      syncOwner(b,w.week);
      for(const sh of defaults) bankrupt(ctx,i,sh);
    }
    rows.length=0; pending.length=0; loanIds.clear();
  }
  for(let i=0;i<w.buildings.length;i++){
    const b=w.buildings[i];
    if(b.closed||b.plot) continue;
    // A sale can depend on earlier firms' cash, and repeated loan IDs must
    // observe the previous firm's payments before examining arrears.
    if(b.bankHeld || b.shares?.some(s=>s.heldBy!=null) ||
       b.loanIds?.some(id=>loanIds.has(id)) || b.shares?.some(s=>s.loanIds?.some(id=>loanIds.has(id)))) yield* flush();
    let shares=normShares(w,b);
    if(shares.some(s=>s.heldBy!=null)) {
      for(const sh of shares) if(sh.heldBy!=null) { sh.missedMonths=0; sh.arrearsWeek=-1; }
      syncOwner(b,w.week);
      sellHeld(ctx,i);
      shares=normShares(w,b);
    }
    pending.push([i,shares]);
    for(const sh of shares) if(sh.heldBy==null) {
      const loans=[];
      for(const id of sh.loanIds??[]) {
        loanIds.add(id);
        const l=loanById(w,id);
        if(l) loans.push([l.principal,l.arrears??0,l.arrWeek??-1]);
      }
      rows.push([sh.missedMonths??0,sh.arrearsWeek??-1,shares.length>1?sh.cash:b.cash,loans]);
    }
  }
  yield* flush();
}

function* siteChecks(ctx) {
  const w=ctx.world,loans=new Map(),rows=[],refs=[];
  for(const site of w.sites??[]) {
    if(site.done) continue;
    const loan=loanById(w,site.loanId);
    if(!loan) continue;
    if(!loans.has(loan)) loans.set(loan,loans.size);
    rows.push([loans.get(loan),loan.missedMonths??0,loan.principal,loan.arrears??0]);
    refs.push([site,loan]);
  }
  if(!rows.length) return;
  const result=yield {phase:'firms',packet:{mode:'sites',rows}};
  for(let i=0;i<refs.length;i++) {
    const [site,loan]=refs[i],[count,debt]=result.changes[i];
    loan.missedMonths=count;
    if(debt!=null) missed(ctx,'owners',site.owner,'site',site.id,count,debt);
  }
}

export function* firmsWeekly(ctx) {
  yield* counters(ctx,false);
  if(!ctx.date?.monthEnd) return;
  yield* shareChecks(ctx);
  yield* counters(ctx,true);
  yield* siteChecks(ctx);
}
