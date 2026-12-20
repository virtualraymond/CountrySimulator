// Stage 6.2, after currency revaluation. The loan ring only needs two slots
// for growth, and only one slot is overwritten at month end.
export function centralBankInputs({world:w,date}) {
  const c=w.central, b=w.banks;
  if (!c) return {data:null};
  const {nNations:n,nStates}=w.dims;
  const buf=Buffer.allocUnsafe(8*(1+21*n+(w.labour ? 3*nStates : 0)));
  let pos=0;
  const put=x=>{ pos=buf.writeDoubleLE(x,pos); };
  put(w.continent.bullion?.silverPrice ?? 1/15.5);
  for (let i=0;i<n;i++) {
    put(w.nations.banking?.[i] ?? 0); put(w.nations.par?.[i] || 1);
    put(c.rate[i]); put(c.rateTarget[i]); put(c.rateMovedWeek[i]); put(c.limitFactor[i]);
    put(c.gold[i]); put(c.silver[i]); put(c.lent[i]); put(c.manual[i]); put(c.card[i]);
    put(c.loansRing?.[i*13+c.ringHead] ?? 0);
    put(c.loansRing?.[i*13+(c.ringHead+1)%13] ?? 0);
    put(b?.conf?.[i] ?? 60); put(b?.panic?.[i] ?? 0);
    put(b?.gold?.[i] ?? 0); put(b?.silver?.[i] ?? 0); put(b?.cbDebt?.[i] ?? 0);
    put(b?.deposits?.[i] ?? 0); put(b?.capital?.[i] ?? 0); put(b?.loans?.[i] ?? 0);
  }
  if (w.labour) for (let s=0;s<nStates;s++) {
    put(w.states.nation[s]); put(w.households.jobless[s]); put(w.households.labour[s]);
  }
  return {data:buf.toString('base64',0,pos),tech:Buffer.from(w.nations.tech??[]).toString('base64'),
    week:w.week,monthEnd:!!date.monthEnd,banks:!!b,labour:!!w.labour,ringHead:c.ringHead};
}

export function applyCentralBank(ctx,result) {
  const {world:w}=ctx, c=w.central, b=w.banks;
  if (!c) return;
  const buf=Buffer.from(result.data,'base64');
  let pos=0;
  const read=()=>{const value=buf.readDoubleLE(pos); pos+=8; return value;};
  for (let i=0;i<c.on.length;i++) {
    c.on[i]=read(); c.rate[i]=read(); c.rateTarget[i]=read(); c.rateMovedWeek[i]=read();
    c.limitFactor[i]=read(); c.gold[i]=read(); c.silver[i]=read(); c.lent[i]=read(); c.card[i]=read();
    if (b) {
      b.gold[i]=read();
      const silver=read();
      if (b.silver) b.silver[i]=silver;
      b.cbDebt[i]=read();
      if (result.ringHead!=null) c.loansRing[i*13+result.ringHead]=read();
    }
  }
  if (result.ringHead!=null) c.ringHead=result.ringHead;
  w.continent.rate=read();
  if (pos!==buf.length) throw Error('Central bank result size mismatch');
  for (const reason of result.reasons) ctx.reason(reason);
}
