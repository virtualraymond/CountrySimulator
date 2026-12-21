// Keep the browser's two summation orders: lots by route, then routes by
// destination. Overseas buyers track incoming quantities separately.
export function shipmentInputs({world:w},routes) {
  const {nGoods:G,nStates:S}=w.dims;
  const keys=new Map(), lots=w.trade.lots;
  const bytes=Buffer.allocUnsafe(12*lots.length+16*routes.length);
  let p=0, lotCount=0;
  for(const lot of lots) {
    if(lot.dst<0)continue;
    if(!keys.has(lot.route))keys.set(lot.route,keys.size);
    p=bytes.writeInt32LE(keys.get(lot.route),p);
    p=bytes.writeDoubleLE(lot.qty,p);
    lotCount++;
  }
  for(const r of routes) {
    if(r.dst<0)continue;
    const key=keys.get(r.key);
    if(key==null && !r.waiting)continue;
    p=bytes.writeInt32LE(r.dst*G+r.good,p);
    p=bytes.writeInt32LE(key??-1,p);
    p=bytes.writeDoubleLE(r.waiting,p);
  }
  return {cells:S*G,lots:lotCount,keys:keys.size,data:bytes.toString('base64',0,p)};
}

export function applyShipments(result) {
  const pipe=new Float64Array(result.cells), bytes=Buffer.from(result.data,'base64');
  for(let p=0;p<bytes.length;p+=12)pipe[bytes.readInt32LE(p)]=bytes.readDoubleLE(p+4);
  return pipe;
}

// Called after route pricing and before the import tiers.
export function routeDemandInputs({world:w},routes,mayGuarantee) {
  const {nGoods:G,nNations:N}=w.dims;
  const o=w.continent?.overseas, bullion=w.continent?.bullion;
  const buyers=new Set();
  let bytes=Buffer.allocUnsafe(8*N+47*routes.length), p=0;
  function room(n) {
    if (p+n<=bytes.length) return;
    const next=Buffer.allocUnsafe(Math.max(p+n,bytes.length*2));
    bytes.copy(next,0,0,p);bytes=next;
  }
  const num=x=>{p=bytes.writeDoubleLE(x,p);};
  const int=x=>{p=bytes.writeInt32LE(x,p);};
  for(let i=0;i<N;i++)num(w.nations.par?.[i]??1);
  for(const r of routes) {
    room(128);
    const cell=r.dst<0?-((-1-r.dst)*G+r.good)-1:r.dst*G+r.good;
    if(r.kept && cell<0)buyers.add(-1-cell);
    const src=r.src<0?-1:w.states.nation[r.src], dst=r.dst<0?-1:w.states.nation[r.dst];
    int(src);int(dst);int(cell);
    const flags=(r.kept?1:0)|(r.blocked!=null?2:0)|(r.flow?4:0)|(r.shipped!=null?8:0)|
      (r.avg!=null?16:0)|
      (r.src<0 && r.arrived!=null?128:0)|(cell<0 && r.avg52!=null?256:0)|
      (r.tariff?512:0)|(r.impSub?1024:0)|(r.subsidy?2048:0)|(r.expTariff?4096:0)|(r.src<0?8192:0)|(r.src<0 && r.seed!=null?16384:0);
    p=bytes.writeUInt16LE(flags,p);
    if(flags&4)num(r.flow);
    if(flags&8)num(r.shipped);
    if(flags&16)num(r.avg);
    if(flags&128)num(r.arrived);
    if(flags&16384)num(r.seed);
    if(flags&256)num(r.avg52);
    if(flags&512)num(r.tariff);
    if(flags&1024)num(r.impSub);
    if(flags&2048)num(r.subsidy);
    if(flags&4096)num(r.expTariff);
    if(r.kept) {num(r.landed);if(cell>=0)num(r.margin);}
  }
  const offset=p;
  room(buyers.size*469);
  for (const i of buyers) {
    int(i);
    const buys=o.side[i]===1;
    bytes[p++]=buys?1:0;
    if(!buys)continue;
    const r=Math.floor(i/G);
    num(o.purse[r]);num(o.normalPurse[r]);num(o.ref[i]);num(o.cycle[i]);num(o.normal[i]);num(o.inbound[i]);
    for(let j=0;j<52;j++)num(o.shipped[i*52+j]);
  }
  return {N,G,offset,count:routes.length,
    guarantees:mayGuarantee?w.trade.overrides.filter(x=>x.kind==='guarantee'):[],
    gold:bullion?.goldStock??0,startGold:bullion?.goldStock0??0,data:bytes.toString('base64',0,p)};
}

export function applyRouteDemand(routes,result) {
  const bases=new Float64Array(routes.length),
    margins=new Float64Array(routes.length), plan=[], solo=[];
  const bytes=Buffer.from(result.data,'base64');
  let p=0;
  const num=()=>{const x=bytes.readDoubleLE(p);p+=8;return x;};
  const int=()=>{const x=bytes.readInt32LE(p);p+=4;return x;};
  for(let k=0;k<routes.length;k++) {
    const r=routes[k], flags=bytes[p++];
    r.avg=flags&1?num():0;
    r.shipped=0;r.firstOrder=0;
    r.conv=flags&2?num():result.standard;
    r.guaranteed=flags&4?int():-1;
    bases[k]=flags&8?num():r.avg;
    if(flags&16)margins[k]=num();
    else if(flags&32)margins[k]=r.margin;
    if(flags&64)plan.push(k);
    if(flags&128)solo.push(k);
  }
  const order=new Int32Array(plan.length);
  for(let j=0;j<plan.length;j++)order[j]=int();
  if(p!==bytes.length)throw Error('Route demand result size mismatch');
  return {bases,margins,plan,solo,order};
}
