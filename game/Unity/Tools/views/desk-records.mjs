// The desks read one new slot per ring. Only quarter ends require the
// previous year's price and prior quarter's gold and loan observations.
export function deskRecordInputs({world:w,date},spendOnly=false) {
  const a=w.ai, c=w.central, {nNations:nn,nStates:ns,nGoods:ng}=w.dims;
  if (!a) return {data:null};
  const month=!spendOnly && date.monthEnd ? date.year*12+date.month : null;
  const quarter=month!=null && date.month%3===2;
  const labour=quarter && !!w.labour;
  const slots=1+(spendOnly?0:4)+(month==null?0:2)+(quarter?24:0);
  const data=new Float64Array(nn*slots+(month==null?0:ns*(1+ng+(labour?2:0))));
  let pos=0;
  for (let n=0;n<nn;n++) {
    data[pos++]=w.flows.treasuryOut?.[n]??0;
    if (spendOnly) continue;
    data[pos++]=c?.on[n]??0;
    data[pos++]=c?.rate[n]??0;
    data[pos++]=a.stuckWeeks[n];
    data[pos++]=a.stuck[n];
    if (month==null) continue;
    data[pos++]=w.banks?.gold?.[n]??0;
    data[pos++]=c?.gold?.[n]??0;
    if (!quarter) continue;
    for (let i=0;i<16;i++) data[pos++]=a.priceRing[n*16+i];
    for (let i=0;i<4;i++) data[pos++]=a.goldRing[n*4+i];
    data[pos++]=c?.loansRing?.[n*13+c.ringHead]??0;
    data[pos++]=c?.loansRing?.[n*13+(c.ringHead+1)%13]??0;
    const override=a.override?.q?.[n]?.jobless;
    data[pos++]=typeof override==='number' ? 1 : 0;
    data[pos++]=typeof override==='number' ? override : 0;
  }
  if (month!=null) {
    data.set(w.states.nation,pos); pos+=ns;
    if (labour) {
      data.set(w.households.jobless,pos); pos+=ns;
      data.set(w.households.labour,pos); pos+=ns;
    }
    data.set(w.markets.pe,pos);
  }
  return {data:Buffer.from(data.buffer).toString('base64'),week:w.week,spendWeeks:a.spendWeeks??null,
    spendOnly,month,labour};
}

export function applyDeskRecords({world:w},result) {
  if (!w.ai) return;
  const a=w.ai, bytes=Buffer.from(result.data,'base64');
  const values=new Float64Array(bytes.buffer,bytes.byteOffset,bytes.length/8);
  let i=0;
  a.spendWeeks=result.spendWeeks;
  for (let n=0;n<w.dims.nNations;n++) {
    a.spendRing[n*13+result.shortSlot]=a.spend52[n*52+result.longSlot]=values[i++];
    if (result.spendOnly) continue;
    a.stuckWeeks[n]=values[i++];
    a.stuck[n]=values[i++];
    if (result.priceSlot==null) continue;
    a.priceRing[n*16+result.priceSlot]=values[i++];
    a.goldRing[n*4+result.goldSlot]=values[i++];
    if (result.quarter) for (let k=0;k<4;k++) a.qIn[n*4+k]=values[i++];
  }
  if (i!==values.length) throw Error('AI desk statistics size mismatch');
}
