import {buildSnapshot,staticOf,monthOf} from '../worker/snapshot.js';
import {answerDetail} from '../worker/detail.js';
import {TAX_NAMES,TAX_LEGITIMACY} from '../core/politics/loyalty.js';
import {RATE,BAND_IDS,DUTY_GOODS} from '../core/fiscal/consts.js';
import {weekBalance} from './weekbal.js';
import {TAX_SLOTS,outlook,stateBooks,collectionText,LINES as sourceLines,lineEffect,HOLD_WORDS} from './budget-model.js';
import {DEMAND_GROWTH} from '../core/finance/consts.js';
import {debt,recordCredit} from './debt.mjs';

// Retain historical slot indices and the original effects and tones.
const LINES=sourceLines.map(row=>row[0]==='licences'?[row[0],'Past patent payments',row[2]]:row);

// Mirrors the worker's Float32 weekly rings. Histories begin afresh on load.
const history=new WeakMap();
export function recordBudget(sim){
  recordCredit(sim);
  const w=sim.world;
  const samples=history.get(sim)??[];
  if(samples.at(-1)?.week===w.week)return;
  samples.push({week:w.week,treasury:Float32Array.from(w.nations.treasury),
    pool:Float32Array.from(w.nations.ownersCash??[]),tax:Float32Array.from(w.flows.taxWeek??[]),
    spend:Float32Array.from(w.flows.spendWeek??[])});
  if(samples.length>52)samples.shift();
  history.set(sim,samples);
}

// Projection of ui/screens/money/budget.js into values and labels, with native actions in BudgetScreen.
function fiscalHistory(sim,n,model,a) {
  const samples=history.get(sim)??[];
  const previous=samples.at(-2),recent=samples.slice(-9);
  const slots=(side,lines)=>lines.map(([key,label],i)=>{
    const index=n*lines.length+i,now=a[side+'Week']?.[index]??0;
    const values=recent.map(r=>r[side][index]);
    const first=values[0],last=values.at(-1);
    return {key,label,side,now,values,first,last,d:last-first};
  });
  const taxes=slots('tax',TAX_SLOTS),spend=slots('spend',LINES);
  const total=lines=>lines.reduce((s,x)=>s+x.now,0);
  function mean(lines){
    if(recent.length<4||recent.at(-4).week!==sim.world.week-3)return null;
    let sum=total(lines);
    for(let i=-4;i<-1;i++)for(const row of lines){
      const v=row.values.at(i);
      if(!Number.isFinite(v))return null;
      sum+=v;
    }
    return sum/4;
  }
  const t=total(taxes),s=total(spend),t4=mean(taxes),s4=mean(spend);
  const balance=(tax,spend)=>weekBalance({tax,spend,levy:a.levyWeek?.[n],mint:a.mintWeek?.[n]}).bal;
  const bal=balance(t,s);
  const arch=sim.tables.nations.rows[n].archetype;
  const factor=sim.tables.archetypes?.rows.find(x=>x.id===arch)?.cashBand;
  const f=Number.isFinite(factor)?factor:1;
  const lo=13*f,hi=26*f,weeks=s>0?a.treasury[n]/s:null;
  const delta=(value,was)=>Number.isFinite(value)&&Number.isFinite(was)?value-was:null;
  const result={lo,hi,weeks,lowCash:lo*(s4??s),highCash:hi*(s4??s),mean4:t4==null||s4==null?null:balance(t4,s4),
    loss:a.treasuryDepositLoss?.[n]??0,balance:bal,treasury:samples.map(x=>x.treasury[n]),
    cashChange:delta(a.treasury[n],previous?.treasury[n]),poolChange:delta(a.ownersCash?.[n],previous?.pool[n])};
  if(!(bal<0))return result;
  const changes=[...taxes,...spend].filter(x=>Math.abs(x.d)>1e-6).sort((x,y)=>Math.abs(y.d)-Math.abs(x.d))
    .slice(0,4).map(({label,side,first,last,d})=>({label,side,first,last,d}));
  const costs=spend.filter(x=>x.now>0).sort((x,y)=>y.now-x.now).slice(0,2).map(x=>({label:x.label,share:x.now/s}));
  const on=model.row('taxOn',n,5),open=model.row('taxOpen',n,5);
  const rates=model.row('taxRate',n,5),unit=model.row('taxUnit',n,5);
  const off=[],atMax=[],suggestions=[];
  let raisable=false;
  for(const [i,max] of [[0,1.5],[1,1],[3,.2]]){
    const {key,label}=taxes[i];
    if(!on?.[i]){if(on&&(!open||open[i]))off.push(label);continue;}
    if(!rates)continue;
    const rate=rates[i];
    if(!(rate<max-1e-9)){atMax.push(label);continue;}
    raisable=true;
    if(!(unit?.[i]>0))continue;
    const step=i===3?.005:.05;
    const to=Math.round(Math.min(max,Math.ceil((rate-bal/unit[i])/step-1e-9)*step)*1e4)/1e4;
    const gain=(to-rate)*unit[i];
    if(to>rate+1e-9)suggestions.push({key,label,to,gain,covers:gain>=-bal-.005});
  }
  result.advice={changes,costs,elapsed:Math.max(0,recent.length-1),off,atMax,raisable,
    cuttable:spend.slice(0,8).some(x=>x.now>0),suggestion:suggestions.sort((a,b)=>b.gain-a.gain)[0]??null};
  return result;
}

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
  const funding=answerDetail({sim,me:n},{what:'buildPlan'});
  const assetRate=Number.isFinite(a.bankRate?.[n])&&Number.isFinite(a.premium?.[n])?a.bankRate[n]+a.premium[n]:null;
  return {assetRate,funding,week:snap.week,growth:DEMAND_GROWTH,hot:a.phase?.[n]===2,
    returnsKnown:Array.isArray(month.invest.types),history:fiscalHistory(sim,n,model,a),states,forecast,coming,pressure:TAX_NAMES[pressure],effect:TAX_LEGITIMACY[pressure],legitimacy:a.legitimacy?.[n],
    mint:a.mintWeek?.[n]??0,levy:a.levyWeek?.[n]??0,levies:answerDetail({sim,me:n},{what:'levies'}),
    lines:LINES.map(([key,label],i)=>{
      const {text,tone}=lineEffect(key,a.spendLevel?.[n*LINES.length+i]);
      return {key,label,effect:text,tone};
    }),
    bands:BAND_IDS.map((band,i)=>({band,min:RATE.BAND_MIN[i],max:RATE.BAND_MAX[i]})),
    duties:DUTY_GOODS.map(good=>({good,min:RATE.DUTY_MIN,max:RATE.DUTY_MAX})),
    finance:debt(sim,n),pool:a.ownersCash?.[n],held:month.invest.held[n]??null,types,
    sites:month.sites.filter(s=>s.nation===n).sort((a,b)=>b.frac-a.frac||a.id-b.id)};
}
