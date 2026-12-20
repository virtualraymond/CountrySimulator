import { TAX, N_TAX, N_TAX_SLOTS, N_BAND, N_LINE, LINE, LINE_IDS, RATE, TAX_IDS, DUTY_GOODS } from '../core/fiscal/consts.js';
import { quarterOf, taxOpen } from '../core/fiscal/taxes.js';
import { capOf } from '../core/fiscal/budget.js';
import { ensureLevies } from '../core/fiscal/levies.js';
import { NG, TAX_STANCE, NLG, L, LG_IDS } from '../core/politics/consts.js';
import { retryWeek, campaignOpen } from '../core/politics/laws.js';
import { bureauOf, INSTITUTIONS, levelCost } from '../core/politics/bureaucracy.js';
import { defaultLevel, levelAt, levelLock, lawCap, subventionPart, TARIFF_LAW_IDS, TARIFF_LEVELS } from '../core/trade/tariffs.js';
import * as people from '../core/people.js';
import { tradeYear } from '../core/ai/trade.js';
import { issue } from '../core/ai/util.js';
import { aiReason } from '../core/ai/reasons.js';

const row=(a,n,size)=>Array.from(a.subarray(n*size,(n+1)*size));
function taxInputs(w,n) {
  const a=w.ai,F=w.fiscal;
  return {week:w.week,on:row(F.on,n,N_TAX),rate:row(F.rate,n,N_TAX),upper:F.band[n*N_BAND+2],
    total:row(F.revTotal,n,N_TAX_SLOTS),base:row(a.taxBaseE,n,N_TAX),ok:row(a.taxBaseOk,n,N_TAX),
    other:a.otherE[n],otherOk:a.otherOk[n]};
}

export function* trackBudget({world:w,date},n) {
  const a=w.ai,N=w.dims.nNations;
  if (a.taxBaseE?.length!==N*N_TAX) {
    a.taxBaseE=new Float64Array(N*N_TAX);
    a.taxBaseOk=new Uint8Array(N*N_TAX);
    a.otherE=new Float64Array(N);
    a.otherOk=new Uint8Array(N);
    a.taxSeen=new Float64Array(N*N_TAX_SLOTS);
    a.taxSeenWeek=new Int32Array(N).fill(-1);
  }
  if (!date?.monthEnd) return;
  const packet={...taxInputs(w,n),track:true,last:a.taxSeenWeek[n],seen:row(a.taxSeen,n,N_TAX_SLOTS)};
  const r=yield {phase:'budgetDesk',packet};
  a.taxBaseE.set(r.base,n*N_TAX);
  a.taxBaseOk.set(r.ok,n*N_TAX);
  a.otherE[n]=r.other;
  a.otherOk[n]=r.otherOk;
  a.taxSeen.set(packet.total,n*N_TAX_SLOTS);
  a.taxSeenWeek[n]=w.week;
}

