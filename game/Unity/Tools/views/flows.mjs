import {fxRate} from '../../../core/trade/tariffs.js';
// A shared cell is one (end, good) pair. Negative ends are overseas regions.
// Send route booking order explicitly, independently of dense route order.
export function flowInputs({world:w},routes,order,solo,margins,bases,anchors,extras,shelf) {
  const m=w.markets, o=w.continent?.overseas, bullion=w.continent?.bullion, G=w.dims.nGoods;
  const cells=new Map();
  let bytes=Buffer.allocUnsafe(64*routes.length+128), p=0;
  function room(n) {
    if (p+n<=bytes.length) return;
    const more=Buffer.allocUnsafe(Math.max(p+n,bytes.length*2));
    bytes.copy(more,0,0,p);
    bytes=more;
  }
  const int=x=>{p=bytes.writeInt32LE(x,p);};
  const num=x=>{p=bytes.writeDoubleLE(x,p);};
  function cell(end,g) {
    const key=end*G+g;
    let id=cells.get(key);
    if(id===undefined){id=cells.size;cells.set(key,id);}
    int(id);
  }
  room((order.length+solo.length)*4);
  for(const k of solo)int(k);
  for(const k of order)int(k);
  for(let k=0;k<routes.length;k++){
    const r=routes[k],g=r.good, guarantee=r.guaranteed>=0, src=r.src, dst=r.dst;
    room(224);
    cell(src,g);cell(dst,g);
    const flags=(r.kept?1:0)|(r.blocked!=null?2:0)|(guarantee?4:0)|
      (r.age===0?8:0)|(r.margin>0?16:0)|(r.flow?32:0)|(r.waiting?64:0)|
      (anchors[k]?128:0)|(extras[k]?256:0)|(r.seedAnchor?512:0)|
      (r.firstOrder?1024:0)|(dst<0 && r.avg52!=null?2048:0)|
      (src>=0 && dst>=0 && r.kept && r.blocked==null && !guarantee?4096:0);
    p=bytes.writeUInt16LE(flags,p);
    if (r.kept) {num(margins[k]);num(r.conv);}
    if (flags&32)num(r.flow);
    if (flags&64)num(r.waiting);
    if (flags&128)num(anchors[k]);
    if (flags&256)num(extras[k]);
    if (flags&512)num(r.seedAnchor);
    if (flags&1024)num(r.firstOrder);
    if (flags&2048)num(r.avg52);
    if (src<0 || dst<0)num(r.costUnit);
    if (flags&4096) {
      const a=w.states.nation[src],b=w.states.nation[dst];
      num(w.nations.ownersCash[r.nation]);num(r.srcPrice);num(r.landed);num(r.costUnit);
      num(r.freightUnit);num(r.tariff);num(r.border);num(r.expTariff??0);
      num(fxRate(w,a,b));num(fxRate(w,b,r.nation));
    }
    if (guarantee){
      const i=dst*G+g;
      num(bases[k]);num(m.localWait?.[i]??m.demand[i]*(1-m.fill[i]));
    }
  }
  const offset=p;
  for(const key of cells.keys()){
    const end=Math.floor(key/G),g=key-end*G;
    room(480);
    int(g);
    if(end>=0){
      bytes[p++]=3;
      num(m.base[key]);num(m.flowAvg[key]);num(shelf[key]);num(m.pe[key]);
      const sales=Math.max(0,m.flowAvg[key]-(m.exportAvg?.[key]??0));
      num(sales);num(Math.max(0,(m.localWanted??m.buyLocal)?.[key]??sales));
    } else {
      const r=-1-end,i=r*G+g;
      bytes[p++]=o.side[i]===1?1:2;
      num(o.normal[i]);num(o.price[i]);
      if(o.side[i]===1){
        num(o.purse[r]);num(o.normalPurse[r]);num(o.ref[i]);num(o.cycle[i]);num(o.inbound[i]);
        for(let j=0;j<52;j++)num(o.shipped[i*52+j]);
      }
    }
  }
  return {routes:routes.length,cells:cells.size,offset,order:order.length,solo:solo.length,
    gold:bullion?.goldStock??0,startGold:bullion?.goldStock0??0,data:bytes.toString('base64',0,p)};
}

export function applyFlows(ctx,routes,result,markSeller) {
  const {world:w,tables:t}=ctx, bytes=Buffer.from(result.data,'base64');
  let p=0;
  const num=()=>{const x=bytes.readDoubleLE(p);p+=8;return x;};
  for (const r of routes) {
    const flags=bytes[p++];
    r.seedAnchor=flags&1?num():0;
    r.anchor=flags&2?num():0;
    r.target=flags&4?num():0;
    r.flow=flags&8?num():0;
    if(r.dst<0)r.avg52=num();
    r.age++;
    if(flags&16){
      const key=(r.nation*w.dims.nStates+r.src)*w.dims.nGoods+r.good;
      w.trade.held[key]+=r.waiting;
      markSeller?.(w,key);
      const to=r.dst<0 ? t.overseas_regions?.rows[-1-r.dst]?.id??('region'+(-1-r.dst)) : t.states.rows[r.dst].id;
      ctx.reason({kind:'trade',actor:{type:'trader',id:t.nations.rows[r.nation].id},act:'unship',
        target:{type:'good',id:t.goods.rows[r.good].id},where:{from:t.states.rows[r.src].id,to},amount:r.waiting,
        because:[{factor:r.blocked,value:1}]});
      r.waiting=0;r.unpaid=0;
    }
    r.order=flags&32?num():r.flow;
  }
  if(p!==bytes.length)throw Error('Freight planning result length mismatch');
}
