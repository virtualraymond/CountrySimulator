import { G, NLG } from '../core/politics/consts.js';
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
    const professions=t.professions.rows.map(r=>({name:r.name,people:0,rad:0,loy:0}));
    const states=[], total={people:0,rad:0,loy:0}, causes={};
    for(let s=0;s<w.dims.nStates;s++){
      if(w.states.nation[s]!==n) continue;
      const state={name:t.states.rows[s].name,id:t.states.rows[s].id,people:0,rad:0,loy:0};
      for(const [i,job] of professions.entries()){
        const k=s*professions.length+i, heads=w.households.heads[k];
        function add(row,count){
          row.people+=count; row.rad+=count*p.rad[k]; row.loy+=count*p.loy[k];
        }
        add(total,heads); add(state,heads); add(job,heads);
        if(p.memberShares) groups.forEach((group,g)=>add(group,heads*p.memberShares[k*G.length+g]));
      }
      states.push(state);
      for(const [keys,values,side] of [[SRC_R,p.gainR,'rad'],[SRC_L,p.gainL,'loy']]){
        keys.forEach((key,i)=>{
          const row=causes[key]??={rad:0,loy:0};
          row[side]+=(values?.[s*keys.length+i]??0)*(p.monthHeads?.[s]??state.people)/100;
        });
      }
    }
    Object.assign(data,{states,professions,total,causes});
  }
  return {society:data};
}
