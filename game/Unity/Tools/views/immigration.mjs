import {meta} from '../core/pop/state.js';
import {yearOf,sailWeeks} from '../core/pop/abroad.js';
import {portLevelsOf} from '../core/pop/disease.js';
import {ports} from '../core/trade/legs.js';
import {addIn} from '../core/pop/move.js';
import {payAcross} from '../core/trade/tariffs.js';
import {HOLDER} from '../core/money.js';
import {COL,NCOL_FLOW} from '../core/pop/params.js';

const encode=a=>Buffer.from(a.buffer,a.byteOffset,a.byteLength).toString('base64');

export function immigrationInputs({world:w,tables},I,mf,date,left) {
  const M=meta(tables),p=w.pop,H=M.ha;
  if(!M.nR||!(p.ref.handWage>0)||H<0) return {active:false};
  const levels=portLevelsOf(w,tables),steam=ports(w,tables).steam,routes=[];
  for(let t=0;t<levels.length;t++) if(levels[t]>0&&tables.states.rows[t].seaZone) {
    const n=w.states.nation[t],g=t*M.nP+H;
    routes.push({t,wage:I.wage[g],u:I.u[g],rent:I.rent[t],wfh:I.wfh[t],ls:I.ls[g],
      par:w.nations.par?.[n]??1,tenure:w.nations.landReform?.[n]??3,free:p.freeLand[t],plot:I.plotIncome[t],
      sail:Array.from({length:M.nR},(_,r)=>sailWeeks(w,tables,t,r,steam[t]===1))});
  }
  return {active:true,mf,year:yearOf(date),hand:p.ref.handWage,hands:H,routes,
    profiles:M.regions.map(r=>r.prof),hungry:M.regions.map(r=>p.hungry?.[r.id]??null),
    people:encode(p.n),nation:Array.from(w.states.nation),relative:Array.from(M.wageMult),
    law:Array.from(w.nations.immigration),left:encode(left),arrived:encode(p.arrived),noted:encode(p.immNoted),
    five:encode(p.abroad5),ten:encode(p.abroad10),
    purse:w.continent?.overseas?Array.from(w.continent.overseas.purse):null};
}

export function applyImmigration(ctx,left,result) {
  if(!result.entries) return;
  const {world:w,tables}=ctx,M=meta(tables),p=w.pop;
  function pay(r,g,amount) {
    if(amount>0) payAcross(ctx,HOLDER.OVERSEAS,r,HOLDER.HOUSEHOLDS,g,amount);
  }
  for(const {t,r,k,amount,groups,note} of result.entries) {
    if(amount>0) {
      left[t]-=amount;
      for(const [g,young,workers,old,gold] of groups) {
        addIn(w,g,[young,workers,old],M.regions[r].prof.lit);
        pay(r,g,gold);
      }
      w.flows.pop[t*NCOL_FLOW+COL.IMMIG]+=amount;
      p.arrived[k]+=amount;
    }
    if(note) {
      p.immNoted[k]=amount>0?amount:0;
      ctx.reason({kind:'migrate',actor:{type:'state',id:tables.states.rows[t].id},act:'immigrate',
        target:{type:'region',id:M.regions[r].id},amount,
        because:[{factor:'p_home',value:note[0]},{factor:'p_dest',value:note[1]},{factor:'push',value:note[2]}]});
    }
  }
  for(const [s,r,back,gold,remit] of result.returns) {
    const g=s*M.nP+M.ha;
    if(back>0) {
      addIn(w,g,[0,back,0],null);
      w.flows.pop[s*NCOL_FLOW+COL.RET]+=back;
      pay(r,g,gold);
    }
    pay(r,g,remit);
  }
}
