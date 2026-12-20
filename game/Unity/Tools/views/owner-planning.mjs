import { HOLDER } from '../core/money.js';

export function* poolIncome(w) {
  const inv=w.invest, count=w.nations?.ownersCash?.length??0;
  if(!inv||!count||!w.flows?.payoutBase)return;
  const fresh=inv.poolIn?.length!==count;
  const rows=Array.from({length:count},(_,n)=>[w.flows.payoutBase[n]??0,w.flows.divHH?.[n]??0,
    w.households?.ownTax?.[n]??0,fresh?null:inv.poolIn[n]]);
  const {amounts}=yield {phase:'ownerPlanning',packet:{mode:'pool',rows}};
  if(fresh) inv.poolIn=new Float64Array(count);
  inv.poolIn.set(amounts);
}

export function* compact(ctx) {
  const w=ctx.world, sites=w.sites, loans=(w.credit?.loans??[]).filter(l=>l.bType===HOLDER.SITE);
  const {kept}=yield {phase:'ownerPlanning',packet:{mode:'compact',loans:loans.map(l=>l.bId),
    sites:sites.map(s=>[!!s.done,!!s.abandoned,s.cash])}};
  const map=new Int32Array(sites.length).fill(-1);
  const next=kept.map((old,i)=>{sites[old].id=map[old]=i;return sites[old];});
  if(next.length===sites.length)return;
  for(const loan of loans)loan.bId=map[loan.bId];
  w.sites=next;
  if(ctx.scratch)ctx.scratch.invLoans=null;
}

// Preserve the caller's array, including its non-enumerable forecast book.
export function* rankCandidates(out) {
  if(out.length<2)return;
  const data=Buffer.allocUnsafe(8*out.length);
  for(let i=0;i<out.length;i++)data.writeDoubleLE(out[i].perUnit.ret,i*8);
  const {order}=yield {phase:'ownerPlanning',packet:{mode:'candidates',data:data.toString('base64')}};
  const source=out.slice();
  for(let i=0;i<out.length;i++)out[i]=source[order[i]];
}

export function* rankOwners(queue,rng) {
  if(!queue.length)return;
  const types=new Map(), bytes=Buffer.allocUnsafe(32*queue.length);
  for(let i=0;i<queue.length;i++) {
    const item=queue[i], c=item.c, draw=c?.priority&&item.variation===undefined;
    if(draw&&!types.has(c.type))types.set(c.type,types.size);
    bytes.writeInt32LE(draw?types.get(c.type):-1,i*32);
    bytes.writeInt32LE(c?.state??0,i*32+4);
    bytes.writeDoubleLE(item.ret,i*32+8);
    bytes.writeDoubleLE(c?(c.priority?.score??item.ret):Infinity,i*32+16);
    bytes.writeDoubleLE(item.variation??1,i*32+24);
  }
  const result=yield {phase:'ownerPlanning',packet:{mode:'rank',data:bytes.toString('base64'),rng:rng?Array.from(rng.s):null}};
  if(rng)rng.s.set(result.rng);
  const data=Buffer.from(result.data,'base64'), prior=queue.slice();
  for(let i=0;i<queue.length;i++) {
    const item=queue[i]=prior[data.readInt32LE(i*20)];
    if(item.c)item.variation=data.readDoubleLE(i*20+4);
    item.score=data.readDoubleLE(i*20+12);
  }
}
