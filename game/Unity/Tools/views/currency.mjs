import { bankOp, OP } from '../core/finance/banks.js';
import { HOLDER } from '../core/money.js';

const vault=['gold','silver','hoardGold','hoardSilver','foreign','foreignBonds'];
const metal=['owed','parNoted','drainOn'];
export function currencyInputs({world:w,date}) {
  const b=w.banks,n=w.nations,bu=w.continent.bullion,o=w.continent.overseas;
  const count=w.dims.nNations, slot=w.week%13;
  const values=[bu.silverStock,bu.silverPrice];
  for(const key of vault) values.push(...b[key]);
  for(const key of metal) values.push(...bu[key]);
  values.push(...n.par);
  for(let i=0;i<count;i++) values.push(bu.drainRing[i*13+slot]);
  if(o) values.push(...o.purse,...o.normalPurse);
  values.push(...b.hoard,...n.standard,...n.metalPar,...bu.coinW,...bu.coinStart);
  const start=values.length;
  for(const loan of w.credit?.loans??[]) {
    const foreign=loan.bank>=0 && loan.cur!==loan.bank;
    const inter=loan.kind==='interbank' && loan.bId>=0 && loan.cur!==loan.bId;
    if(foreign||inter) values.push(loan.cur,foreign?loan.bank:-1,inter?loan.bId:-1,loan.principal,loan.arrears||0);
  }
  const bonds=values.length;
  for(const bond of w.credit?.bonds??[]) {
    if(bond.holderType==='foreign' && bond.holder!==bond.issuer && bond.face>0)
      values.push(bond.issuer,bond.holder,bond.face);
  }
  return {count,year:date.year,regions:o?o.purse.length:-1,old:bu.plan.oldRealmsGold,
    loans:(bonds-start)/5,data:Buffer.from(Float64Array.from(values).buffer).toString('base64')};
}

export function applyCurrency(ctx,result) {
  const {world:w,tables}=ctx, b=w.banks,bu=w.continent.bullion,o=w.continent.overseas;
  const bytes=Buffer.from(result.data,'base64');
  let pos=0;
  const number=()=>{const v=bytes.readDoubleLE(pos);pos+=8;return v;};
  const copy=arr=>{for(let i=0;i<arr.length;i++) arr[i]=number();};
  bu.silverStock=number();bu.silverPrice=number();
  for(const key of vault) copy(b[key]);
  for(const key of metal) copy(bu[key]);
  copy(w.nations.par);
  for(let i=0;i<w.dims.nNations;i++) bu.drainRing[13*i+w.week%13]=number();
  if(o) copy(o.purse);
  if(pos!==bytes.length) throw Error('Currency result size mismatch');
  for(const [i,delta] of result.floats) {
    const amount=w.nations.par[i];
    ctx.reason({kind:'fx',actor:{type:'nation',id:tables.nations.rows[i].id},act:'float',amount,
      because:[{factor:'par_change',value:delta},{factor:'target',value:amount}]});
  }
  for(const [i,amount] of result.revalue) bankOp(ctx,i,OP.REVAL,HOLDER.NONE,i,amount);
  for(const [i,lost] of result.drain)
    ctx.alert({kind:'gold-drain',nation:tables.nations.rows[i].id,lost});
}
