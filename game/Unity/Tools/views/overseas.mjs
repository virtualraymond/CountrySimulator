// A region trades at most one side of each good. Only that side's
// history can affect supply, the seller yardstick and this week's prices.
export function overseasInputs({world:w,rng}) {
  const o=w.continent.overseas, regions=o.purse.length, n=regions*w.dims.nGoods;
  const cycle=!!o.cycleOn, initial=o.normal0?.length===n?o.normal0:o.normal;
  const state=cycle?rng.getState():null;
  let active=0;
  for (const side of o.side) if (side) active++;
  const bytes=Buffer.allocUnsafe(regions*16+n*(cycle?9:1)+active*(50+52*8));
  let p=0;
  const num=x=>{p=bytes.writeDoubleLE(x,p);};
  for (let r=0;r<regions;r++) {num(o.purse[r]);num(o.normalPurse[r]);}
  for (let i=0;i<n;i++) {
    const side=o.side[i];
    p=bytes.writeInt8(side,p);
    if (cycle || side) num(o.cycle[i]);
    if (!side) continue;
    num(o.ref[i]); num(o.price[i]); num(o.normal[i]);
    if (side<0) {num(initial[i]);num(o.pool[i]);}
    bytes[p++]=o.status[i];
    const history=side<0?o.bought:o.shipped;
    const start=i*52, first=history[start];
    let k=1;
    while (k<52 && history[start+k]===first) k++;
    bytes[p++]=k;
    num(first);
    for (;k<52;k++)num(history[start+k]);
  }
  const bu=w.continent.bullion;
  return {week:w.week,regions,goods:w.dims.nGoods,cycle,
    gold:bu?.goldStock??0,startGold:bu?.goldStock0??0,
    seed:state?.seed,stream:state?.streams.overseas,data:bytes.toString('base64',0,p)};
}

export function applyOverseas({world:w,rng,reason},result) {
  const o=w.continent.overseas, n=o.side.length, bytes=Buffer.from(result.data,'base64');
  let p=0;
  const num=()=>{const x=bytes.readDoubleLE(p);p+=8;return x;};
  for (const key of ['wkRefill','wkBought','wkSent','wkSold','wkSpoil'])o[key].fill(0);
  if (o.normal0?.length!==n) o.normal0=Float64Array.from(o.normal);
  for (let r=0;r<o.purse.length;r++)o.purse[r]=num();
  for (let i=0;i<n;i++) {
    o.shipped[i*52+result.head]=0;
    o.bought[i*52+result.head]=0;
    if (o.cycleOn) o.cycle[i]=num();
    if (!o.side[i]) continue;
    o.price[i]=num();
    o.status[i]=bytes[p++];
    if (o.side[i]<0) {
      o.normal[i]=num();
      o.pool[i]=num();
      o.wkRefill[i]=num();
    }
  }
  if (p!==bytes.length) throw Error('Overseas packet length mismatch');
  if (result.stream) rng._set('overseas',result.stream);
  for (const r of result.reasons)reason(r);
}
