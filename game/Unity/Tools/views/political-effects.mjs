import { G, NG, LEADER_NAMES } from '../core/politics/consts.js';
import { stateHeads } from '../core/politics/inputs.js';

// Defiant actions may change unrest and add timed effects. No demand or
// approval calculation reads these outputs before political movements.
export function* politicalEffects(ctx,pin) {
  const {world:w,tables}=ctx, p=w.politics;
  const packet={week:w.week,ruling:Array.from(p.ruling),clout:Array.from(p.clout),
    leaders:Array.from(p.leader),moods:Array.from(p.mood),ranks:Array.from(p.rank),
    nation:Array.from(w.states.nation),heads:Array.from({length:pin.nS},(_,s)=>stateHeads(pin,s)),
    unrest:Array.from(p.unrest),mods:p.mods,boycott:Array.from(p.boycott)};
  const {rows}=yield {phase:'politicalEffects',packet};
  for(let n=0;n<rows.length;n++) {
    const [invest,conf,premium,tax,research,cost,farm,works,sales]=rows[n];
    p.investMult[n]=invest; p.confAdd[n]=conf; p.premiumAdd[n]=premium; p.farmTaxMult[n]=tax;
    p.researchMult[n]=research; p.campaignCostMult[n]=cost;
    p.moodOut.set([farm,works,works,1],n*4);
    p.moodOffer.set([sales,1,1,1],n*4);
  }
  for(let n=0;n<rows.length;n++) {
    const [lead,ruling,temper]=rows[n].slice(9);
    const nation=tables.nations.rows[n]?.id??n, actor={type:'nation',id:nation};
    const amount=p.clout[n*NG+lead], because=[{factor:'clout',value:amount}];
    if(p.lead[n]!==lead) {
      p.lead[n]=lead;
      p.leadSince[n]=w.week;
      ctx.reason({kind:'politics',actor,act:'lead',target:{type:'group',id:G[lead]},amount,because});
    }
    if(p.ruling[n]<0) { p.ruling[n]=ruling; p.rulingSince[n]=0; }
    const was=p.temper[n];
    if(was===temper) continue;
    p.temper[n]=temper;
    if(was>=0) {
      ctx.alert({kind:'temperament',nation,group:G[ruling],leader:LEADER_NAMES[ruling][temper%2]});
      ctx.reason({kind:'politics',actor,act:'temperament',target:{type:'group',id:G[ruling]},amount:temper,because});
    }
  }
}
