import { prep, recipeOf } from '../core/production.js';

// The plan is already packed by WeeklySettlement. Only changed runs need
// observations about a building's main output, shelf and previous sales.
export function weeklyBuildingInputs({world,tables},runs) {
  const rows=world.buildings,plan=Buffer.from(runs,'base64'),flags=Buffer.allocUnsafe(rows.length);
  const timers=[],notes=[];
  let p=0;
  for (let index=0;index<rows.length;index++) {
    const b=rows[index],code=plan.readUInt8(p++);
    if ((code&3)===2) p+=8;
    flags[index]=(b.plot?1:0)|(b.runFill?2:0);
    if (b.retool || b.ramp) timers.push({index,retool:b.retool,ramp:b.ramp?{w0:b.ramp.w0,len:b.ramp.len}:undefined});
    if (code&12) {
      const main=recipeOf(tables,b).outputs.find(o=>o.item.kind==='good');
      const good=main && tables.goods.rows[main.item.idx].id;
      notes.push({id:b.id,good,held:main?b.held[good]??0:0,sales:b.sales??0});
    }
  }
  if (p!==plan.length) throw Error('Production plan size mismatch');
  return {week:world.week,runs,flags:flags.toString('base64'),timers,notes};
}

export function applyWeeklyBuildings(ctx,reply) {
  const rows=ctx.world.buildings,plan=Buffer.from(reply.runs,'base64');
  for (const [index,retool,expire] of reply.timers) {
    if (retool!==null) rows[index].retool=retool;
    if (expire) delete rows[index].ramp;
  }
  // Complete all account updates before exposing any production reasons.
  let p=0;
  for (const b of rows) {
    const code=plan.readUInt8(p++);
    if ((code&3)===2) p+=8;
    if (code&32) b.runFill.length=0;
    Object.assign(b.acct,code&16?reply.plot:reply.normal);
  }
  ctx.scratch.carting=new Float64Array(rows.length);
  ctx.scratch.prod=null;
  prep(ctx);
  p=0;
  let note=0;
  for (const b of rows) {
    const code=plan.readUInt8(p++),type=code&3;
    const run=type===0?1:type===1?0:plan.readDoubleLE(p);
    if (type===2) p+=8;
    if (code&12) {
      ctx.reason(reply.reasons[note++]);
      b.runNoted=run;
    }
    b.run=run;
  }
  if (p!==plan.length || note!==reply.reasons.length) throw Error('Weekly building reply size mismatch');
}
