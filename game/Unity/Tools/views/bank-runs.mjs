import { backed, bankOp, holderNationOf, OP } from '../core/finance/banks.js';
import { capitalRatio } from '../core/finance/centralbank.js';
import { cashCell, HOLDER } from '../core/money.js';

const keys=['gold','silver','hoardGold','hoardSilver','deposits','hoard','running','room','calling'];

export function runInputs({world:w,tables}) {
  const B=w.banks, count=w.dims.nNations, columns=[];
  for(const key of keys) columns.push(...B[key]);
  for(let n=0;n<count;n++) {
    const law=w.nations.banking[n];
    columns.push(w.nations.par?.[n]??1,w.nations.standard[n],law,B.conf[n],B.freezeUntil[n],
      B.issued?.[n]??0,B.capital[n],B.loans[n],B.foreign[n],B.bondsHeld[n],B.foreignBonds[n],
      law===3?capitalRatio(w,tables,n):0,backed(w,tables,n)?1:0);
  }
  const ids=new Map();
  for(const [i,l] of w.credit.loans.entries()) {
    if(l.bank<0||l.bank!==l.cur||l.kind!=='term'||!(l.principal+l.arrears>1e-9))continue;
    const c=cashCell(w,l.bType,l.bId);
    const b=l.bType===HOLDER.BUILDING?w.buildings[l.bId]:l.bType===HOLDER.SITE?w.sites[l.bId]:null;
    const key=l.bType+':'+l.bId;
    if(!ids.has(key)) ids.set(key,ids.size);
    columns.push(i,l.bank,holderNationOf(w,l.bType,l.bId),ids.get(key),c.obj[c.key],
      b?.acct?.wages??0,b?.acct?.inputs??0,l.principal,l.arrears);
  }
  return {week:w.week,count,silverPrice:w.continent?.bullion?.silverPrice??1/15.5,
    data:Buffer.from(Float64Array.from(columns).buffer).toString('base64')};
}

export function applyRuns(ctx,result) {
  const {world:w}=ctx, B=w.banks, bytes=Buffer.from(result.data,'base64');
  let pos=0;
  const read=()=>{const x=bytes.readDoubleLE(pos);pos+=8;return x;};
  const columns=keys.map(()=>Float64Array.from({length:w.dims.nNations},read));
  let installed=-1;
  function advance(n) {
    while(installed<n) {
      installed++;
      for(let i=0;i<keys.length;i++) B[keys[i]][installed]=columns[i][installed];
    }
  }
  // The packet includes the deposit balances after withdrawals and before
  // loan calls. Post repayments once through the shared money ledger.
  while(pos<bytes.length) {
    const n=read(), action=read(), amount=read();
    advance(n);
    if(action===0) {
      const loan=w.credit.loans[amount];
      bankOp(ctx,n,OP.REPAY,loan.bType,loan.bId,read(),loan);
      continue;
    }
    const because=[{factor:'conf',value:B.conf[n]}];
    if(action>2) because.push({factor:'capital_ratio',value:read()});
    ctx.reason({kind:action>2?'lend':'bank',actor:{type:'bank',id:n},
      act:['','run','return','call','resume'][action],amount,because});
  }
  advance(w.dims.nNations-1);
}
