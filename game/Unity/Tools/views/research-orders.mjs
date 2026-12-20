// Orders only. Licences are paid and learned by the month-end settlement.
export function* researchOrders(ctx,cmd) {
  const w=ctx.world, R=w.research;
  const packet={kind:cmd.kind,nation:cmd.nation,args:cmd.args,research:!!R};
  if(R) {
    if(cmd.kind==='researchQueue') {
      const n=ctx.tables.nations.index.get(cmd.nation), count=ctx.tables.techs?.rows.length??0;
      if(n!==undefined&&count&&w.nations.tech)
        packet.known=Buffer.from(w.nations.tech.subarray(n*count,(n+1)*count)).toString('base64');
    } else if(cmd.kind==='setAutoMethods') packet.hasAutoPM=!!R.autoPM;
    else if(cmd.kind==='buyLicence') packet.seq=R.orderSeq;
  }
  const r=yield {phase:'researchOrders',packet};
  if(r.alert) {ctx.alert(r.alert);return;}
  if(r.queue) {
    R.queue.set(r.queue,r.n*r.queue.length);
    R.idle[r.n]=0;
  }
  if(r.auto!=null) R.auto[r.n]=r.auto;
  if(r.autoPM!=null) {
    R.autoPM??=new Uint8Array(w.dims.nNations);
    R.autoPM[r.n]=r.autoPM;
  }
  if(r.order) {
    R.orderSeq=r.next;
    R.orders.push(r.order);
  }
}
