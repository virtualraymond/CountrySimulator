// Prices reflect the routes repriced after capacity allocation. A kept
// route retains its planning margin for priority, even when that price changed.
export function cashInputs({world:w},routes,margins) {
  const n=w.dims.nNations, count=routes.length;
  const bytes=Buffer.allocUnsafe(17*n+57*count);
  let p=0;
  const num=x=>{p=bytes.writeDoubleLE(x,p);};
  const int=x=>{p=bytes.writeInt32LE(x,p);};
  for(let i=0;i<n;i++) {
    num(w.nations.ownersCash[i]);
    num(w.nations.par?.[i]??1);
    bytes[p++]=w.trade.noCash[i];
  }
  for(let k=0;k<count;k++) {
    const r=routes[k], order=r.order>0, waiting=r.src>=0 && r.waiting>0;
    int(r.nation);
    bytes[p++]=(order?1:0)|(waiting?2:0)|(r.guaranteed>=0?4:0);
    if (order) {num(r.order);num(r.costN);}
    if (waiting) {
      num(r.waiting);num(r.freightUnit);
      int(r.dst<0?-1:w.states.nation[r.dst]);
    }
    if (order||waiting) {num(r.landed);num(r.kept?margins[k]:r.margin);}
  }
  return {n,count,data:bytes.toString('base64',0,p)};
}

export function applyCash(ctx,result) {
  const share=new Float64Array(result.count).fill(1);
  const bytes=Buffer.from(result.data,'base64');
  for(let p=0;p<bytes.length;p+=12)share[bytes.readInt32LE(p)]=bytes.readDoubleLE(p+4);
  for(const {n,reason} of result.changes) {
    ctx.world.trade.noCash[n]=reason.act==='no_cash'?1:0;
    ctx.reason(reason);
  }
  return share;
}
