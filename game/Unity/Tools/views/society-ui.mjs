import { buildSnapshot, staticOf } from '../worker/snapshot.js';
import { TAX_NAMES, TAX_LEGITIMACY, legitimacyGain } from '../core/politics/loyalty.js';
import { G, NLG, UNREST } from '../core/politics/consts.js';
import { radicalsModel } from '../ui/screens/radicals.js';
export { stateMood } from '../ui/screens/radicals.js';
import { turmoilTitle, turmoilEffects } from '../ui/kit/turmoil.js';
import { PARTIES, alternatives, legitimacyBreakdown, relevant } from '../core/politics/elections.js';
import { stance } from '../core/politics/groups.js';
import { lawInfo, lawRow } from '../core/politics/laws.js';

// Only project the selected country's politics on demand. Counts are in thousands.
export function society(sim,n,route) {
  const {world:w,tables:t} = sim, p=w.politics;
  if(route==='radicals') return {society:allegiance(sim,n)};
  if (!p?.cabinet?.[n]) return {society:null};
  const cabinet=p.cabinet[n], info=lawInfo(t);
  const groups=G.map((id,g)=>{
    const k=n*G.length+g, row=t.interest_groups.rows[t.interest_groups.index.get(id)];
    const approval=p.approval[k], mood=p.mood[k];
    const wants=[];
    if (route==='interests' && info) for(let lg=0;lg<NLG;lg++){
      if(!info.rowOf[lg].length) continue;
      const current=lawRow(info,lg,p.law[n*NLG+lg]);
      let best=current;
      for(const r of info.rowOf[lg]) if(stance(w,t,n,g,r)>stance(w,t,n,g,best)) best=r;
      if(best!==current) wants.push(info.rows[best].name);
    }
    return {id,name:row.name,backers:row.backers,wants,clout:p.clout[k],approval,
      mood:approval>=10?'Loyal':mood<=-2?'Angry':mood===-1?'Unhappy':mood>=1?'Happy':'Neutral',
      role:p.ruling[n]===g?'Ruling':cabinet&(1<<g)?'Government':relevant(p,k)?'Opposition':'Marginal',
      party:PARTIES[p.party[k]],votes:p.votes[k],people:0,rad:0,loy:0};
  });
  const data={groups,election:p.election[n],freeUntil:p.freeReform[n]};
  if(route==='interests'){
    const describe=mask=>{
      const {score,level,parts,conflicts}=legitimacyBreakdown(p,n,mask);
      return {mask,score,level:level.name,parts,conflicts:conflicts.map(x=>x.law),
        names:groups.filter((_,g)=>mask&(1<<g)).map(x=>x.name).join(' + ')};
    };
    data.current=describe(cabinet);
    data.options=alternatives(p,n,w.week).filter(x=>x.mask!==cabinet)
      .map(x=>({...describe(x.mask),cost:x.cost}));
  }
  return {society:data};
}

// Use Chrome's read model for the selected nation, including pre-cabinet and sparse openings.
function allegiance(sim,n) {
  const snapshot=buildSnapshot(sim,{me:n,compactRoutes:true});
  const m=radicalsModel(sim.tables,snapshot,staticOf(sim),n);
  if(!m.ready) return {ready:false};
  const {people,rad,loy,points,tier}=m;
  const causes={};
  for(const key of new Set([...Object.keys(m.srcR),...Object.keys(m.srcL)]))
    causes[key]={rad:m.srcR[key]??0,loy:m.srcL[key]??0};
  const states=m.states.map(state=>({
    ...state,tip:turmoilTitle(state.turmoil,state.relief),
    effects:turmoilEffects(state.turmoil,state.relief)
  }));
  // The Chrome model exposes its profession detail as markup. Project just the two
  // weighted values for native labels, using the same owned states and headcounts.
  const a=snapshot.arrays, hasExpected=!!(a.pWl&&a.expectedSol);
  // The Radicals table hides empty rows. Politics also reads this projection and
  // indexes by profession and interest group, so preserve all source slots here.
  const byProfession=new Map(m.profs.map(row=>[row.p,row]));
  const professions=sim.tables.professions.rows.map(({id,name},p)=>{
    const {people=0,rad=0,loy=0}=byProfession.get(p)??{};
    let actual=0,expected=0;
    if(hasExpected) for(const {s} of states){
      const k=s*sim.tables.professions.rows.length+p, heads=a.pHead[k]||0;
      actual+=heads*(a.pWl[k]||0);
      expected+=heads*(a.expectedSol[k]||0);
    }
    return {id,name,people,rad,loy,actual,expected};
  });
  const membership=snapshot.government?.nation===n?snapshot.government.allegiance:null;
  const names=sim.tables.interest_groups;
  const groups=G.map(id=>{
    const counts=(membership??m.igs).find(row=>row.id===id);
    return {id,name:names.rows[names.index.get(id)]?.name??id,
      people:counts?.people??0,rad:counts?.rad??0,loy:counts?.loy??0};
  });
  return {ready:true,states,professions,total:{people,rad,loy},groups,causes,
    history:m.history.map(({w,r,l})=>({week:w,rad:r,loy:l})),points,
    gain:points==null?0:legitimacyGain(points),pressure:TAX_NAMES[tier],delta:TAX_LEGITIMACY[tier],
    hasExpected,threshold:UNREST.CROSS[0],nation:sim.tables.nations.rows[n].id};
}
