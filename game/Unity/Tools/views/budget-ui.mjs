import {buildSnapshot,staticOf,monthOf} from '../worker/snapshot.js';
import {answerDetail} from '../worker/detail.js';
import {TAX_NAMES,TAX_LEGITIMACY} from '../core/politics/loyalty.js';
import {RATE,BAND_IDS,DUTY_GOODS} from '../core/fiscal/consts.js';
import {outlook,stateBooks,collectionText,LINES,lineEffect,HOLD_WORDS} from './budget-model.js';
import {debt} from './debt.mjs';

export function budgetUI(sim,n) {
  const stat=staticOf(sim), snap=buildSnapshot(sim,{me:n,compactRoutes:true}), a=snap.arrays;
  const model={stat,ids:stat.ids,me:n,has:key=>a[key]!=null,v:(key,i)=>a[key]?.[i],
    row:(key,i,width)=>a[key]?.slice(i*width,(i+1)*width),
    sName:s=>sim.tables.states.rows[s].name??stat.ids.states[s]};
  const states=stateBooks(model);
  for(const r of states?.rows??[])r.note=collectionText(r);
  const pressure=a.taxPressure?.[n],month=monthOf(sim,n);
  const types=(month.invest.types??[]).map(x=>({...x,reason:HOLD_WORDS[x.hold]??x.hold}));
  const coming=stat.ids.goods.map((id,i)=>({id,value:a.nComing?.[n*stat.ids.goods.length+i]}))
    .filter(x=>Number.isFinite(x.value)&&x.value!==0)
    .sort((x,y)=>(y.value===-1?1e9:y.value)-(x.value===-1?1e9:x.value));
  const spending=model.row('spendWeek',n,LINES.length)?.reduce((x,y)=>x+y,0);
  const forecast=outlook(a.treasury[n],a.revenueYear[n]/52-spending,snap.week,snap.date?.year);
  return {states,forecast,coming,pressure:TAX_NAMES[pressure],effect:TAX_LEGITIMACY[pressure],legitimacy:a.legitimacy?.[n],
    mint:a.mintWeek?.[n]??0,levy:a.levyWeek?.[n]??0,levies:answerDetail({sim,me:n},{what:'levies'}),
    lines:LINES.map(([key,label],i)=>({key,label,effect:lineEffect(key,a.spendLevel?.[n*LINES.length+i]).text})),
    bands:BAND_IDS.map((band,i)=>({band,min:RATE.BAND_MIN[i],max:RATE.BAND_MAX[i]})),
    duties:DUTY_GOODS.map(good=>({good,min:RATE.DUTY_MIN,max:RATE.DUTY_MAX})),
    finance:debt(sim,n),pool:a.ownersCash?.[n],held:month.invest.held[n]??null,types,
    sites:month.sites.filter(s=>s.nation===n).sort((a,b)=>b.frac-a.frac||a.id-b.id)};
}
