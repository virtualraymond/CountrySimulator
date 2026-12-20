import { hh, levelPin, plotOf } from '../core/households.js';
import { labourParams, stapleGood, V3_PKG, V3_NEED_PKG, DISSAVE, FEAR } from '../core/labour/params.js';
import { scratchOf, workers } from '../core/labour/market.js';
import { cottageOf, subsistOf } from '../core/labour/plots.js';
import { landReformOf } from '../core/labour/landReform.js';
import { pressure } from '../core/politics/loyalty.js';
import { blocOfActive } from '../core/politics/principles.js';
import { literacy } from '../core/people.js';

function pack(values) {
  if (values == null) return null;
  const a = values instanceof Float64Array ? values : Float64Array.from(values);
  return Buffer.from(a.buffer,a.byteOffset,a.byteLength).toString('base64');
}

function read(result,key,size) {
  const bytes = Buffer.from(result[key],'base64');
  if (bytes.length !== size*8) throw Error('Wrong household budget column size for '+key);
  return new Float64Array(bytes.buffer,bytes.byteOffset,size);
}

// Weekly clearing only. The opening pass with estimated plot sales stays in core.
export function budgetInputs(ctx) {
  const {world:w,tables} = ctx, h=w.households, l=w.labour, lab=scratchOf(ctx);
  const lp=labourParams(tables), {nP,co,needs}=lp, {nStates,nGoods,nNations}=w.dims;
  const groups=h.heads.length, pop=w.pop?.on ? w.pop : null;
  const column=()=>new Float64Array(nStates);
  const dues=column(), tax=column(), fear=column(), sold=column(), subsist=column(), cottage=column(), yields=column();
  const lit=new Float64Array(groups), pins={};
  const plots=plotOf(w), staple=stapleGood(tables,lp);
  for (let s=0;s<nStates;s++) {
    const n=w.states.nation[s], state=tables.states.rows[s], phase=w.banks?.phase?.[n];
    tax[s]=pressure(w,n);
    fear[s]=w.fin && (phase===3 || phase===4) ? FEAR : 1;
    const capacity=plots[s]>=0 ? w.buildings[plots[s]].capacity : 0;
    sold[s]=capacity>0 && l.plotRev?.[s]>=0 ? l.plotRev[s] : -1;
    if (co>=0) {
      dues[s]=landReformOf(w,tables,s).dues;
      subsist[s]=subsistOf(w,tables,s);
      cottage[s]=cottageOf(w,tables,s,plots[s])?.cash ?? 0;
      const fertility=w.states.fertility ? w.states.fertility[s] : state.farmYield ?? state.fertility ?? 1;
      if (staple>=0) yields[s]=l.plotYield[s]*fertility*w.mods.output[s*nGoods+staple];
    }
    for (let p=0;p<nP;p++) {
      const g=s*nP+p;
      lit[g]=literacy(w,s,p);
      if (!l.pins?.length) continue;
      const pin=levelPin(w,state.id+':'+lp.ids[p]);
      if (pin) pins[g]={target:pin.target,deep:!!pin.deep};
    }
  }
  const adults=pop?.n?.length===groups*3 ? Float64Array.from({length:groups},(_,g)=>pop.n[3*g+1]) : null;
  const ages=!adults && h.startAges;
  const startAdult=ages ? Float64Array.from({length:groups},(_,g)=>ages[3*g+1]) : null;
  const startTotal=ages ? Float64Array.from({length:groups},(_,g)=>ages[3*g]+ages[3*g+1]+ages[3*g+2]) : null;
  const types=[], seen=new Set();
  for (const b of w.buildings) {
    if (!(b.capacity>0)) continue;
    const key=b.type+'\0'+(b.method??'');
    if (!seen.has(key)) { seen.add(key); types.push({type:b.type,method:b.method}); }
  }
  const dv=w.warm?.dissave ?? DISSAVE;
  const packet={
    tech:Buffer.from(w.nations.tech??[]).toString('base64'),types,pins,
    principles:Array.from({length:nNations},(_,n)=>blocOfActive(w,n)?.principles??null),
    v3Pkg:V3_PKG,v3Needs:needs.packages ? null : needs.v3.map(keys=>keys.map(k=>V3_NEED_PKG[k])),
    disRate:dv ? dv.rate : 0,disWeeks:dv ? dv.weeks : 0,
    svcPaid:pack(lab.svcPaid),coOwn:pack(lab.coOwn),wages:pack(l.wage),pAvg:pack(l.pAvg),
    goods:pack(w.markets.pe??w.markets.price),goodsBase:pack(w.markets.base),
    services:pack(w.services.pe??w.services.price),servicesBase:pack(w.services.base),
    adults:pack(adults),city:pack(pop?.city?.length===groups ? pop.city : null),
    startAdult:pack(startAdult),startTotal:pack(startTotal),dues:pack(dues),pressure:pack(tax),
    fear:pack(fear),literacy:pack(lit),sold:pack(sold),subsist:pack(subsist),cottage:pack(cottage),
    yield:pack(yields),payPackages:null
  };
  for (const key of ['heads','cash','incomeAcc','incomeLast','employed','svcHired','onPlot','tier','wl','incE','lvlNote','mix'])
    packet[key]=pack(h[key]);
  return packet;
}

