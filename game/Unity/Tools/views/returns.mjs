import { listServices, openCap } from '../core/state.js';
import { eosMult } from '../core/scale.js';
import { recipeOf } from '../core/production.js';
import { levelRecipe, recipeMemo, INVEST } from '../core/finance/investment.js';
import { serviceOf } from '../core/finance/construction.js';
import { wageWeek, plotGood, unmetStaple } from '../core/households.js';

// Dense prices and thin activity columns share one binary stream. A zero
// column omits its values, while repeated prices are borrowed from avgPrice.
function buffer() {
  let bytes=Buffer.allocUnsafe(8192), p=0;
  function reserve(n) {
    if (p+n<=bytes.length) return;
    const next=Buffer.allocUnsafe(Math.max(bytes.length*2,p+n));
    bytes.copy(next,0,0,p); bytes=next;
  }
  function num(x) { reserve(8); p=bytes.writeDoubleLE(x,p); }
  function int(x) { reserve(4); p=bytes.writeInt32LE(x,p); }
  function dense(values) {
    const raw=Buffer.from(values.buffer,values.byteOffset,values.byteLength);
    reserve(raw.length); raw.copy(bytes,p); p+=raw.length;
  }
  function sparse(values,base=null) {
    if (!values) {int(0);return;}
    const n=Math.ceil(values.length/8);
    int(n);
    reserve(n);
    const offset=p;
    bytes.fill(0,p,p+n); p+=n;
    for (let i=0;i<values.length;i++) {
      const v=values[i];
      if (v===(base?base[i]:0) && !Object.is(v,-0)) continue;
      bytes[offset+(i>>3)]|=1<<(i&7);
      num(v);
    }
  }
  return {num,int,dense,sparse,data:()=>bytes.toString('base64',0,p)};
}

function reader(result) {
  const bytes=Buffer.from(result.data,'base64');
  let p=0;
  const int=()=>{const v=bytes.readInt32LE(p);p+=4;return v;};
  const num=()=>{const v=bytes.readDoubleLE(p);p+=8;return v;};
  const dense=values=>{
    const raw=Buffer.from(values.buffer,values.byteOffset,values.byteLength);
    bytes.copy(raw,0,p,p+raw.length); p+=raw.length;
  };
  function sparse(values) {
    const offset=p; p+=Math.ceil(values.length/8);
    for (let i=0;i<values.length;i++) values[i]=bytes[offset+(i>>3)]&(1<<(i&7)) ? num() : 0;
  }
  return {int,num,dense,sparse,done:()=>{if (p!==bytes.length) throw Error('Investment packet size mismatch');}};
}

function profits(ctx) {
  const {world:w,tables}=ctx, {nStates:S,nNations:N,nGoods:G}=w.dims;
  const a=w.invest, m=w.markets, f=w.flows, sv=w.services;
  const T=tables.buildings?.rows.length??0, K=listServices(tables).length, cp=serviceOf(tables);
  const month=!!ctx.date?.monthEnd, out=buffer(), {int,num,sparse,dense}=out;
  const history=a.stRev?.length===N*T, trade=a.buyAcc?.length===S*(G+K);
  const last=month && a.capLast?.length===S*T;
  dense(w.states.nation);
  sparse(a.profitCell); dense(a.natProfit);
  if (history) { sparse(a.stRev); sparse(a.stMade); dense(a.stSeen); }
  if (last) sparse(a.capLast);
  for (const b of w.buildings) {
    if (b.closed && !(b.plot && b.acct?.eaten>0)) continue;
    int(b.state); int(tables.buildings?.index.get(b.type)??-1);
    int((b.closed?1:0)|(b.plot?2:0));
    num(b.acct?.profit??0);
    if (b.plot) num(b.acct?.eaten??0);
    else {num(b.acct?.revenue??0);num(b.acct?.madeVal??0);}
    if (month) num(openCap(b));
  }
  int(-1);
  dense(a.avgPrice); sparse(m.price,a.avgPrice); sparse(a.fillAcc);
  sparse(m.localWanted??m.buyLocal??m.demand); sparse(m.localWanted?m.localWait:m.fill);
  if (cp>=0) {
    for (let s=0;s<S;s++) num(sv?.price[s*K+cp]??0);
    if (a.avgCon?.length===S) dense(a.avgCon);
  }
  sparse(a.supplyAcc); sparse(f.made); sparse(f.shippedIn); sparse(f.shippedIn?f.shippedOut:null);
  if (month) sparse(a.supplyMonth);
  sparse(trade?a.buyAcc:null); sparse(trade?a.makeAcc:null);
  sparse(sv?.demand); sparse(sv?.supply); sparse(unmetStaple(ctx));
  return {mode:'profits',S,N,G,T,K,month,last,history,trade,weeks:a.weeks,plot:plotGood(tables),
    cp:cp>=0,avg:a.avgCon?.length===S,wanted:!!m.localWanted,data:out.data()};
}

