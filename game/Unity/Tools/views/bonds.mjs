import { ensureBook, ensureServiceBreach, payHolder, issue, inSpell, atLimit, enterSpell,
  setCarry, defaultOn } from '../core/finance/bonds.js';
import { OP } from '../core/finance/banks.js';
import { privateFrac } from '../core/finance/shares.js';
import { N_TAX_SLOTS, FISCAL } from '../core/fiscal/consts.js';
import { onDefaultTest } from '../core/fiscal/events.js';
import { recordGdp } from '../core/stats/gdp.js';
import { HOOKS } from '../core/hooks.js';

function output(size) {
  const b=Buffer.allocUnsafe(size);
  let pos=0;
  return {
    number:x=>{pos=b.writeDoubleLE(x,pos);},
    integer:x=>{pos=b.writeInt32LE(x,pos);},
    data:()=>b.toString('base64',0,pos)
  };
}

function input(result) {
  const b=Buffer.from(result.data,'base64');
  let pos=0;
  return {
    number:()=>{const x=b.readDoubleLE(pos); pos+=8; return x;},
    integer:()=>{const x=b.readInt32LE(pos); pos+=4; return x;},
    check:()=>{if (pos!==b.length) throw Error('Bond effect size mismatch');}
  };
}

export function bondInputs({world:w}) {
  if (!w.credit?.bonds) return {data:null};
  ensureBook(w);
  const {nNations:count}=w.dims, nat=w.nations, slot=w.week%52, bonds=w.credit.bonds;
  const taxes=w.fiscal && w.flows.taxWeek, slots=taxes ? N_TAX_SLOTS : 0;
  const {integer,number,data}=output(28*w.buildings.length+8*(8+slots)*count+36*bonds.length);
  for (const b of w.buildings) {
    integer(w.states.nation[b.state]);
    number(b.acct?.revenue ?? 0); number(b.acct?.inputs ?? 0);
    number(b.cash>0 && !b.plot && !b.closed ? b.cash*privateFrac(b) : 0);
  }
  for (let n=0;n<count;n++) {
    number(nat.resSum[n]); number(nat.resRing[n*52+slot]);
    number(nat.avgSet[n]); number(nat.revAvg[n]); number(nat.outAvg[n]);
    number(nat.revenueYear[n]); number(nat.outputYear[n]);
    number(taxes ? w.flows.levyWeek?.[n] ?? 0 : nat.tariffWeek?.[n] ?? 0);
    for (let j=0;j<slots;j++) number(taxes[n*slots+j]);
  }
  for (const b of bonds) {
    integer(b.issuer); number(b.face); number(b.rate); number(b.start); number(b.term);
  }
  return {data:data(),week:w.week,fiscal:!!w.fiscal,slots,buildings:w.buildings.length,
    ringWeeks:nat.ringWeeks,resWeeks:nat.resWeeks};
}

export function applyBonds(ctx,result) {
  const {world:w}=ctx, nat=w.nations, cr=w.credit;
  if (!cr?.bonds) return;
  const {nNations:count}=w.dims, slot=w.week%52;
  const {number,integer,check}=input(result);
  nat.ringWeeks=result.ringWeeks; nat.resWeeks=result.resWeeks;
  for (let n=0;n<count;n++) {
    nat.resSum[n]=number(); nat.resRing[n*52+slot]=number();
    nat.avgSet[n]=1; nat.revAvg[n]=number(); nat.outAvg[n]=number();
    nat.revenueYear[n]=number(); nat.outputYear[n]=number();
  }
  recordGdp(ctx);
  ensureServiceBreach(nat);
  nat.serviceYear.fill(0);
  let spent=false;
  for (const bond of cr.bonds) {
    const flags=integer();
    if (!flags) { spent=true; continue; }
    if (flags&2) payHolder(ctx,bond,number(),OP.COUPON);
    if (flags&4) {
      payHolder(ctx,bond,bond.face,OP.REDEEM);
      nat.debt[bond.issuer]-=bond.face;
      bond.face=0;
      spent=true;
    } else nat.serviceYear[bond.issuer]=number();
  }
  check();
  if (spent) cr.bonds=cr.bonds.filter(b=>b.face>0);
  // Each issue consumes credit and metal available to the following issuer.
  // Read the actual treasury after each callback before triggering default.
  for (const n of result.issuers) {
    const short=-nat.treasury[n];
    if (short>1e-9 && !inSpell(w,n)) {
      issue(ctx,n,{face:short,kind:'10y',purpose:'deficit'});
      if (nat.treasury[n]<-1e-9 && atLimit(w,n)) enterSpell(ctx,n,short);
    }
    setCarry(w,n,nat.treasury[n]<-1e-9 && !inSpell(w,n));
  }
}

export function bondMonthInputs({world:w,date}) {
  if (!date.monthEnd || !w.credit?.bonds) return {data:null};
  const nat=w.nations, count=w.dims.nNations;
  const {integer,number,data}=output(14*8*count+20*w.credit.defaults.length);
  for (let n=0;n<count;n++) {
    number(nat.debt[n]); number(nat.revenueYear[n]); number(nat.outputYear[n]); number(nat.resSum[n]);
    number(w.banks?.conf?.[n] ?? 60); number(nat.standard?.[n] ?? 2); number(HOOKS.premiumAdd(w,n) || 0);
    number(nat.treasury[n]); number(nat.spell[n]); number(nat.spellWeek[n]); number(nat.taxCrisis[n]);
    number(nat.serviceYear[n]); number(nat.unpaid[n]); number(nat.serviceBreach[n]);
  }
  for (const d of w.credit.defaults) {
    integer(d.nation); number(d.week); number(w.fiscal ? FISCAL.DEFAULT_WEIGHT[d.kind] ?? 1 : 1);
  }
  return {data:data(),week:w.week,resWeeks:nat.resWeeks,fiscal:!!w.fiscal};
}

export function applyBondMonth(ctx,result) {
  const {world:w}=ctx, nat=w.nations;
  if (!ctx.date.monthEnd || !w.credit?.bonds) return;
  const {number,integer,check}=input(result);
  for (let n=0;n<w.dims.nNations;n++) {
    nat.premium[n]=number();
    const flags=integer(), id=ctx.tables.nations.rows[n].id;
    if (flags&1) {
      nat.spell[n]=0;
      ctx.reason({kind:'bond',actor:{type:'nation',id},act:'default_end',amount:nat.debt[n],
        because:[{factor:'debt',value:nat.debt[n]},{factor:'credit_limit',value:number()},
          {factor:'treasury',value:nat.treasury[n]},{factor:'weeks',value:number()}]});
    }
    if (flags&2) ctx.alert({kind:'tax-crisis',nation:id,debt:nat.debt[n],output:nat.outputYear[n],debt_output:number()});
    nat.taxCrisis[n]=flags&4 ? 1 : 0;
    nat.unpaid[n]=0;
    if (flags&8) nat.serviceBreach[n]=0;
    if (flags&16) {
      if (w.fiscal) onDefaultTest(ctx,n);
      else defaultOn(ctx,n,'reschedule');
    }
  }
  check();
}
