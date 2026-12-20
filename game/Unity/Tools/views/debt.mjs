// Packaged next to Runtime/core. The view reads cash and policy without executing orders.
import { limitOf, inSpell, premiumOf, bondRate, loanRateMult, BOND, mustDefault } from '../core/finance/bonds.js';
import { bankRateOf, reservesValue, loanRate, lendingRoom, lendBook, RATIOS, PHASE_IDS } from '../core/finance/banks.js';
import { tools, CB, MANUAL, capitalRatio } from '../core/finance/centralbank.js';
import { STANDARD, BANKING } from '../core/finance/consts.js';
import { FISCAL, LINE, N_LINE, N_TAX_SLOTS } from '../core/fiscal/consts.js';

import { dateOf } from '../core/state.js';
import { priceLevel, serviceGoods } from '../core/stats/gdp.js';
import { lendGrowth } from '../core/finance/centralbank.js';
import { healthOf } from '../worker/snapshot.js';
import { PREVIEWS, EXPLAIN as MONEY } from '../worker/explain/money.js';
import { EXPLAIN } from '../worker/explain/trade.js';

// Chrome refreshes the bond book and bank health monthly, the cycle weekly.
// These observations only live as long as the open campaign.
const records = new WeakMap();
const bankEvents = new WeakMap();
export function recordBankEvents(sim,reasons) {
  const prior=bankEvents.get(sim)??{pins:[],failures:[]};
  for(const r of reasons??[]) {
    if(r.kind!=='bank') continue;
    const actor=r.actor?.id;
    const index=typeof actor==='number'?actor:sim.tables.nations.index.get(actor);
    if(r.act==='panic'||r.act==='crisis')prior.pins.push({index,week:r.week,kind:r.act});
    if(r.act==='fail')prior.failures.push({index,week:r.week,
      cut:r.because?.find(x=>x.factor==='cut_share')?.value});
  }
  prior.pins=prior.pins.filter(x=>x.week>=sim.world.week-52);
  prior.failures=prior.failures.slice(-200);
  bankEvents.set(sim,prior);
}
export function recordCredit(sim) {
  const {world:w,tables:t} = sim;
  if (!w.fin || !w.banks || !w.credit) return;
  const r = records.get(sim) ?? { weeks:[] };
  if (r.weeks.at(-1)?.week === w.week) return;
  if (!r.bonds || dateOf(w.week-1,w.startYear).monthEnd) {
    r.bonds = (w.credit.bonds ?? []).map(x=>({...x}));
    r.banks = t.nations.rows.map((_,i)=>healthOf(w,i));
  }
  const svc = serviceGoods(t);
  r.weeks.push({week:w.week,
    ratio:Float32Array.from(w.nations.debt,(value,n)=>w.nations.outputYear[n]>0?value/w.nations.outputYear[n]:NaN),
    tax:Float32Array.from(w.flows.taxWeek??[]),
    interest:Float32Array.from(t.nations.rows,(_,n)=>w.flows.spendWeek?.[n*N_LINE+LINE.INTEREST]),
    conf:Float32Array.from(w.banks.conf),
    metal:Float32Array.from(t.nations.rows,(_,i)=>reservesValue(w,i)),
    prices:Float32Array.from(t.nations.rows,(_,i)=>priceLevel(w,t,i,svc))});
  if (r.weeks.length>1000) r.weeks.shift();
  records.set(sim,r);
}

