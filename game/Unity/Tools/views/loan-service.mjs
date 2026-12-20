import { backed, bankOp, OP, BORROWER } from '../core/finance/banks.js';
import { draw } from '../core/finance/investment.js';
import { shipMetal } from '../core/finance/currency.js';
import { cashCell, HOLDER } from '../core/money.js';

const borrower = (w,l) => l.bType===HOLDER.BUILDING ? w.buildings[l.bId] :
  l.bType===HOLDER.SITE ? w.sites[l.bId] : null;

export function* loanService(ctx) {
  const w=ctx.world, b=w.banks, loans=w.credit.loans, n=w.dims.nNations;
  if (!loans.length) return;
  // Calls are fixed before the first interest payment changes bank capital.
  const calls=Uint8Array.from({length:n},(_,i)=>b.conf[i]<30 && !backed(w,ctx.tables,i) ? 1 : 0);
  let at=0, byId;
  while (at<loans.length) {
    const active=[];
    let foreign=false, vaults=false;
    for (;at<loans.length;at++) {
      const l=loans[at], bank=l.bType===BORROWER.BANK;
      // A foreign payment can consume reserves or raise the principal of
      // an existing interbank claim. Replay it before reading the claim.
      if (bank && foreign) break;
      if (!(l.principal+l.arrears>1e-9)) continue;
      active.push(l);
      if (bank) vaults=true;
      else if (l.cur!==l.bank) foreign=true;
      if (l.kind==='site' && l.bType===HOLDER.SITE && w.sites[l.bId].loanId!==l.id) {
        // A legacy site can draw on a different loan later in the book.
        byId ??= new Set(loans.map(x=>x.id));
        at++;
        break;
      }
    }
    if (!active.length) continue;
    const data=Buffer.allocUnsafe(active.length*64+(vaults?n*25+8:0));
    let p=0;
    const num=v=>{p=data.writeDoubleLE(v,p);};
    const int=v=>{p=data.writeInt32LE(v,p);};
    if (vaults) {
      num(w.continent?.bullion?.silverPrice??1/15.5);
      for (let i=0;i<n;i++) {
        num(w.nations.par?.[i]??1); num(b.gold[i]); num(b.silver[i]);
        data[p++]=w.nations.standard?.[i]??2;
      }
    }
    for (const l of active) {
      const bank=l.bType===BORROWER.BANK, site=l.kind==='site' && l.bType===HOLDER.SITE;
      const br=borrower(w,l);
      const line=site && br.loanId!=null && br.loanId>=0 && (br.loanId===l.id || byId?.has(br.loanId));
      data[p++]=bank ? 128 : (l.kind==='term'?1:0) | (l.kind==='overdraft'?2:0) |
        (site?4:0) | (line?8:0) | (calls[l.bank]?16:0);
      num(l.principal); num(l.arrears); num(l.rate); int(l.start);
      if (bank) { int(l.bId); int(l.bank); int(l.cur); continue; }
      const cell=cashCell(w,l.bType,l.bId);
      data[p++]=l.bType===HOLDER.TRADER ? HOLDER.OWNERS : l.bType;
      int(l.bId); num(cell.obj[cell.key]);
      if (site) num(br.credit);
      if (l.kind==='overdraft') { num(br?.acct?br.acct.wages:0); num(br?.acct?br.acct.inputs:0); }
    }
    const reply=yield {phase:'loanService',packet:{week:w.week,vaults:vaults?n:0,data:data.toString('base64',0,p)}};
    const count=apply(ctx,active,reply);
    if (reply.refresh) {
      // A metal rounding shortfall can itself open or enlarge another loan.
      at=loans.indexOf(active[count-1])+1;
      if (at===0) throw Error('Missing loan after metal shipment');
    }
  }
}

function apply(ctx,active,result) {
  const w=ctx.world, b=w.banks, data=Buffer.from(result.data,'base64');
  let pos=0, count=0;
  const num=()=>{const v=data.readDoubleLE(pos); pos+=8; return v;};
  while (pos<data.length) {
    const flags=data[pos++], l=active[count++], n=l.bank;
    if (flags&128) {
      const debtor=l.bId, due=num(), paid=num();
      if (due>0 && shipMetal(ctx,debtor,n,due)!==paid) throw Error('Interbank shipment mismatch');
      b.capital[debtor]-=num(); b.capital[n]+=num();
      b.foreign[debtor]+=num(); b.foreign[n]-=num();
      l.arrears-=num(); l.principal-=num(); l.arrears+=num();
      continue;
    }
    if (flags&1) draw(ctx,l.bId,num());
    l.weekly=flags&2 ? num() : 0;
    bankOp(ctx,n,OP.INTEREST,l.bType,l.bId,num(),l);
    bankOp(ctx,n,OP.REPAY,l.bType,l.bId,flags&4 ? num() : 0,l);
    if (flags&8) bankOp(ctx,n,OP.REPAY,l.bType,l.bId,num(),l);
    if (flags&16) {
      const unpaid=num();
      l.principal-=unpaid;
      l.arrears+=unpaid;
    }
    if (flags&32) {
      l.arrWeek=w.week;
      const br=borrower(w,l);
      if (br) br.arrearsWeek=w.week;
    }
  }
  if (!count || (!result.refresh && count!==active.length)) throw Error('Loan service response size mismatch');
  return count;
}
