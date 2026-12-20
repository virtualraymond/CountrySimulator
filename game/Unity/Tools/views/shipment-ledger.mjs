// Copy the two opening columns before overseas resets its weekly counters.
function dense(values) {
  const a=values instanceof Float64Array?values:Float64Array.from(values);
  return Buffer.from(a.buffer,a.byteOffset,a.byteLength).toString('base64');
}

// State grids normally have few shipments. Keep their indices (and any
// non-finite entries) without sending a full world grid across the bridge.
function grid(values) {
  if (!values) return null;
  const buf=Buffer.allocUnsafe(values.length*8);
  let offset=0;
  for (let i=0;i<values.length;i++) {
    const x=values[i];
    if (x===0 || x==null) continue;
    if (offset+12>buf.length) return {dense:dense(values)};
    offset=buf.writeInt32LE(i,offset);
    offset=buf.writeDoubleLE(x,offset);
  }
  return {length:values.length,sparse:buf.toString('base64',0,offset)};
}

export function shipmentBegin(world) {
  const o=world.continent?.overseas;
  return {overseas:o?{pool:dense(o.pool),inbound:dense(o.inbound)}:null};
}

export function shipmentEnd(world) {
  const o=world.continent?.overseas, {nStates,nGoods}=world.dims;
  const lots=world.trade?.lots??[],buf=Buffer.allocUnsafe(16*lots.length);
  let offset=0;
  for (const lot of lots) {
    offset=buf.writeInt32LE(lot.dst,offset);
    offset=buf.writeInt32LE(lot.good,offset);
    offset=buf.writeDoubleLE(lot.qty,offset);
  }
  return {week:world.week,nStates,nGoods,lots:buf.toString('base64'),
    inTransit:grid(world.stocks.inTransit),shippedIn:grid(world.flows.shippedIn),shippedOut:grid(world.flows.shippedOut),
    overseas:o?{regions:o.purse.length,pool:dense(o.pool),inbound:dense(o.inbound),wkRefill:dense(o.wkRefill),
      wkBought:dense(o.wkBought),wkSent:dense(o.wkSent),wkSold:dense(o.wkSold),wkSpoil:dense(o.wkSpoil)}:null};
}
