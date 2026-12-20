// Packaged next to Runtime/core. The view reads cash and policy without executing orders.
import { limitOf, inSpell, premiumOf, bondRate, loanRateMult, BOND, mustDefault } from '../core/finance/bonds.js';
import { bankRateOf, reservesValue, loanRate, lendingRoom, lendBook, RATIOS, PHASE_IDS } from '../core/finance/banks.js';
import { tools, CB, MANUAL, capitalRatio } from '../core/finance/centralbank.js';
import { STANDARD, BANKING } from '../core/finance/consts.js';
import { FISCAL } from '../core/fiscal/consts.js';

export function debt(sim, n) {
  const {world:w, tables:t} = sim;
  const {nations:N, central:c, banks:b, credit:cr, fiscal:f} = w;
  if (!w.fin || !c || !cr || !N.debt) return null;
  const nation = t.nations.rows[n].id;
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
  for (const x of cr.bonds ?? []) {
    const own = x.issuer === n;
    if (!(x.face > 0) || !(own || (x.holderType === 'bank' && x.holder === n))) continue;
    if (own && w.week-x.start < 52 && x.purpose !== 'start') {
      raised += x.face;
      if (x.holderType === 'owners') diverted += x.face;
    }
    bonds.push({own, issuer:name(x.issuer), holder:x.holderType === 'bank' ? 'Banks of '+name(x.holder) : x.holderType,
      kind:x.kind, face:x.face, rate:x.rate, purpose:x.purpose, start:x.start,
      remaining:x.kind==='perpetual' || !Number.isFinite(x.term) ? null : Math.max(0,x.start+x.term-w.week)});
  }
  const gold = N.standard[n]===STANDARD.GOLD;
  const pending = (sim.inbox ?? []).filter(x=>x.nation===nation && x.src!=='ai');
  const commands = ['issue_bond','set_repay','repay_now','setBankRate','setLendingLimit','crisisCard',
    'setForeignLimit','capitalControls','suspendGold'];
  return {
    debt:N.debt[n], output:N.outputYear[n], revenue:N.revenueYear[n], service:N.serviceYear[n],
    breach:mustDefault({serviceYear:N.serviceYear[n],revenueYear:N.revenueYear[n]}),
    serviceThreshold:BOND.DEFAULT_SERVICE,spell,spellWeek:N.spellWeek?.[n],limit:Number.isFinite(limit)?limit:null,
    rate:bondRate(bank,premium.total,loanRateMult(w,n)),premium, raised,diverted,bonds,
    fiscal:f ? {pace:f.pace[n],maximum:FISCAL.PACE_MAX,kinds:FISCAL.BOND_KINDS,keep:f.keep[n],
      repay:f.repayOrder[n],issues:f.issueOrders.filter(x=>x.nation===n).reduce((v,x)=>v+x.face,0)} : null,
    credit:{...book,room:room(capitalRatio(w,t,n)), phase:PHASE_IDS[b.phase[n]], panic:!!b.panic[n],
      rate:bank,loan:loanRate(bank,book.conf), rateTarget:c.rateTarget[n],factor:c.limitFactor[n],gold:c.gold[n],
      lent:c.lent[n],manualRate:!!(c.manual[n]&MANUAL.RATE),manualLimit:!!(c.manual[n]&MANUAL.LIMIT),
      policy,rates,limits,card:c.card[n],canBail:N.banking[n]>=BANKING.CHARTERED,
      standard:['Silver','Bimetallic','Gold','Paper'][N.standard[n]],canSuspend:gold,
      foreignLimit:cr.foreignLimit[n],controls:!!cr.controls[n],par:N.par[n]},
    pending:pending.filter(x=>commands.includes(x.kind)).map(x=>x.kind)
  };
}
