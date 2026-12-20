import { HOLDER, pay } from '../core/money.js';
import { mintMoney } from '../core/finance/currency.js';
import { hhPayOut, adults } from '../core/people.js';
import { labourParams } from '../core/labour/params.js';
import { freePeasants } from '../core/labour/plots.js';
import { wasteOf } from '../core/politics/bureaucracy.js';
import { Wf, book, stateBook } from '../core/fiscal/taxes.js';
import { TAX, N_TAX, N_BAND, BAND, TARIFF_SLOT } from '../core/fiscal/consts.js';

// Stage 6.3b after institution growth. Household cash may run out between
// assessments, so only the ordered requests cross the accounting boundary.
export function taxInputs({world:w,tables}) {
  const f=w.fiscal;
  if (!f) return {data:null};
  const {nStates:ns,nNations:nn,nGoods:ng}=w.dims;
  const h=w.households, fl=w.flows, lp=labourParams(tables), np=lp.nP;
  const cap=w.progress?.svc?.collectCap, ages=w.pop?.on ? w.pop.n : null;
  const offices=cap ? [] : w.buildings.filter(b=>b.type==='tax_offices' && !b.closed && !b.mothballed);
  const data=Buffer.allocUnsafe(8*(nn*(12+N_TAX*3+ng)+ns*(11+2*np)+offices.length*3));
  let pos=0;
  const put=x=>{pos=data.writeDoubleLE(x,pos);};
  for (let n=0;n<nn;n++) {
    put(f.capital[n]); put(w.nations.tariffLevel?.[n]??0); put(f.stamp?.[n*2+1]??0);
    put(w.politics?.farmTaxMult?.[n]??1); put(wasteOf(w,n));
    put(f.band[n*N_BAND+BAND.LOWER]); put(f.band[n*N_BAND+BAND.UPPER]);
    put(fl.payoutBase[n]); put(fl.divHH?.[n]??0); put(fl.divPool?.[n]??0);
    put(w.nations.ownersCash[n]); put(w.nations.outputYear?.[n]??0);
    for (let t=0;t<N_TAX;t++) {
      const i=n*N_TAX+t;
      put(f.on[i]); put(f.onWeek[i]); put(f.rate[i]);
    }
    for (let g=0;g<ng;g++) put(f.duty[n*ng+g]);
  }
  for (let s=0;s<ns;s++) {
    put(w.states.nation[s]); put(f.tariffState[s]); put(cap?.[s]??0); put(f.capBonus[s]);
    put(w.politics?.stateTaxMult?.[s]??1); put(adults(w,s)); put(Wf(w,tables,s));
    put(fl.dutyBase[s]); put(fl.wageBase[s]);
    put(tables.methods && lp.co>=0 ? freePeasants(w,tables,s) : 0);
    put(lp.fm>=0 ? h.employed[s*np+lp.fm] : 0);
    for (let g=s*np;g<(s+1)*np;g++) {
      put(ages ? ages[g*3+1]+ages[g*3+2] : h.heads[g]);
      put(fl.divG?.[g]??0);
    }
  }
  for (const b of offices) { put(b.state); put(b.capacity); put(b.run); }
  return {data:data.toString('base64',0,pos),week:w.week,np,co:lp.co,fm:lp.fm,
    mint:!!(w.fin?.on && w.continent?.bullion)};
}

export function applyTaxes(ctx,result) {
  const {world:w}=ctx, f=w.fiscal;
  if (!f) return;
  const {nNations:nn}=w.dims, h=w.households;
  const buf=Buffer.from(result.data,'base64');
  let pos=0;
  const number=()=>{const v=buf.readDoubleLE(pos); pos+=8; return v;};
  const integer=()=>{const v=buf.readInt32LE(pos); pos+=4; return v;};
  for (let s=0;s<f.collect.length;s++) f.collect[s]=number();
  for (let i=0;i<f.effRate.length;i++) f.effRate[i]=number();
  h.taxG?.fill(0);
  (h.ownTax??=new Float64Array(nn)).fill(0);
  for (let i=0;i<result.assessments;i++) {
    const s=integer(), n=w.states.nation[s], tax=integer(), prof=integer();
    const basis=prof>=0 ? {prof} : prof===-1 ? 'cash' : prof===-2 ? 'adults' : 'wages';
    const due=number(), amount=number();
    const paid=hhPayOut(w,s,HOLDER.TREASURY,n,amount,basis,tax);
    book(w,n,tax,due,paid);
    stateBook(w,s,n,tax,due,paid);
  }
  for (let i=0;i<result.upper;i++) {
    const n=integer(), due=number(), pool=number(), count=integer();
    let paid=0;
    for (let j=0;j<count;j++) {
      const s=integer(), prof=integer();
      paid+=hhPayOut(w,s,HOLDER.TREASURY,n,number(),{prof},TAX.INCOME);
    }
    if (pool>0) {
      pay(w,HOLDER.OWNERS,n,HOLDER.TREASURY,n,pool);
      paid+=pool;
      h.ownTax[n]+=pool;
    }
    book(w,n,TAX.INCOME,due,Math.max(0,paid));
  }
  const tariffs=w.nations.tariffWeek;
  if (tariffs) for (let n=0;n<nn;n++) book(w,n,TARIFF_SLOT,tariffs[n],tariffs[n]);
  if (result.mint) {
    if (w.flows.mintWeek?.length!==nn) w.flows.mintWeek=new Float64Array(nn);
    for (let n=0;n<nn;n++) {
      const v=number();
      if (!(v>0)) continue;
      mintMoney(ctx,n,v,HOLDER.TREASURY,n);
      w.flows.mintWeek[n]+=v;
    }
  }
  if (pos!==buf.length) throw Error('Tax collection result size mismatch');
}
