export function routeOrderInputs(routes,share,prevBlocked) {
  const bytes=Buffer.allocUnsafe(routes.length*50);
  let p=0;
  const num=x=>{p=bytes.writeDoubleLE(x,p);};
  for(let i=0;i<routes.length;i++) {
    const r=routes[i];
    const flags=(r.order?1:0)|(r.waiting?2:0)|(r.seedAnchor?4:0)|(share[i]!==1?8:0)|
      (r.flow?16:0)|(r.noted?32:0)|(r.noted==null?64:0)|(r.blocked!=null?128:0)|
      (prevBlocked!==null && prevBlocked[i]!=null?256:0);
    p=bytes.writeUInt16LE(flags,p);
    if(flags&1)num(r.order);
    if(flags&2)num(r.waiting);
    if(flags&4)num(r.seedAnchor);
    if(flags&8)num(share[i]);
    if(flags&16)num(r.flow);
    if(flags&32)num(r.noted);
  }
  return {count:routes.length,trackBlocks:prevBlocked!==null,data:bytes.toString('base64',0,p)};
}

const acts=[null,'start','stop','raise','cut'];
function reasonRow(t,r,act,amount,because) {
  const end=x=>x<0?(t.overseas_regions?.rows[-1-x]?.id??'region'+(-1-x)):t.states.rows[x].id;
  return {kind:'trade',actor:{type:'trader',id:t.nations.rows[r.nation].id},
    target:{type:'good',id:t.goods.rows[r.good].id},where:{from:end(r.src),to:end(r.dst)},act,amount,because};
}

export function applyRouteOrders(ctx,routes,share,result,flowReason=reasonRow) {
  const bytes=Buffer.from(result.data,'base64');
  let p=0;
  const num=()=>{const x=bytes.readDoubleLE(p);p+=8;return x;};
  for(let i=0;i<routes.length;i++){
    const r=routes[i], flags=bytes[p++];
    if(flags&1)r.order=num();
    r.seedFlow=flags&2?num():0;
    r.unpaid=flags&4?num():0;
    if(flags&8)ctx.reason(flowReason(ctx.tables,r,'blocked',r.flow,[{factor:r.blocked,value:1}]));
    const act=acts[flags>>4];
    if(act){
      r.noted=r.flow;
      ctx.reason(flowReason(ctx.tables,r,act,r.flow,[{factor:'margin',value:r.margin},
        {factor:'target_flow',value:r.target},{factor:'cash_scale',value:share[i]}]));
    }
  }
  if(p!==bytes.length)throw Error('Route orders packet length mismatch');
}
