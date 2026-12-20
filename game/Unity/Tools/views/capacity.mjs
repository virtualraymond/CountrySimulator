import { heldArrays, legGraph, ports, legCapacity, MODE_IDS, goodFreight, HELD } from '../core/trade/legs.js';
import { railNet } from '../core/trade/rail.js';

export function capacityInputs({world:w,tables},routes) {
  const L=w.legs, n=legGraph(tables).n, levels=ports(w,tables).levels;
  const legacy=railNet(w,tables).legacy, bulk=goodFreight(tables).bulk;
  let size=levels.length+n*34;
  for (const r of routes) size+=32+5*(r.modes?.length??0);
  const data=Buffer.allocUnsafe(size);
  let p=0;
  const num=x=>{p=data.writeDoubleLE(x,p);};
  const int=x=>{p=data.writeInt32LE(x,p);};
  for(const level of levels) data[p++]=level>0?1:0;
  for(let i=0;i<n;i++) {
    data[p++]=L.closed[i]; data[p++]=legacy[i]?1:0; num(L.want?.[i]??0);
    for(let m=1;m<=3;m++) num(legCapacity(w,tables,i,m));
  }
  for(const r of routes) {
    num(r.order); num(r.waiting>0?r.waiting:0); num(bulk[r.good]??1);
    int(r.sea?.port??-1); int(r.modes?.length??0);
    for(let j=0;j<(r.modes?.length??0);j++) {int(r.legs[j]);data[p++]=r.modes[j];}
  }
  return {states:levels.length,legs:n,routes:routes.length,data:data.toString('base64')};
}

export function applyCapacity({world:w,tables,reason},routes,result) {
  const data=Buffer.from(result,'base64'), L=heldArrays(w), G=legGraph(tables);
  let p=0;
  const num=()=>{const v=data.readDoubleLE(p);p+=8;return v;};
  L.used.fill(0);L.heldWk.fill(0);
  if(L.over?.length!==L.used.length)L.over=new Float64Array(L.used.length);
  function record(values,i,type,id,m,amount) {
    const full=amount>0?1:0;
    if(values[i]===full)return;
    values[i]=full;
    reason?.({kind:'freight',actor:{type,id},act:full?'full':'free',target:{type:'mode',id:MODE_IDS[m]},amount});
  }
  for(let i=0;i<w.dims.nStates;i++) {
    L.portUsed[i]=num();
    const amount=num();
    L.heldWk[i*HELD.N+HELD.port]=amount;
    record(L.portFull,i,'state',tables.states.rows[i].id,4,amount);
  }
  for(let i=0;i<G.n;i++) {
    const want=num(),rail=num();
    if(L.want)L.want[i]=want;
    if(L.railBulk)L.railBulk[i]=rail;
    L.used[i*6]=num();
    for(let m=1;m<=3;m++) {
      const j=i*6+m;
      L.used[j]=num(); L.over[j]=num();
      record(L.full,j,'leg',G.ids[i],m,L.over[j]);
    }
  }
  const changed=new Uint8Array(routes.length);
  for(let k=0;k<routes.length;k++) {
    const r=routes[k], n=r.modes?.length??0, om=r.legMode, os=r.legShare;
    const reuse=ArrayBuffer.isView(om)&&ArrayBuffer.isView(os)&&om.length===n&&os.length===n;
    const mode=reuse?om:new Int8Array(n), share=reuse?os:new Float64Array(n);
    r.order=num();
    for(let j=0;j<n;j++) {
      const old=om?om[j]:r.modes[j], before=om&&os&&old!==0?os[j]:1;
      const next=data[p++], value=next>0&&next<=3?num():1;
      if(old!==next||before!==value)changed[k]=1;
      mode[j]=next;share[j]=value;
    }
    r.legMode=mode;r.legShare=share;
  }
  if(p!==data.length)throw Error('Freight allocation size mismatch');
  return changed;
}
