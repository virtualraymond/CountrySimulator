// Little-endian wire records preserve IEEE values, including non-finite data.
// Each stock column is length, followed by -1 and dense doubles, or a count
// and sparse (index, double) pairs. Missing columns have length -1.
function writer() {
  let bytes=Buffer.allocUnsafe(8192),pos=0;
  function reserve(size) {
    if(pos+size<=bytes.length) return;
    const next=Buffer.allocUnsafe(Math.max(pos+size,bytes.length*2));
    bytes.copy(next,0,0,pos);
    bytes=next;
  }
  function int(x) {pos=bytes.writeInt32LE(x,pos);}
  function num(x) {pos=bytes.writeDoubleLE(x,pos);}
  function column(a) {
    reserve(8);
    if(!a) {int(-1);return;}
    int(a.length);
    const mark=pos;
    int(0);
    let count=0;
    for(let i=0;i<a.length;i++) {
      const x=a[i];
      if(x===0&&!Object.is(x,-0)) continue;
      if(++count*12>=a.length*8) {
        pos=mark;
        int(-1);
        const values=a instanceof Float64Array?a:Float64Array.from(a);
        reserve(values.byteLength);
        Buffer.from(values.buffer,values.byteOffset,values.byteLength).copy(bytes,pos);
        pos+=values.byteLength;
        return;
      }
      reserve(12);int(i);num(x);
    }
    bytes.writeInt32LE(count,mark);
  }
  function stocks(s) {column(s.qty);column(s.inQty);column(s.inTransit);}
  return {int,num,reserve,stocks,column,data:()=>bytes.toString('base64',0,pos)};
}

export function goodsBegin(world) {
  const out=writer();
  out.stocks(world.stocks);
  return {data:out.data(),qty32:world.stocks.qty instanceof Float32Array};
}

// The highest three exponent bits of both IEEE formats are in bits 28..30
// of the high word. Project this band (including large finite values) with
// original order, length, index and value. Every lower band is finite.
function highBands(world,out) {
  const bands=[];
  for(const [section,value] of Object.entries(world)) {
    if(!value||typeof value!=='object'||Array.isArray(value)) continue;
    for(const [key,a] of Object.entries(value)) {
      if(!(a instanceof Float64Array||a instanceof Float32Array)) continue;
      const stride=a.BYTES_PER_ELEMENT/4;
      const words=new Uint32Array(a.buffer,a.byteOffset,a.byteLength/4);
      let count=0;
      for(let i=stride-1;i<words.length;i+=stride) {
        if((words[i]&0x70000000)!==0x70000000) continue;
        const index=(i+1)/stride-1;
        out.reserve(12);out.int(index);out.num(a[index]);count++;
      }
      if(count) bands.push([section,key,a.length,count]);
    }
  }
  return bands;
}

export function goodsEnd(world) {
  const {stocks,flows,trade,week}=world;
  const {nStates,nNations,nGoods}=world.dims;
  const out=writer();
  out.stocks(stocks);
  for(const col of [flows.made,flows.used,flows.shippedIn,flows.shippedOut,stocks.store]) out.column(col);

  // Intern good IDs without changing the order of buildings or their records.
  const ids=new Map();
  function inventory(state,record,kind) {
    for(const id in record) {
      if(!ids.has(id)) ids.set(id,ids.size);
      out.reserve(16);out.int(state??-1);out.int(ids.get(id)*2+kind);out.num(record[id]);
    }
  }
  for(const b of world.buildings) {
    inventory(b.state,b.held,0);
    if(stocks.inQty&&b.inStock) inventory(b.state,b.inStock,1);
  }
  out.reserve(4);out.int(-2147483648);
  if(trade) {
    const held=trade.held;
    for(let k=0;k<held.length;k++) if(held[k]!==0) {
      out.reserve(12);out.int(k);out.num(held[k]);
    }
  }
  out.reserve(8);out.int(-1);
  const routes=trade?.routes??[];
  out.int(routes.length);
  for(const r of routes) {
    out.reserve(16);out.int(r.src??-1);out.int(r.good??-1);out.num(r.waiting??0);
  }
  const bands=highBands(world,out);
  return {data:out.data(),week,dims:{nStates,nNations,nGoods},gids:Array.from(ids.keys()),bands};
}
