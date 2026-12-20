import { bankRateOf } from '../core/finance/banks.js';
import { unempNation } from '../core/fiscal/budget.js';
import { priceLevel, serviceGoods, gdpGrowth } from '../core/stats/gdp.js';
import { stateStarvation } from '../core/pop/starve.js';
import { literacy } from '../core/people.js';
import { topbarModel } from './status-model.js';
import { money,pct,num,kHeads,signed } from './fmt.js';

// Read the top bar's subset of snapshot fields without copying the global
// trade network or gathering every state's prices on each desktop week.
export function statusUI(sim,n) {
  const {world:w,tables:t}=sim, h=w.households, p=w.politics, r=w.research, b=w.banks;
  const ids = {};
  for (const key of ['states','professions','techs','interest_groups'])
    ids[key==='interest_groups'?'interests':key]=t[key]?.rows.map(x=>x.id) ?? [];
  const own = w.states.nation, a = {
    treasury:w.nations.treasury,debt:w.nations.debt,revenueYear:w.nations.revenueYear,outputYear:w.nations.outputYear,
    taxWeek:w.flows.taxWeek,levyWeek:w.flows.levyWeek,mintWeek:w.flows.mintWeek,spendWeek:w.flows.spendWeek,
    voice:p?.clout,mood:p?.mood,radG:p?.rad,loyG:p?.loy,unrest:p?.unrest,
    standing:w.verdict?.standing ?? w.progress?.standing,rpWeek:r?.rate,
    pHead:h?.heads,jobless:h?.jobless,onPlot:h?.onPlotS,works:w.fiscal?.works
  };
  const here = x=>({[n]:x});
  if (w.fin && b) Object.assign(a,{conf:b.conf,phase:b.phase,panic:b.panic,
    bankRate:here(bankRateOf(w,n)),strain:here(Math.max(0,(b.strainUntil?.[n]??0)-w.week))});
  if (r?.queue) a.studying=here(r.queue[n*r.queue.length/w.dims.nNations] ?? -1);
  if (w.fiscal?.uOverride) a.joblessRate=here(unempNation(w,n));
  if (w.pop && h?.heads) {
    a.starveS=[]; a.famineS=w.pop.famState; a.literacy=[];
    for (let s=0;s<own.length;s++) if (own[s]===n) {
      const st=stateStarvation(w,s);
      a.starveS[s]=st.heads>0?st.starving/st.heads:0;
      let people=0,educated=0;
      for(let j=0;j<ids.professions.length;j++) {
        const v=h.heads[s*ids.professions.length+j];
        if(v>0) {people+=v;educated+=v*literacy(w,s,j);}
      }
      a.literacy[s]=people>0?educated/people:0;
    }
  }
  a.gdpReal=here(gdpGrowth(w,n,priceLevel(w,t,n,serviceGoods(t)))?.real);
  const m=topbarModel(k=>a[k],{me:n,meId:t.nations.rows[n].id,ids,stateNation:own});
  const {treasury:T,people:P,research:R,econ:E,jobless:J,food:F}=m;
  m.display={cash:money(T.cash),week:signed(money,T.week),gdp:money(E.gdp),growth:signed(pct,E.gReal),
    debt:money(E.debt),research:num(R.rp,1),standing:num(m.standing,0),bank:pct(m.credit.bankRate),
    people:kHeads(P.pop),jobless:kHeads(J.count),rate:pct(J.rate),starving:pct(F.starving),
    rad:pct(P.rad),loy:pct(P.loy),literacy:pct(P.literacy)};
  const rank=w.verdict?.rank?.[n] ?? 0;
  m.rank=rank<0 && w.verdict.rank instanceof Int8Array ? rank+256 : rank;
  m.works={underway:(w.sites??[]).filter(x=>!x.done&&!x.abandoned&&own[x.state]===n).length,
    waiting:(w.fiscal?.queue??[]).filter(x=>x.nation===n).length};
  return m;
}
