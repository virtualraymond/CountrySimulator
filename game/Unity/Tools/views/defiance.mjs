import '../core/politics/events.js';
import { openCard } from '../core/events/cards.js';
import { G, NG, LG, GR, L } from '../core/politics/consts.js';
import { clsOf, addUnrest, openWindow } from '../core/politics/laws.js';

export function* defiance(ctx,pin,n,g) {
  const {world:w,tables}=ctx,p=w.politics,k=n*NG+g;
  const packet={n,g,week:w.week,cool:p.defiantCool[k],refuse:p.bondRefuseUntil[n]};
  // A suppressed action must not even create the saved politics RNG stream.
  if(w.week>=packet.cool&&g===LG) {
    packet.rng=Array.from(ctx.rng.stream('politics').s);
    packet.states=[];
    for(let s=0;s<pin.nS;s++) if(w.states.nation[s]===n)
      packet.states.push([s,...pin.heads.subarray(s*pin.nP,(s+1)*pin.nP)]);
    packet.strikes=p.strikes.filter(x=>w.states.nation[x.state]===n).map(x=>[x.state,x.until]);
    packet.general=p.cool.filter(x=>x.code==='L03'&&x.nation===n).map(x=>[x.state,x.until]);
  }
  if(w.week>=packet.cool&&g===GR) {
    const rows=[];
    for(const b of w.buildings) {
      if(w.states.nation[b.state]!==n||!(b.acct?.made>0)) continue;
      const row=tables.buildings?.rows[tables.buildings.index.get(b.type)];
      const good=row?tables.goods.index.get(row.output):undefined;
      if(good!==undefined) rows.push(b.state,clsOf(tables,b),b.acct.made,w.markets.price[b.state*w.dims.nGoods+good]);
    }
    packet.output=Buffer.from(Float64Array.from(rows).buffer).toString('base64');
  }
  const r=yield {phase:'defiance',packet};
  if(!r.cool) return;
  p.defiantCool[k]=r.cool;
  const nation=tables.nations.rows[n]?.id??n;
  const reason=(act,amount,because=[])=>ctx.reason({kind:'event',actor:{type:'nation',id:nation},act,amount,because});
  reason('defiant',g,[{factor:'group',value:G[g]}]);
  if(r.boycott) p.boycott[n]=1;
  if(r.refuse!=null) p.bondRefuseUntil[n]=r.refuse;
  for(const mod of r.mods) p.mods.push(mod);
  if(r.rng) {
    ctx.rng.stream('politics').s.set(r.rng);
    for(const strike of r.strikes) p.strikes.push(strike);
    if(r.general) {
      p.cool.push(r.general);
      openWindow(p,n,L.COMBINATION,w.week);
      openWindow(p,n,L.WORKING_HOURS,w.week);
      ctx.alert({kind:'general-strike',nation});
      reason('L03',r.count);
      openCard(ctx,{event:'L03',nation:n,unit:n,kind:'situation'});
    }
  }
  if(r.farms) for(const s of r.farms) addUnrest(p,s,r.unrest);
  if(r.petition) openCard(ctx,{event:'P5_PETITION',nation:n,unit:n});
}
