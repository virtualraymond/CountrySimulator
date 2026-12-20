import { G, NG, NLG, L, PARTS, LEADER_SHIFT, TAX_STANCE, BUDGET_STANCE, PHASE_APPROVAL } from '../core/politics/consts.js';
import { lawInfo, lawRow } from '../core/politics/laws.js';
import { legitimacyLevel } from '../core/politics/elections.js';

function pack(column) {
  if (column==null) return null;
  const a=column instanceof Float64Array?column:Float64Array.from(column);
  return Buffer.from(a.buffer,a.byteOffset,a.byteLength).toString('base64');
}

function approvalInputs({world:w,tables,scratch},pin) {
  const p=w.politics, info=lawInfo(tables), N=w.dims.nNations;
  const law=new Int32Array(N*NLG);
  for (let i=0;i<law.length;i++) law[i]=lawRow(info,i%NLG,p.law[i]);
  const turmoil=p.rad?.length===pin.nS*pin.nP && !!scratch.politicsWSPG;
  return {
    N,S:pin.nS,P:pin.nP,week:w.week,months:p.months,grainPos:p.grainPos,
    law:pack(law),nL:info.nL,stance:Array.from(info.stance),
    calc:Buffer.from(p.calc.buffer,p.calc.byteOffset,p.calc.byteLength).toString('base64'),
    shifts:LEADER_SHIFT.map(group=>group.map(pairs=>pairs.map(([lg,step])=>lawRow(info,lg,step)))),
    tariff:lawRow(info,L.TARIFF,2),spending:lawRow(info,L.PUBLIC_SPENDING,0),
    leader:pack(p.leader),stanceMods:p.stanceMods,memory:p.memory,
    opposition:pack(Array.from(p.legitimacy,x=>legitimacyLevel(x).opposition)),
    tax:TAX_STANCE,budget:BUDGET_STANCE,phases:PHASE_APPROVAL,
    cabinet:pack(p.cabinet),rank:pack(p.rank),mood:pack(p.mood),clout:pack(p.clout),
    fix:pack(p.fix?.approval),ended:pack(p.endedPhase),phaseEnd:pack(p.phaseEnd),
    grain:pack(p.grainRing),profit:pack(p.profRing),phase:pack(w.banks?.phase),lent:pack(w.central?.lent),
    debt:pack(w.nations.debt),output:pack(w.nations.outputYear),union:pack(w.diplo.union),
    owner:pack(w.states.nation),heads:pack(pin.heads),lsr:pack(pin.lsr),jobless:pack(pin.jobless),
    rate:pack(pin.taxRate),spend:pack(pin.spendRatio),works:pack(pin.worksOn),
    bread:pack(scratch.politicsBread),weight:pack(scratch.politicsWPG),
    local:turmoil?pack(scratch.politicsWSPG):null,
    rad:turmoil?pack(p.rad):null,loy:turmoil?pack(p.loy):null
  };
}

export function* approvalNative(ctx,pin) {
  const {world:w,tables}=ctx, p=w.politics;
  const result=yield {phase:'approval',packet:approvalInputs(ctx,pin)};
  const data=Buffer.from(result.data,'base64'), width=PARTS.length+1;
  const values=new Float64Array(data.buffer,data.byteOffset,data.length/8);
  const changes=Buffer.from(result.changes,'base64');
  const count=w.dims.nNations*NG;
  if (values.length!==count*width || changes.length!==count*5) throw Error('Approval size mismatch');
  // All approval parts for this nation are visible to its first reason,
  // but later nations must remain untouched until their own callbacks.
  return n=>{
    if (p.parts.length!==count*PARTS.length) p.parts=new Float64Array(count*PARTS.length);
    for (let k=n*NG;k<(n+1)*NG;k++) {
      p.parts.set(values.subarray(k*width,k*width+PARTS.length),k*PARTS.length);
      p.approval[k]=values[k*width+PARTS.length];
    }
    const entering=[], nation=tables.nations.rows[n]?.id??n;
    for (let g=0;g<NG;g++) {
      const k=n*NG+g, offset=k*5, m=changes.readInt8(offset);
      if (m===p.mood[k]) continue;
      if (changes[offset+1]) entering.push(g);
      p.mood[k]=m;
      const because=[];
      for (let j=2;j<5;j++) {
        const i=changes[offset+j];
        because.push({factor:PARTS[i],value:p.parts[k*PARTS.length+i]});
      }
      ctx.reason({kind:'politics',actor:{type:'group',id:G[g],nation},
        act:['defiant','angry','content','pleased'][m+2],amount:p.approval[k],because});
      if (m<0) ctx.alert({kind:m===-2?'defiant':'group-angry',nation,group:G[g]});
    }
    return entering;
  };
}
