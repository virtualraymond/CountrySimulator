// Project source cells only. The ledger accumulates them in original holder,
// loan and bond order. A missing column has length -1, distinct from an empty one.
function snapshot(w,end) {
  const fin=!!w.fin,N=w.dims.nNations,n=w.nations,B=w.banks,C=w.central;
  const overseas=w.continent?.overseas,bullion=w.continent?.bullion;
  const blocks=[];
  function count(x) {
    const b=Buffer.allocUnsafe(4);
    b.writeInt32LE(x);
    blocks.push(b);
  }
  function column(values) {
    count(values?.length??-1);
    if(!values) return;
    const a=values instanceof Float64Array?values:Float64Array.from(values);
    blocks.push(Buffer.from(a.buffer,a.byteOffset,a.byteLength));
  }
  function records(rows,size,write) {
    const data=Buffer.allocUnsafe(4+size*(rows?.length??0));
    let p=data.writeInt32LE(rows?.length??0);
    for(const row of rows??[]) { write(data,p,row); p+=size; }
    blocks.push(data);
  }
  if(end || !fin) column(n.par);
  column(w.states.nation);
  column(w.households.cash);
  column(n.ownersCash);
  column(n.treasury);
  records(w.buildings,12,(b,p,x)=>{
    b.writeInt32LE(x.state,p);
    b.writeDoubleLE(x.cash,p+4);
  });
  records(w.sites,12,(b,p,x)=>{
    b.writeInt32LE(x.nation,p);
    b.writeDoubleLE(x.cash,p+4);
  });
  count(overseas!=null?1:0);
  column(overseas?.purse);
  if(end) {
    column(overseas?.normalPurse);
    column(w.flows?.subsist);
  }
  if(!fin) column(n.goldNet);
  else {
    for(const a of [B.gold,B.silver,B.hoardGold,B.hoardSilver,C?.gold,C?.silver]) column(a);
    if(end) {
      for(const a of [w.flows.bankOp,w.flows.bankCross,w.flows.metalMade,B.deposits,B.hoard,B.issued,
        B.loans,B.foreign,B.bondsHeld,B.foreignBonds,B.cbDebt,B.capital,bullion?.owed]) column(a);
      column(bullion?.silverPrice==null?null:[bullion.silverPrice]);
      records(w.credit.loans,29,(b,p,x)=>{
        b.writeInt32LE(x.bank,p);
        b.writeInt32LE(x.cur,p+4);
        b.writeUInt8(x.bType,p+8);
        b.writeInt32LE(x.bId,p+9);
        b.writeDoubleLE(x.principal,p+13);
        b.writeDoubleLE(x.arrears,p+21);
      });
      records(w.credit.bonds,17,(b,p,x)=>{
        b.writeUInt8(x.holderType==='owners'?1:0,p);
        b.writeInt32LE(x.holder,p+1);
        b.writeInt32LE(x.issuer,p+5);
        b.writeDoubleLE(x.face,p+9);
      });
    }
  }
  return {fin,week:w.week,nations:N,data:Buffer.concat(blocks).toString('base64')};
}

export const moneyBegin=world=>snapshot(world,false);
export const moneyEnd=world=>snapshot(world,true);
