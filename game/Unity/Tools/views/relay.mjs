function encoder(initial) {
  let buf=Buffer.allocUnsafe(initial), pos=0;
  function reserve(count) {
    if (pos+count<=buf.length) return;
    const next=Buffer.allocUnsafe(Math.max(buf.length*2,pos+count));
    buf.copy(next,0,0,pos);
    buf=next;
  }
  const integer=x=>{ reserve(4); pos=buf.writeInt32LE(x,pos); };
  const number=x=>{ reserve(8); pos=buf.writeDoubleLE(x,pos); };
  const byte=x=>{ reserve(1); pos=buf.writeInt8(x,pos); };
  return {integer,number,byte,finish:()=>buf.toString('base64',0,pos)};
}

function writeGraph(n,g,{integer,number,byte}) {
  function groups(rows) {
    integer(rows.length);
    for (const row of rows) {
      integer(row.length);
      for (const p of row) integer(p);
    }
  }
  for (const offset of g.start) integer(offset);
  for (let i=0;i<g.start[n];i++) {
    integer(g.to[i]); integer(g.leg[i]); number(g.eCost[i]);
    byte(g.eMode[i]);
  }
  groups(g.ports);
  if (g.domestic) groups(g.domestic); else integer(-1);
  for (let s=0;s<n;s++) {
    integer(g.nation?.[s]??0);
    number(g.coastIn[s]);
    if (!g.sail[s]) { integer(-1); continue; }
    const links=g.domestic ? g.homeSail[s] : [];
    integer(links.length);
    for (let z=0;z<g.ports.length;z++) number(g.sail[s][z]);
    for (const [z,cost] of links) { integer(z); number(cost); }
  }
}

export function relayGraph(n,g) {
  const writer=encoder(128+n*20);
  writeGraph(n,g,writer);
  return writer.finish();
}

// Advertising snapshots contain infinite asks and unreachable sea costs.
// Keep them as binary doubles, and encode each used graph only once.
export function relayInputs(packet,part=0,parts=1) {
  const {n,keep,maxLand,stride,first}=packet;
  if (!Number.isInteger(parts) || parts<1 || !Number.isInteger(part) || part<0 || part>=parts)
    throw Error('Invalid relay partition');
  const goods=[], graphs=new Map();
  for (let i=part;i<packet.goods.length;i+=parts) {
    const row=packet.goods[i];
    goods.push(row);
    if (!graphs.has(row.graph)) graphs.set(row.graph,graphs.size);
  }
  const writer=encoder(128+n*goods.length*4);
  const {integer,number,byte}=writer;
  integer(n); integer(keep); integer(maxLand); integer(stride); integer(first);
  integer(packet.margin==null ? 0 : 1);
  if (packet.margin!=null) number(packet.margin);
  integer(graphs.size);
  for (const id of graphs.keys()) writeGraph(n,packet.graphs[id],writer);
  integer(goods.length);
  for (const row of goods) {
    integer(row.g); integer(graphs.get(row.graph)); number(row.bulk);
    integer(row.discount?.length??0);
    if (row.discount) for (const x of row.discount) number(x);
    for (let s=0;s<n;s++) {
      const ask=row.ask[s], bid=row.bid[s];
      byte((ask!==Infinity?1:0)|(bid!==0?2:0));
      if (ask!==Infinity) number(ask);
      if (bid!==0) number(bid);
    }
  }
  return {data:writer.finish()};
}

export function readOffers(result) {
  const buf=Buffer.from(result.data,'base64');
  if (buf.length%4) throw Error('Malformed relay offers');
  const offers=new Int32Array(buf.length/4);
  for (let i=0;i<offers.length;i++) offers[i]=buf.readInt32LE(i*4);
  return offers;
}
