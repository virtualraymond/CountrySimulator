import { buildSnapshot } from '../worker/snapshot.js';
import { TAX_NAMES, TAX_LEGITIMACY, legitimacyGain } from '../core/politics/loyalty.js';
import { G, NLG, UNREST } from '../core/politics/consts.js';
import { SRC_R, SRC_L } from '../core/politics/unrest.js';
import { PARTIES, alternatives, legitimacyBreakdown, relevant } from '../core/politics/elections.js';
import { stance } from '../core/politics/groups.js';
import { lawInfo, lawRow } from '../core/politics/laws.js';

// Only project the selected country's politics on demand. Counts are in thousands.
export function society(sim,n,route) {
  const {world:w,tables:t} = sim, p=w.politics;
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
  if(route==='radicals'){
    const snap=buildSnapshot(sim,{me:n,compactRoutes:true}),a=snap.arrays;
    const professions=t.professions.rows.map(r=>({id:r.id,name:r.name,people:0,rad:0,loy:0,actual:0,expected:0}));
    const states=[], total={people:0,rad:0,loy:0}, causes={},history=[];
    if(a.moodStart&&a.moodHistory)for(let week=Math.max(a.moodStart[0],snap.week-52);week<=snap.week;week++)
      history.push({week,rad:0,loy:0});
    for(let s=0;s<w.dims.nStates;s++){
      if(w.states.nation[s]!==n) continue;
      const state={name:t.states.rows[s].name,id:t.states.rows[s].id,people:0,rad:0,loy:0};
      for(const entry of history){
        const offset=2*(53*s+entry.week%53);
        entry.rad+=a.moodHistory[offset];
        entry.loy+=a.moodHistory[offset+1];
      }
      for(const [i,job] of professions.entries()){
        const k=s*professions.length+i, heads=a.pHead[k];
        state.people+=heads; state.rad+=heads*a.radG[k]; state.loy+=heads*a.loyG[k];
        job.people+=heads; job.rad+=heads*a.radG[k]; job.loy+=heads*a.loyG[k];
        if(a.pWl&&a.expectedSol){
          job.actual+=heads*(a.pWl[k]||0);
          job.expected+=heads*(a.expectedSol[k]||0);
        }
      }
      total.people+=state.people;total.rad+=state.rad;total.loy+=state.loy;
      state.turmoil=a.unrest?.[s]??(state.people>0?100*state.rad/state.people:0);
      state.step=UNREST.CROSS.filter(c=>state.turmoil>=c).length;
      if(state.step){
        const penalty=values=>Math.round(100*(1-values[state.step-1])*(1-(a.policeRelief?.[s]??0)));
        state.effects={tax:penalty(UNREST.TAX),speed:penalty(UNREST.BUILD),pull:penalty(UNREST.PULL)};
      }
      states.push(state);
      for(const [keys,values,side] of [[SRC_R,a.gainR,'rad'],[SRC_L,a.gainL,'loy']]){
        keys.forEach((key,i)=>{
          const row=causes[key]??={rad:0,loy:0};
          row[side]+=(values?.[s*keys.length+i]??0)*(a.monthHeads?.[s]??state.people)/100;
        });
      }
    }
    const allegiance=snap.government?.nation===n?snap.government.allegiance:null;
    for(const [i,g] of groups.entries()){
      if(allegiance)Object.assign(g,allegiance.find(row=>row.id===g.id));
      else if(a.lean)for(const [j,job] of professions.entries()){
        const factor=a.lean[(n*professions.length+j)*groups.length+i]/100;
        g.people+=job.people*factor;g.rad+=job.rad*factor;g.loy+=job.loy*factor;
      }
    }
    const points=a.legitimacy?.[n],tier=a.taxPressure?.[n];
    Object.assign(data,{states,professions,total,causes,history,points,
      gain:points==null?0:legitimacyGain(points),pressure:TAX_NAMES[tier],delta:TAX_LEGITIMACY[tier],
      hasExpected:!!(a.pWl&&a.expectedSol),threshold:UNREST.CROSS[0],nation:t.nations.rows[n].id});
  }
  return {society:data};
}