export function debt(sim, n, amount) {
  const {world:w, tables:t} = sim;
  const {nations:N, central:c, banks:b, credit:cr, fiscal:f} = w;
  if (!w.fin || !c || !cr || !N.debt) return null;
  const nation = t.nations.rows[n].id;
  if (amount !== undefined) {
    if (!(amount>=1 && Number.isFinite(amount))) throw Error('Invalid bond amount');
    return PREVIEWS.bondIssue({sim},{nation,amount});
  }
  const record = records.get(sim);
  const observations = record?.weeks ?? [];
  const year=observations.slice(-52);
  function growth(get) {
    if(year.length<26)return null;
    const sum=rows=>rows.reduce((total,row)=>total+(get(row)||0),0);
    const start=sum(year.slice(0,13));
    return start>0?sum(year.slice(-13))/start-1:null;
  }
  const taxGrowth=growth(row=>row.tax.subarray(n*N_TAX_SLOTS,(n+1)*N_TAX_SLOTS).reduce((a,b)=>a+(b||0),0));
  const interestGrowth=growth(row=>row.interest[n]);
  const oldRatio=year.length>=4?year.find(row=>Number.isFinite(row.ratio[n]))?.ratio[n]:null;
  const standard = i=>['Silver','Bimetallic','Gold','Paper'][N.standard[i]];
  const banks = [], exchange = [], neighbours = [];
  const events = bankEvents.get(sim);
  const failures = new Map(events?.failures.map(x=>[x.index,x]));
  const cards={};
  if(b.panic[n] && !c.card[n])for(const card of ['lend','bailout','fail','suspend_gold'])
    cards[card]=MONEY.crisis({sim},[nation,card],'crisis:'+nation+':'+card).lines;
  t.nations.rows.forEach(({id,name,playable},i)=>{
    if (playable===false) return;
    const strain=Math.max(0,b.strainUntil[i]-w.week),freeze=Math.max(0,b.freezeUntil[i]-w.week);
    const health = record?.banks[i] ?? healthOf(w,i);
    banks.push({id,last:failures.get(i),nation:name??id,health:health.health,cracks:health.cracks,ratio:health.capitalRatio,
      deposits:b.deposits[i],loans:b.loans[i],capital:b.capital[i],conf:b.conf[i],phase:PHASE_IDS[b.phase[i]],
      failures:b.failures[i],strain,freeze,timers:Math.max(strain,freeze)});
    if(i!==n){
      if(t.nations.rows[i].capital!=null && N.outputYear[i]>0)neighbours.push({id,name:name??id,
        size:N.outputYear[i]*(N.par[i]>0?N.par[i]:1),phase:PHASE_IDS[b.phase[i]],conf:b.conf[i],
        panic:!!b.panic[i],rate:bankRateOf(w,i),strain});
      const fx=EXPLAIN.fx({sim},[nation,id],'fx:'+nation+':'+id);
      exchange.push({nation:name??id,standard:standard(i),rate:fx.value,parts:fx.lines,id:fx.id});
    }
  });
  const premium = premiumOf(w,n);
  const bank = bankRateOf(w,n);
  const limit = limitOf(w,n);
  const spell = inSpell(w,n);
  const policy = tools(w,t,n);
  const ratios = RATIOS[N.banking[n]];
  const book = { reserves:reservesValue(w,n), deposits:b.deposits[n], capital:b.capital[n],
    loans:lendBook(b,n), reserveRatio:ratios?.reserve, conf:b.conf[n] };
  const room = capital => lendingRoom({...book,capitalRatio:capital});
  const range = (lo,hi,step,fn) => Array.from({length:1+Math.round((hi-lo)/step)},(_,i)=>fn(+(lo+i*step).toFixed(8)));
  const rates = range(CB.RATE_MIN,CB.RATE_MAX,CB.RATE_STEP,rate=>({
    rate, loan:loanRate(rate,book.conf), weeks:Math.ceil(Math.abs(rate-bank)/CB.RATE_STEP-1e-9)*CB.RATE_EVERY
  }));
  const limits = range(CB.LIMIT_MIN,CB.LIMIT_MAX,.05,factor=>({
    factor,room:room((ratios?.capital ?? .08)*factor)
  }));
  const name = i => t.nations.rows[i]?.name ?? t.nations.rows[i]?.id;
  const bonds = [];
  let raised = 0, diverted = 0;
  for (const x of record?.bonds ?? cr.bonds ?? []) {
    const own = x.issuer === n;
    if (!(x.face > 0) || !(own || (x.holderType === 'bank' && x.holder === n))) continue;
    if (own && w.week-x.start < 52 && x.purpose !== 'start') {
      raised += x.face;
      if (x.holderType === 'owners') diverted += x.face;
    }
    bonds.push({own,id:x.id,term:x.term,holderType:x.holderType, issuer:name(x.issuer), holder:x.holderType === 'bank' ? 'Banks of '+name(x.holder) : x.holderType,
      kind:x.kind, face:x.face, rate:x.rate, purpose:x.purpose, start:x.start,
      remaining:x.kind==='perpetual' || !Number.isFinite(x.term) ? null : Math.max(0,x.start+x.term-w.week)});
  }
  const gold = N.standard[n]===STANDARD.GOLD;
  const pending = (sim.inbox ?? []).filter(x=>x.nation===nation && x.src!=='ai');
  const commands = ['issue_bond','set_repay','repay_now','setBankRate','setLendingLimit','crisisCard',
    'setForeignLimit','capitalControls','suspendGold'];
  return {
    date:dateOf(w.week,w.startYear),banks,exchange,
    taxGrowth,interestGrowth,oldRatio,displayRate:bank+N.premium[n],cards,neighbours:neighbours.sort((a,b)=>b.size-a.size).slice(0,5),
    pins:events?.pins.filter(p=>p.kind==='crisis'||p.index===n)??[],
    cycle:observations.slice(-52).map(x=>x.conf[n]),
    prices:observations.map(x=>x.prices[n]),metal:observations.slice(-14).map(x=>x.metal[n]),
    debt:N.debt[n], output:N.outputYear[n], revenue:N.revenueYear[n], service:N.serviceYear[n],
    breach:mustDefault({serviceYear:N.serviceYear[n],revenueYear:N.revenueYear[n]}),
    serviceThreshold:BOND.DEFAULT_SERVICE,spell,spellWeek:N.spellWeek?.[n],limit:Number.isFinite(limit)?limit:null,
    rate:bondRate(bank,premium.total,loanRateMult(w,n)),premium, raised,diverted,bonds,
    fiscal:f ? {pace:f.pace[n],maximum:FISCAL.PACE_MAX,kinds:FISCAL.BOND_KINDS,keep:f.keep[n],
      repay:f.repayOrder[n],issues:f.issueOrders.filter(x=>x.nation===n).reduce((v,x)=>v+x.face,0)} : null,
    credit:{...book,rule:c.rateRule?.[n],target:b.confTarget[n],growth:lendGrowth(w,n),strain:Math.max(0,b.strainUntil[n]-w.week),continent:w.continent?.rate,crises:w.continent?.crisis?.count??0,price:priceLevel(w,t,n),goldNet:N.goldNet?.[n],hoard:b.hoard[n],claims:b.foreign[n],room:room(capitalRatio(w,t,n)), phase:PHASE_IDS[b.phase[n]], panic:!!b.panic[n],
      rate:bank,loan:loanRate(bank,book.conf), rateTarget:c.rateTarget[n],factor:c.limitFactor[n],gold:c.gold[n],
      lent:c.lent[n],manualRate:!!(c.manual[n]&MANUAL.RATE),manualLimit:!!(c.manual[n]&MANUAL.LIMIT),
      policy,rates,limits,card:c.card[n],canBail:N.banking[n]>=BANKING.CHARTERED,
      standard:standard(n),canSuspend:gold,
      foreignLimit:cr.foreignLimit[n],controls:!!cr.controls[n],par:N.par[n]},
    pending:pending.filter(x=>commands.includes(x.kind)).map(x=>x.kind)
  };
}
