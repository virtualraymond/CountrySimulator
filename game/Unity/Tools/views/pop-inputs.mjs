import { meta } from '../core/pop/state.js';
import { labourParams } from '../core/labour/params.js';

function packet({world:w,tables}) {
  const p=w.pop, h=w.households, l=w.labour;
  const m=meta(tables), lp=labourParams(tables), S=w.dims.nStates, G=S*m.nP;
  const hasLabour=l?.wage instanceof Float64Array && l.wage.length===h.cash.length;
  const own=a=>a instanceof Float64Array && a.length===G;
  const first=!p.ref.set;
  const parts=[];
  // Each column carries its length so older saves can omit optional fields.
  function push(values) {
    const a=values==null ? null : values instanceof Float64Array ? values : Float64Array.from(values);
    const length=Buffer.allocUnsafe(4);
    length.writeInt32LE(a?.length??-1);
    parts.push(length);
    if (a) parts.push(Buffer.from(a.buffer,a.byteOffset,a.byteLength));
  }
  push(m.pw); push(m.wageMult); push(p.n); push(p.city); push(p.slum); push(p.fedSum);
  push(h.cpi); push(h.budget); push(h.heads); push(h.incomeLast); push(l?.wage);
  push(own(h.employed)?h.employed:null);
  push(own(h.realSpend)?h.realSpend:null);
  push(own(h.level)?h.level:null);
  push(hasLabour?l.vacant:null);
  push(hasLabour && !l.vacant?l.openProd:null);
  push(hasLabour && !l.vacant?l.hired:null);
  push(hasLabour && l.yeomanShare instanceof Float64Array?l.yeomanShare:null);
  push(m.lodging<0?null:Float64Array.from({length:S},(_,s)=>w.services.price[s*m.nK+m.lodging]));
  push(first?Float64Array.from({length:S},(_,s)=>w.nations.par?.[w.states.nation[s]]??1):null);
  const plots=hasLabour && m.co>=0 && h.onPlot;
  push(plots?h.onPlot:null);
  push(plots?l.plotP0:null);
  push(plots?l.coOwnS:null);
  push(plots?l.crewPeas:null);
  push(plots && (!p.on || p.n.length!==h.heads.length*3)?h.startAges:null);
  push(plots?[lp.PW[m.co],lp.PART[m.co],lp.HPS]:null);
  return {first,weeks:p.weeksAcc,hasLabour,ownIncome:own(h.incomeLast),pin:p.pin,
    population:!!p.on,data:Buffer.concat(parts).toString('base64')};
}

export function* populationInputs(ctx) {
  const p=ctx.world.pop, P=meta(ctx.tables).nP, S=ctx.world.dims.nStates, G=S*P;
  const input=packet(ctx);
  const result=yield {phase:'populationInputs',packet:input};
  const bytes=Buffer.from(result.data,'base64');
  let pos=0;
  function array(count) {
    const a=new Float64Array(count);
    const size=a.byteLength;
    bytes.copy(Buffer.from(a.buffer),0,pos,pos+size);
    pos+=size;
    return a;
  }
  const I={ wage:array(G), u:array(G), openings:array(G), fed:array(G), lit:p.lit,
    realSpend:array(G), realIncome:array(G), ls:array(G), level:array(G), spendWeek:array(G),
    wfh:array(S), plotIncome:array(S), yeomanShare:array(S), rent:array(S), cpi:array(S), plotRoom:array(S),
    hhId:(s,prof)=>s*P+prof, first:input.first };
  // Literacy is a live column shared with the subsequent migration passes.
  for (;;) {
    const group=bytes.readInt32LE(pos); pos+=4;
    if (group<0) break;
    p.lit[group]=bytes.readDoubleLE(pos); pos+=8;
  }
  if (I.first) {
    p.ref.income=bytes.readDoubleLE(pos); pos+=8;
    p.ref.handWage=bytes.readDoubleLE(pos); pos+=8;
    p.ref.set=1;
  }
  if (pos!==bytes.length) throw Error('Population input packet size mismatch');
  return I;
}
