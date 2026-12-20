import {cashCell,HOLDER} from '../core/money.js';
import {HOOKS} from '../core/hooks.js';
import {bookSpend} from '../core/fiscal/budget.js';
import {LINE} from '../core/fiscal/consts.js';
import {bankOp,holdersOf,OP,BORROWER} from '../core/finance/banks.js';
import {hasTech,GATE,CARD} from '../core/finance/centralbank.js';

export function bankMonthInputs({world:w,tables}) {
  const B=w.banks,c=w.continent.crisis,N=w.nations;
  const packet={week:w.week,last:c.lastWeek,rows:[],loans:[],bonds:[]};
  for(let n=0;n<w.dims.nNations;n++) {
    const row={capital:B.capital[n],deposits:B.deposits[n],conf:B.conf[n],panic:B.panic[n]===1,
      loans:B.loans[n],foreign:B.foreign[n],bonds:B.bondsHeld[n],foreignBonds:B.foreignBonds[n],
      phase:B.phase[n],strain:B.strainUntil[n],noFail:B.noFailUntil[n],panicWeek:c.panicWeek[n],
      par:N.par?.[n]??1,clearing:hasTech(w,tables,n,GATE.CLEARING),avg:N.avgSet?.[n]?N.outAvg[n]:null,
      extra:HOOKS.confAdd(w,n),speed:HOOKS.confSpeed(w,n),
      oldLend:B.loansRing[n*13+1],oldConf:B.confRing[n*4+1],lastConf:B.confRing[n*4+3],
      loss:Array.from(B.lossRing.subarray(n*12,n*12+12)),profit:Array.from(B.profitRing.subarray(n*36,n*36+36))};
    if(row.capital<0 && w.week>=row.noFail) {
      row.bailout=w.central?.card?.[n]===CARD.BAILOUT;
      row.cash=holdersOf(w,n).map(([type,id])=>{
        const cell=cashCell(w,type,id);
        return [type===HOLDER.OWNERS?1:type===HOLDER.TREASURY?2:0,cell.obj[cell.key]];
      });
    }
    packet.rows.push(row);
  }
  for(const l of w.credit?.loans??[]) if(l.cur!==l.bank && l.bType!==BORROWER.BANK)
    packet.loans.push([l.cur,l.bank,l.principal,l.arrears]);
  for(const b of w.credit?.bonds??[]) if(b.issuer!==b.holder && b.holderType!=='owners')
    packet.bonds.push([b.issuer,b.holder,b.face]);
  return packet;
}

function applyFailure(ctx,n,f) {
  const w=ctx.world,B=w.banks,holders=holdersOf(w,n);
  const {recap,rescued,share,bailout,shortfall}=f,capital=B.capital[n],deposits=B.deposits[n];
  if(recap>0) bankOp(ctx,n,OP.RECAP,HOLDER.OWNERS,n,recap);
  if(rescued>0) {
    bankOp(ctx,n,OP.BAILOUT,HOLDER.TREASURY,n,rescued);
    if(w.fiscal) bookSpend(w,n,LINE.BANK_RESCUE,rescued);
  }
  const professions=[],np=w.households.cash.length/w.states.nation.length;
  let treasuryLoss=0,households=0,businesses=0;
  for(const [i,amount] of f.cuts) {
    const [type,id]=holders[i],loss=bankOp(ctx,n,OP.CUT,type,id,amount);
    if(type===HOLDER.TREASURY) {
      treasuryLoss=loss;
      w.flows.treasuryDepositLoss[n]+=loss;
    } else if(type===HOLDER.HOUSEHOLDS) {
      households+=loss;
      if(!professions.includes(id%np)) professions.push(id%np);
    } else businesses+=loss;
  }
  B.conf[n]=f.conf;
  B.lossRing.fill(0,n*12,n*12+12);
  B.loss12[n]=0; B.panic[n]=0;
  B.freezeUntil[n]=f.freeze; B.noFailUntil[n]=f.until;
  B.failures[n]++; B.room[n]=0;
  const actor={type:'bank',id:n};
  ctx.reason({kind:'bank',actor,act:'fail',amount:f.cut,because:[{factor:'capital',value:capital},
    {factor:'deposits',value:deposits},{factor:'cut_share',value:share},{factor:'treasury_loss',value:treasuryLoss},{factor:'rescue',value:rescued}]});
  ctx.reason({kind:'bank',actor,act:'recap',amount:recap});
  ctx.alert({kind:'bank-failure',nation:n,cut_share:share,bailout,professions,recap,rescued,treasuryLoss,households,businesses,shortfall});
  HOOKS.noteFailure(w,n,share);
}

function roll(ring,n,width,value) {
  const end=(n+1)*width;
  ring.copyWithin(n*width,n*width+1,end);
  ring[end-1]=value;
}

export function applyBankMonth(ctx,result) {
  const w=ctx.world,B=w.banks,c=w.continent.crisis;
  for(const [n,row] of result.rows.entries()) {
    const actor={type:'bank',id:n};
    bankOp(ctx,n,OP.DIVIDEND,HOLDER.OWNERS,n,row.dividend);
    B.loss12[n]=row.loss;
    B.confTarget[n]=row.target;
    B.conf[n]=row.beforeFailure;
    if(row.act) {
      B.panic[n]=row.act==='panic'?1:0;
      if(B.panic[n]) c.panicWeek[n]=w.week;
      ctx.reason({kind:'bank',actor,act:row.act,amount:row.loss,because:[{factor:'loss_share',value:row.share},{factor:'normal_capital',value:row.norm}]});
      if(B.panic[n]) ctx.alert({kind:'panic',nation:n,loss_share:row.share});
      for(const [m,conf,hit,exposure] of row.hits) {
        B.conf[m]=conf;
        ctx.reason({kind:'bank',actor:{type:'bank',id:m},act:'contagion',target:{type:'nation',id:n},amount:hit,
          because:[{factor:'exposure',value:exposure},{factor:'capital',value:B.capital[m]}]});
      }
    }
    if(row.failure) applyFailure(ctx,n,row.failure);
    B.conf[n]=row.conf;
    roll(B.loansRing,n,13,row.lend);
    roll(B.confRing,n,4,row.conf);
    if(B.phase[n]!==row.phase) {
      B.phase[n]=row.phase;
      ctx.reason({kind:'bank',actor,act:'phase',amount:row.phase,because:[{factor:'conf',value:row.conf},
        {factor:'lend_growth',value:row.growth},{factor:'loss_share',value:row.share}]});
    }
    if(row.timer) {
      B.strainUntil[n]=w.week+row.timer;
      ctx.alert({kind:'strain',nation:n,timer:row.timer,conf_drop:row.drop,defaults:B.lossRing[n*12+11]});
    }
    roll(B.lossRing,n,12,0);
  }
  if(result.crisis!=null) {
    c.count++; c.lastWeek=w.week;
    ctx.alert({kind:'continent-crisis',panic_deposit_share:result.crisis});
    ctx.reason({kind:'bank',actor:{type:'continent'},act:'crisis',amount:c.count,because:[{factor:'panic_deposit_share',value:result.crisis}]});
  }
}
