import { aiReason } from '../core/ai/reasons.js';
import { issue } from '../core/ai/util.js';
import { lawInfo } from '../core/politics/laws.js';
import { stance } from '../core/politics/groups.js';
import { actionCheck, movementsOf, movTable } from '../core/politics/movements.js';
import { authorityOf } from '../core/politics/authority.js';
import { fx, sameBloc } from '../core/politics/principles.js';
import { basePrice, ownerShares } from '../core/fiscal/nationalize.js';
import { loanById } from '../core/finance/firms.js';

function movementInputs({world:w,tables},n,ms) {
  const g=w.politics.ruling[n], info=lawInfo(tables);
  const free=authorityOf(w,tables,n).free;
  const table=movTable(tables), rows=info.rowOf.flat();
  // Use the command handler's permission check and the same law stance
  // readers as the player. Numeric ranking and tie-breaking run in C#.
  const moves=ms.map(m=>[m.id,m.activism,m.action?.kind==='suppress',!!m.action,
    !actionCheck(w,tables,n,m,'suppress'),!actionCheck(w,tables,n,m,'bolster')]);
  const data=new Float64Array((1+ms.length)*rows.length);
  if (g>=0 && free>=200) {
    for(let i=0;i<rows.length;i++)data[i]=stance(w,tables,n,g,rows[i]);
    let pos=rows.length;
    for (const m of ms) for (let lg=0;lg<info.nSteps.length;lg++) {
      const column=table.stance[m.type]?.[lg];
      if(column)data.set(column,pos);
      pos+=info.nSteps[lg];
    }
  }
  return {desk:'movements',free,g,moves,steps:info.nSteps,data:Buffer.from(data.buffer).toString('base64')};
}

function nationalInputs({world:w,tables},n) {
  const {rad}=w.politics, heads=w.households.heads, S=w.dims.nStates;
  const pieces=[];
  if (rad && heads) {
    const P=rad.length/S;
    for(let s=0;s<S;s++) if (w.states.nation[s]===n) {
      for(let p=0;p<P;p++)pieces.push(heads[s*P+p]??0,rad[s*P+p]);
    }
  }
  const buildings=[];
  for (let i=0;i<w.buildings.length;i++) {
    const b=w.buildings[i];
    if(w.states.nation[b.state]!==n)continue;
    // The command quote owns eligibility and the exact no-loan, size, id
    // order. Keep the full list so the native desk can price partial shares.
    const shares=ownerShares(w,tables,b,n);
    if(!shares.length)continue;
    buildings.push([i,basePrice(w,tables,b),shares.map(sh=>[
      sh.id,sh.lv,sh.id!==n && !sameBloc(w,n,sh.id),
      (sh.loanIds??[]).map(id=>{
        const loan=loanById(w,id);
        return [loan?.principal??0,loan?.arrears??0];
      })
    ])]);
  }
  return {desk:'nationalize',treasury:w.nations.treasury[n]??0,cut:fx(w,n,'natNonMember'),
    data:Buffer.from(Float64Array.from(pieces).buffer).toString('base64'),buildings};
}

export function* civicDesk(ctx,n,desk) {
  const {world:w}=ctx;
  if (desk==='nationalize') {
    if (w.nations.econ?.[n]!==3)return 0;
    if (!w.politics)return 2;
    const result=yield {phase:'civicDesk',packet:nationalInputs(ctx,n)};
    for (const [index,levels,paid] of result.plan) {
      const building=w.buildings[index].id;
      if(issue(ctx,n,'nationalize',{building,levels,paid}))
        aiReason(ctx,n,'cabinet',paid?'nationalize':'nationalize_unpaid',{
          target:{type:'building',id:building},amount:levels,
          because:[{factor:'command_economy',value:1},{factor:'levels',value:levels}]});
    }
    return 2;
  }
  const ms=movementsOf(w,n);
  if (!ms.length)return 1;
  const result=yield {phase:'civicDesk',packet:movementInputs(ctx,n,ms)};
  // A missing handler can reject a suggestion. Continue to the next one,
  // but never queue more than one movement action in this run.
  for (const [i,act,value] of result.actions) {
    const m=ms[i],target={type:'movement',id:m.typeId};
    if(!issue(ctx,n,act==='cancel_suppress'?'movement_cancel_action':'movement_'+act,{movement:m.id}))continue;
    const activism={factor:'activism',value:m.activism},support={factor:'support',value:m.support};
    if(act==='cancel_suppress')aiReason(ctx,n,'movements',act,{target,because:[activism]});
    else if(act==='suppress')aiReason(ctx,n,'movements',act,{target,amount:m.activism,
      because:[activism,{factor:'conflict',value},support]});
    else aiReason(ctx,n,'movements',act,{target,amount:m.support,
      because:[{factor:'agreement',value},support]});
    break;
  }
  return 1;
}
