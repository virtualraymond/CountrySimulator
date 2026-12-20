import { initHead, appoint } from '../core/politics/elections.js';
import { NG, NLG, L, LG_IDS } from '../core/politics/consts.js';
import { stance } from '../core/politics/groups.js';
import { lawInfo } from '../core/politics/laws.js';
import { lawOpen } from '../core/research/gates.js';
import { N_TAX, TAX, RATE } from '../core/fiscal/consts.js';

function fiscalInputs(world,n) {
  const f=world.fiscal;
  if (!f?.on) return null;
  const on=t=>f.on[n*N_TAX+t],rate=t=>on(t)?f.rate[n*N_TAX+t]:0;
  const goods=world.dims.nGoods;
  return {head:rate(TAX.HEAD),land:rate(TAX.LAND),profit:rate(TAX.PROFIT),
    income:on(TAX.INCOME)?Array.from(f.band.subarray(n*3,n*3+3)):[],
    duty:on(TAX.DUTY)?Array.from(f.duty.subarray(n*goods,n*goods+goods)):[]};
}

// Year end always rebuilds the researched positions. Keep law names and leader
// identities in the runtime, passing only group indices and numeric positions.
export function* governmentRefresh({world,tables},rebuild=true) {
  const p=world.politics;
  if (!p?.cabinet) return;
  const nations=[],positions=[];
  for (let n=0;n<world.dims.nNations;n++) {
    if (!p.cabinet[n]) continue;
    if (!p.rulers) initHead(p,tables);
    const cached=!rebuild && p.ideology[n],groups=[],ideology=cached?null:[];
    // A single member has no incoherence penalty and needs no cached rows on the wire.
    if (cached && (p.cabinet[n] & (p.cabinet[n]-1))) {
      for (const rows of cached) groups.push({weights:rows.map(r=>r.weight),values:rows.map(r=>r.values)});
    }
    const info=cached?null:lawInfo(tables);
    info?.rowOf.forEach((list,lg)=>{
      const rows=[];
      for (const i of list) if (lawOpen(world,tables,n,info.ids[i])) {
        const row=info.rows[i];
        rows.push({weight:1,group:row.groupName??row.group,name:row.name??info.ids[i],
          values:Array.from({length:NG},(_,g)=>stance(world,tables,n,g,i))});
      }
      if (rows.length) {
        ideology.push(rows);
        groups.push({lg,values:rows.map(r=>r.values)});
      }
    });
    positions.push(ideology);
    const slice=a=>Array.from(a.subarray(n*NG,(n+1)*NG));
    nations.push({n,mask:p.cabinet[n],head:p.headGroup[n],ruling:p.ruling[n],appoint:!p.rulers[n],
      franchise:p.law[n*NLG+L.FRANCHISE],kind:p.governance?.[n]??0,
      clout:slice(p.clout),party:slice(p.party),votes:slice(p.votes),groups,
      confidence:p.confidence?.[n]??1,relief:p.confidenceRelief[n],end:p.reliefEnd[n],
      until:p.impositionUntil[n],tax:p.taxPressure?fiscalInputs(world,n):null});
  }
  if (!nations.length) return;
  const cards=(world.events?.cards??[]).filter(c=>c.event==='L11').map(c=>[c.nation,Array.from(c.unit?.rebels??[])]);
  const {rows,weights}=yield {phase:'governmentRefresh',packet:{week:world.week,nations,cards,
    laws:LG_IDS,headMax:RATE.MAX[TAX.HEAD],bandMax:RATE.BAND_MAX}};
  rows.forEach((r,index)=>{
    const {n,groups}=nations[index];
    p.insurrection[n]=r.rebels;
    if (r.appoint!=null) appoint(world,n,r.appoint);
    if (p.taxPressure) p.taxPressure[n]=r.tax;
    p.reliefNow[n]=r.relief;
    p.impositionBonus[n]=r.bonus;
    const ideology=positions[index];
    if (ideology) {
      ideology.forEach((list,i)=>{for (const row of list) row.weight=weights[groups[i].lg];});
      p.ideology[n]=ideology;
    }
    p.legitimacy[n]=r.score;
  });
}