export function applyBudgets(ctx,result) {
  const {world:w,tables}=ctx, h=w.households, l=w.labour;
  const lp=labourParams(tables), {needs,nP}=lp, groups=h.heads.length;
  ctx.scratch.hh=null;
  const sc=hh(ctx);
  sc.can=new Uint8Array(Buffer.from(result.can,'base64'));
  if (sc.can.length!==w.dims.nGoods) throw Error('Wrong household makeable mask size');
  for (const key of ['qSlot','qG','qK','C','stapleQ','homeValue','eatG','stapleNeed','ds','plotPrice','dues'])
    sc[key].set(read(result,key,sc[key].length));
  (h.needSpend ??= new Float64Array(w.dims.nStates*needs.nN)).fill(0);
  (h.buyG ??= new Float64Array(sc.qG.length)).fill(0);
  (h.buyK ??= new Float64Array(sc.qK.length)).fill(0);
  h.incomeAcc.fill(0);
  for (const key of ['budget','spendPlan','basicCost','cpi','incomeLast','tier','wl','incE','lvlNote','payC'])
    if (h[key]) h[key].set(read(result,key,h[key].length));
  l.wage.set(read(result,'wages',l.wage.length));
  if (l.pAvg) l.pAvg.set(read(result,'pAvg',l.pAvg.length));
  if (lp.co>=0 && l.plotWage) l.plotWage.set(read(result,'plotWage',l.plotWage.length));
  // Empty groups retain their previous expectations and per-worker savings.
  for (const key of ['payS','payB','rho','wlE']) {
    if (!h[key] || (!h.payC && (key==='payS' || key==='payB'))) continue;
    const values=read(result,key,groups);
    for (let g=0;g<groups;g++) if (h.heads[g]>0) h[key][g]=values[g];
  }
  const curves=needs.packages ? read(result,'curves',groups*100) : null;
  const pay=needs.packages && h.payC ? read(result,'payPackages',groups*100) : null;
  if (needs.packages) h.payPackages ??= new Float64Array(groups*100);
  if (curves) for (let g=0;g<groups;g++) {
    if (!(h.heads[g]>0)) continue;
    sc.curves[g]={curve:curves.subarray(g*100,g*100+100)};
    // Preserve level zero and inactive rows without a round trip through C#.
    if (pay && workers(w,lp,Math.floor(g/nP),g%nP)>0)
      h.payPackages.set(pay.subarray(g*100+1,g*100+100),g*100+1);
  }
  for (const reason of result.reasons) ctx.reason(reason);
}
