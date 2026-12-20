// The booking pass reads the native inventory snapshot and uses its private
// copy of spare. Keep dense plan order distinct from the margin-sorted order.
export function importInputs(world,routes,plan,solo,bases,pipe,graph,shelf,inventory,order,lagOf) {
  const G=world.dims.nGoods, m=world.markets, local=m.localWanted??m.buyLocal;
  const {own,gap,makers,spare}=inventory;
  const cells=new Map();
  const count=plan.length+solo.length;
  let bytes=Buffer.allocUnsafe(44*count+4*order.length),p=0;
  const int=x=>{p=bytes.writeInt32LE(x,p);};
  const num=x=>{p=bytes.writeDoubleLE(x,p);};
  function index(end,g,destination) {
    if(end<0)return -1;
    const c=end*G+g;
    let item=cells.get(c);
    if(!item){item={index:cells.size,destination};cells.set(c,item);}
    else if(destination)item.destination=true;
    return item.index;
  }
  for(const k of order)int(k);
  for(const list of [plan,solo])for(const k of list) {
    const r=routes[k],g=r.good;
    int(k);int(index(r.src,g,false));int(index(r.dst,g,true));
    const flags=(bases[k]?1:0)|(r.anchor?2:0);
    bytes[p++]=flags;
    if(flags&1)num(bases[k]);
    if(flags&2)num(r.anchor);
    if(r.dst>=0) {num(r.landed);int(lagOf(r,graph));}
  }
  const capacity=p+cells.size*61;
  if (capacity>bytes.length) {
    const copy=Buffer.allocUnsafe(capacity);
    bytes.copy(copy,0,0,p);bytes=copy;
  }
  for(const [c,{destination}] of cells){
    int(c);
    bytes[p++]=(destination?1:0)|(makers[c]?2:0);
    num(spare[c]);
    if(destination) {
      num(gap[c]); num(m.flowAvg[c]); num(shelf[c]); num(local?.[c]??0); num(own[c]); num(pipe[c]);
    }
  }
  return {count:routes.length,plan:plan.length,solo:solo.length,cells:cells.size,data:bytes.toString('base64',0,p)};
}

export function applyImportNeeds(routes,bases,inventory,result) {
  const anchors=Float64Array.from(bases), extras=new Float64Array(routes.length);
  const bytes=Buffer.from(result.data,'base64');
  let p=0;
  const int=()=>{const n=bytes.readInt32LE(p);p+=4;return n;};
  const num=()=>{const x=bytes.readDoubleLE(p);p+=8;return x;};
  for(let i=0;i<result.spare;i++)inventory.spare[int()]=num();
  while(p<bytes.length) {
    const k=int(),flags=bytes[p++];
    if(flags&1)anchors[k]=num();
    if(flags&2)extras[k]=num();
    if(flags&4)routes[k].firstOrder=num();
  }
  return {anchors,extras};
}
