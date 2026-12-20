import { meta } from '../core/pop/state.js';
import { LOW_PROFS, RENT_PAYERS } from '../core/pop/params.js';
import { legGraph } from '../core/trade/legs.js';
import { railNet } from '../core/trade/rail.js';
import { stepOf } from '../core/labour/landReform.js';
import { blocOfActive, fx } from '../core/politics/principles.js';

function inputs({world:w,tables},mf) {
  const graph=legGraph(tables), legs=w.legs, levels=legs?railNet(w,tables).levels:null;
  const edges=Buffer.allocUnsafe(graph.n*9);
  for (let l=0;l<graph.n;l++) {
    edges.writeInt32LE(graph.from[l],9*l);
    edges.writeInt32LE(graph.to[l],9*l+4);
    edges[9*l+8]=(legs?.closed?.[l]?1:0) | (!Number.isNaN(graph.rail[l])&&levels?.[l]>0?2:0)
      | (graph.river[l]!==0||legs?.canal?.[l]?4:0);
  }
  const packet={edges:edges.toString('base64')};
  if (!w.pop.switch.migration) return packet;
  const m=meta(tables), p=w.pop, n=w.nations;
  const nations=Array.from({length:w.dims.nNations},(_,i)=>[
    n.par?.[i]??1, n.landReform?.[i]??-1, stepOf(w,tables,i), n.immigration[i]??-1,
    fx(w,i,'wide'), fx(w,i,'attract'), w.diplo?.blocs?.length?blocOfActive(w,i)?.members??[]:[]]);
  const professions=m.prof.map((v,i)=>[m.pw[i],v.m,v.mYeoman??v.m,
    LOW_PROFS.includes(m.ids[i]),RENT_PAYERS.includes(m.ids[i])]);
  return {...packet,nations,professions,mf,pin:p.pin};
}

// Planning is read-only. The overseas pass needs travel times even with domestic migration off.
export function* migrationPlans(ctx,I,mf) {
  const packet=inputs(ctx,mf), w=ctx.world, S=w.dims.nStates;
  if (packet.nations) {
    const parts=[];
    for (const values of [w.states.nation,w.pop.n,w.pop.freeLand,I.wage,I.u,I.ls,I.wfh,
      I.plotIncome,I.yeomanShare,I.rent,I.plotRoom,w.politics?.pullMult,w.households?.onPlot,w.labour?.plotWage]) {
      const a=values==null?null:values instanceof Float64Array?values:Float64Array.from(values);
      const size=Buffer.allocUnsafe(4);
      size.writeInt32LE(a?.length??-1);
      parts.push(size);
      if (a) parts.push(Buffer.from(a.buffer,a.byteOffset,a.byteLength));
    }
    const ties=w.pop.ties;
    let count=0;
    for (let i=0;i<ties.length;i++) if (ties[i]!==0) count++;
    const sparse=Buffer.allocUnsafe(count*12);
    for (let i=0,j=0;i<ties.length;i++) if (ties[i]!==0) {
      sparse.writeInt32LE(i,j);
      sparse.writeDoubleLE(ties[i],j+4);
      j+=12;
    }
    parts.push(sparse);
    packet.data=Buffer.concat(parts).toString('base64');
  }
  const result=yield {phase:'migrationPlans',packet};
  const bytes=Buffer.from(result.data,'base64'), LW=new Float64Array(S*S);
  for (let i=0;i<LW.length;i++) LW[i]=bytes[i]===255?1e18:bytes[i]*0.25;
  const exits=[];
  let pos=LW.length;
  function int() { const x=bytes.readInt32LE(pos); pos+=4; return x; }
  function num() { const x=bytes.readDoubleLE(pos); pos+=8; return x; }
  while (pos<bytes.length) exits.push({kind:'move',s:int(),p:int(),g:int(),t:int(),q:int(),
    take:[num(),num(),num()],xw:num(),gap:num(),pHome:num(),pDest:num(),cost:num(),chain:num(),
    land:bytes[pos++],room:num()});
  return {LW,exits};
}
