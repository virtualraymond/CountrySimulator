import { NLG, IMPOSE } from '../core/politics/consts.js';
import { isHuman } from '../core/people.js';
import { rights, canEnact, chance, answer, bump, drop } from '../core/politics/imposition.js';

const request=packet=>({phase:'impositions',packet});

export function* impositions(ctx) {
  const {world:w,tables}=ctx,entries=w.diplo?.impose,P=w.politics;
  if (!entries?.length) return;
  const rng=ctx.rng.stream('politics');
  for (const x of [...entries]) {
    const {leader,target,lg,step,stage}=x,law=P.law[target*NLG+lg],c=P.campaign[target];
    const enacting=!!c&&c.lg===lg&&c.target===step;
    const lost=law!==step && !!rights(ctx,leader,target,step);
    let result=yield request({law,step,week:w.week,stage,lost,enacting,human:isHuman(w,target)});
    if (result.act==='impose_done' || result.act==='impose_ended') {
      if (result.until!=null && P.impositionUntil) P.impositionUntil[target]=result.until;
      if (result.cancel) P.campaign[target]=null;
      drop(w,x);
      bump(ctx,x,result.act==='impose_done'?IMPOSE.DONE_REL:0,0,result.act);
      continue;
    }
    if (result.act==='buttons') {
      result=yield request({chance:chance(w,tables,target,lg,step),age:w.week-x.start,enacting,
        eligible:!canEnact(ctx,x),steps:IMPOSE.BUTTON_STEPS,ages:IMPOSE.AGE_WEEKS});
      while (result.act==='draw') result=yield request({...result,roll:rng.next()});
      if (result.act!=='skip') answer(ctx,x,result.act);
    }
  }
}
