// Clearing step 3. Only positive building inventories and state stores
// can spoil. Send each corresponding stock/flow balance once.
export function spoilInputs({world:w,tables}) {
  const {buildings,stocks,flows}=w, goods=tables.goods.index, width=w.dims.nGoods;
  const touched=new Uint8Array(stocks.store.length);
  let buf=Buffer.allocUnsafe(8+32*buildings.length), pos=4, count=0;
  function reserve(bytes) {
    if (pos+bytes<=buf.length) return;
    const next=Buffer.allocUnsafe(Math.max(buf.length*2,pos+bytes));
    buf.copy(next,0,0,pos);
    buf=next;
  }
  function shelf(state,items,input) {
    for (const key in items) {
      const qty=items[key];
      if (!(qty>0)) continue;
      const g=goods.get(key);
      if (g===undefined) continue;
      reserve(10);
      pos=buf.writeInt16LE(input ? ~g : g,pos);
      pos=buf.writeDoubleLE(qty,pos);
      touched[state*width+g]=1;
    }
  }
  for (let i=0;i<buildings.length;i++) {
    const b=buildings[i], start=pos;
    reserve(10);
    pos+=10;
    shelf(b.state,b.held,false);
    if (b.inStock) shelf(b.state,b.inStock,true);
    if (pos===start+10) { pos=start; continue; }
    buf.writeInt32LE(i,start);
    buf.writeInt32LE(b.state,start+4);
    buf.writeUInt16LE((pos-start-10)/10,start+8);
    count++;
  }
  buf.writeInt32LE(count,0);
  const columns=[stocks.qty,stocks.inQty,stocks.store,flows.used,flows.spoiled];
  for (let i=0;i<touched.length;i++) if (touched[i] || stocks.store[i]>0) {
    reserve(45);
    pos=buf.writeInt32LE(i,pos);
    const mask=pos++;
    buf[mask]=0;
    for (let k=0;k<columns.length;k++) if (columns[k][i]!==0) {
      buf[mask]|=1<<k;
      pos=buf.writeDoubleLE(columns[k][i],pos);
    }
  }
  return {data:buf.toString('base64',0,pos)};
}

export function applySpoil({world:w,tables},result) {
  const {buildings,stocks,flows}=w, rows=tables.goods.rows;
  const buf=Buffer.from(result.data,'base64');
  let pos=0;
  const number=()=>{ const value=buf.readDoubleLE(pos); pos+=8; return value; };
  const integer=()=>{ const value=buf.readInt32LE(pos); pos+=4; return value; };
  for (let count=integer();count>0;count--) {
    const b=buildings[integer()], code=buf.readInt16LE(pos); pos+=2;
    const items=code<0 ? b.inStock : b.held, id=rows[code<0 ? ~code : code].id;
    const value=number();
    if (value===0) delete items[id]; else items[id]=value;
  }
  const columns=[stocks.qty,stocks.inQty,stocks.store,flows.used,flows.spoiled];
  while (pos<buf.length) {
    const i=integer(), mask=buf.readUInt8(pos++);
    for (let k=0;k<columns.length;k++) if (mask&(1<<k)) columns[k][i]=number();
  }
}