// Transfer only histories needed for a new opening. A state with no peer
// gets its starting margin from the live method at current expected prices.
function fresh(ctx,requests,cap) {
  const {world:w,tables}=ctx, a=w.invest, G=w.dims.nGoods, K=listServices(tables).length;
  const out=buffer(), {int,num,dense}=out, R=INVEST.RING, T=tables.buildings.rows.length;
  for (const [cell,...peers] of requests) {
    int(cell); int(peers.length);
    if (peers.length) {
      for (const peer of peers) {
        num(cap[peer]);
        dense(a.profitRing.subarray(peer*R,peer*R+R-1));
      }
      continue;
    }
    const s=Math.floor(cell/T), r=levelRecipe(w,tables,tables.buildings.rows[cell%T].id,s);
    const price=x=>x.kind==='good'?w.markets.pe[s*G+x.idx]:(w.services?.pe?.[s*K+x.idx]??1);
    int(r.outputs.length);
    for (const x of r.outputs) {
      num(x.perCap); num(x.item.kind==='good'?(w.mods?.output?.[s*G+x.item.idx]??1):1);
      num(r.yieldApplies?yieldAt(tables,s):1); num(price(x.item));
    }
    int(r.inputs.length+r.runGoods.length+r.staff.length);
    for (const x of r.inputs) {num(x.perCap);num(price(x.item));}
    for (const x of r.runGoods) {num(x.perCap);num(price(x.item));}
    for (const x of r.staff) {num(x.perCap);num(wageWeek(w,tables,s,x.prof));}
  }
  return {mode:'fresh',data:out.data()};
}

export function* recordProfits(ctx) {
  const {world:w}=ctx, a=w.invest, packet=profits(ctx);
  const {N,T,S,G,K,trade,history,month,cp}=packet;
  const result=yield {phase:'returns',packet};
  const {int,num,dense,sparse,done}=reader(result);
  if (!history) {
    a.stRev=new Float64Array(N*T); a.stMade=new Float64Array(N*T); a.stSeen=new Uint8Array(N*T);
  }
  if (!trade) for (const k of ['buyAcc','makeAcc','buyLast','makeLast']) a[k]=new Float64Array(S*(G+K));
  sparse(a.stRev); sparse(a.stMade); dense(a.stSeen);
  dense(a.avgPrice);
  if (cp) {
    if (!packet.avg) a.avgCon=new Float64Array(S);
    dense(a.avgCon);
  }
  a.weeks=int();
  if (!month) {
    sparse(a.profitCell); dense(a.natProfit);
    sparse(a.fillAcc); sparse(a.supplyAcc); sparse(a.buyAcc); sparse(a.makeAcc);
    done(); return;
  }
  sparse(a.buyLast); sparse(a.makeLast);
  a.buyAcc.fill(0); a.makeAcc.fill(0);
  if (!packet.last) a.capLast=new Float64Array(S*T);
  sparse(a.capLast);
  const R=INVEST.RING;
  for (let c=0;c<S*T;c++) {
    const o=c*R;
    a.profitRing.copyWithin(o,o+1,o+R);
    if (a.capLast[c]>0) a.profitRing[o+R-1]=num();
  }
  a.profitCell.fill(0);
  if (result.fresh?.length) {
    const next=reader(yield {phase:'returns',packet:fresh(ctx,result.fresh,a.capLast)});
    for (const [cell] of result.fresh) next.dense(a.profitRing.subarray(cell*R,cell*R+R-1));
    next.done();
  }
  const pr=w.banks?.profitRing;
  for (let n=0;n<N;n++) {
    const p=num();
    if (!pr) continue;
    const size=pr.length/N, o=n*size;
    pr.copyWithin(o,o+1,o+size);
    pr[o+size-1]=p;
  }
  a.natProfit.fill(0);
  dense(a.fillLast); a.priceLast.set(w.markets.price); a.fillAcc.fill(0);
  sparse(a.supplyMonth); a.supplyAcc.fill(0);
  done();
}

function yieldAt(tables,s) {
  const row=tables.states.rows[s];
  return row.farmYield??row.fertility??1;
}

export function* updatePipeline({world:w,tables}) {
  const {nGoods:G}=w.dims, a=w.invest, out=buffer(), {int,num}=out;
  const targets=new Set(), siteRecipe=recipeMemo(w,tables).site;
  function output(s,r,size,scale) {
    const product=r.outputs[0];
    if (product?.item.kind!=='good') return;
    const cell=s*G+product.item.idx;
    if (scale==null) targets.add(cell);
    else if (!targets.has(cell)) return;
    int(cell); num(size); num(scale??1); num(product.perCap);
    num(w.mods?.output?.[cell]??1); num(r.yieldApplies?yieldAt(tables,s):1);
  }
  for (const site of w.sites) if (!site.done && !site.abandoned && !site.retool)
    output(site.state,siteRecipe(site),site.size,null);
  int(-1);
  if (targets.size) for (const b of w.buildings) if (!b.closed && b.capacity>0)
    output(b.state,recipeOf(tables,b),openCap(b),eosMult(w,tables,b));
  int(-1);
  for (const site of w.sites) if (!site.done && !site.abandoned) for (const id of Object.keys(site.mat)) {
    const g=tables.goods.index.get(id);
    if (g===undefined) continue;
    int(site.owner*G+g); num(site.mat[id]); num(site.got[id]); num(site.skip?.[id]??0);
  }
  const result=yield {phase:'returns',packet:{mode:'pipeline',data:out.data()}};
  const read=reader(result);
  a.pipeline.fill(0); a.coming.fill(0); a.owed.fill(0);
  for (let c=read.int();c>=0;c=read.int()) {a.pipeline[c]=read.num();a.coming[c]=read.num();}
  for (let i=read.int();i>=0;i=read.int()) a.owed[i]=read.num();
  read.done();
}