// Only consult the live registries when an order reaches that fallback.
// Some readers initialize fields on older saves.
function lookup(key,ctx,n) {
  const {world:w,tables}=ctx,F=w.fiscal;
  switch (key) {
    case 'bureau': {
      const {used,produced}=bureauOf(w,tables,n);
      const rows=[];
      for (const inst of INSTITUTIONS) {
        if (!inst.range || !inst.cmd) continue;
        const [lo,hi]=inst.range(w,n,tables);
        rows.push({lo,hi,level:inst.level(w,n),cost:levelCost(w,tables,n,inst.id),
          cmd:inst.cmd,id:inst.id,score:inst.score??10,enabled:!!ctx.handlers?.[inst.cmd] && typeof ctx.issue==='function'});
      }
      return {used,produced,rows};
    }
    case 'duties': {
      const rows=[];
      if (F.on[n*N_TAX+TAX.DUTY] && taxOpen(w,tables,n,TAX.DUTY)) for (const id of DUTY_GOODS) {
        const g=tables.goods.index.get(id);
        if (g!==undefined) rows.push({id,g,rate:F.duty[n*w.dims.nGoods+g]});
      }
      return rows;
    }
    case 'licences': return ensureLevies(w).nudges.filter(x=>x.nation===n && x.kind==='licence').map(x=>x.id);
    case 'campaignGate': {
      const step=w.politics.law[n*NLG+L.TARIFF]-1;
      return step>=0 && retryWeek(w,tables,n,L.TARIFF,step)<=w.week+1 && campaignOpen(ctx,people,n,L.TARIFF,step).ok;
    }
    case 'subsidies': {
      const rows=[],law=w.nations.tariffLevel?.[n]??0;
      for (let g=0;g<w.dims.nGoods;g++) for (const dir of ['export','import']) {
        const lv=levelAt(w,dir,n,g);
        if (lv>=0 || levelLock(w,dir,n,g).locked) continue;
        rows.push({good:tables.goods.rows[g].id,dir,level:defaultLevel(w,n,dir),
          part:subventionPart(lv,lawCap(law,dir==='export'?'expS':'impS')),
          trade:tradeYear(w,n,g,dir==='export'?'out':'in')});
      }
      return rows;
    }
    case 'adopt': {
      const collect=[];
      for (let s=0;s<w.states.nation.length;s++) if (w.states.nation[s]===n) collect.push(F.collect[s]);
      return {collect,profit:taxOpen(w,tables,n,TAX.PROFIT),income:taxOpen(w,tables,n,TAX.INCOME)};
    }
    default: throw Error('Unknown budget observation '+key);
  }
}

export function* budgetOrders(ctx,n,d,band,lend=true,direct=false,noTariff=false) {
  const {world:w}=ctx,a=w.ai,F=w.fiscal,P=w.politics,N=w.nations;
  const commands=['set_tax','set_tax_on','set_duty','set_spending','repay_now','nudge','setTariff','startCampaign','setTariffLevel'];
  const packet={...taxInputs(w,n),...band,lag:d.lag,
    commands:commands.filter(k=>ctx.handlers?.[k] && typeof ctx.issue==='function'),
    debt:N.debt?.[n]??0,output:N.outputYear?.[n]??0,revenue:N.revenueYear?.[n]??0,
    clout:P?.clout?row(P.clout,n,NG):Array(NG).fill(1/NG),stance:TAX_STANCE,
    minimum:RATE.MIN,aiMin:RATE.AI_MIN,maximum:RATE.MAX,upperMin:RATE.BAND_MIN[2],upperMax:RATE.BAND_MAX[2],
    dutyMin:RATE.DUTY_MIN,taxIds:TAX_IDS,lastQ:row(F.lastQ,n,N_TAX),quarter:quarterOf(w,w.week+1),
    lastStep:a.lastStep[n],lastTax:a.lastTax[n],lastNote:a.lastGuaranteeNote[n],
    surplus:a.surplusWeeks[n],short:a.shortWeeks[n],campaign:!!P?.campaign?.[n],
    cap:capOf(w,n),forced:!!F.forced[n],lineIds:LINE_IDS,level:row(F.level,n,N_LINE),need:row(F.need,n,N_LINE),
    direct:direct || !P?.law,noTariff,member:w.diplo?.union?.[n]>=0 && w.diplo.union[n]!==n,
    tariff:N.tariffLevel?.[n]??0,law:P?.law?.[n*NLG+L.TARIFF],lawGroup:LG_IDS[L.TARIFF],
    levels:TARIFF_LEVELS,tariffs:TARIFF_LAW_IDS};
  // Lend was retired in the browser. Keep its positional option for existing callers.
  for (;;) {
    const result=yield {phase:'budgetDesk',packet};
    if (result.need) { packet[result.need]=lookup(result.need,ctx,n); continue; }
    for (const e of result.effects) {
      if (e.cmd && !issue(ctx,n,e.cmd,e.args)) throw Error('Budget handler changed: '+e.cmd);
      if (e.tax) a.lastTax[n]=w.week;
      if (e.note) a.lastGuaranteeNote[n]=w.week;
      if (e.act) aiReason(ctx,n,'treasury',e.act,{target:e.target,amount:e.amount,because:e.because});
      if (e.step) a.lastStep[n]=w.week;
      if (e.reset) a.surplusWeeks[n]=0;
    }
    return;
  }
}
