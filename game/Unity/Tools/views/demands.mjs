import { NG, L, LEADER_SHIFT } from '../core/politics/consts.js';
import { lawInfo, lawRow } from '../core/politics/laws.js';
import { fx } from '../core/politics/principles.js';

function demandInputs({world:w,tables},pin) {
  const p=w.politics, info=lawInfo(tables), N=w.dims.nNations;
  const parts=[];
  function bytes(a) {
    parts.push(Buffer.from(a.buffer,a.byteOffset,a.byteLength));
  }
  bytes(Float64Array.from(w.states.nation));
  bytes(pin.heads);
  bytes(pin.jobless);
  bytes(info.stance);
  bytes(p.calc);
  bytes(p.leader);
  bytes(Uint8Array.from(p.law));
  for (let n=0;n<N;n++) parts.push(Buffer.from([w.banks?.phase?.[n]??255,
    w.nations.press[n],fx(w,n,'noSchools')>0?1:0]));
  if(tables.techs && w.nations.tech)bytes(Uint8Array.from(w.nations.tech));
  return {N,S:pin.nS,P:pin.nP,week:w.week,rows:info.rowOf,
    shifts:LEADER_SHIFT.map(pair=>pair.map(list=>list.map(([lg,step])=>lawRow(info,lg,step)))),
    mods:p.stanceMods,relief:L.POOR_RELIEF,hours:L.WORKING_HOURS,security:L.INTERNAL_SECURITY,
    education:L.EDUCATION,tariff:lawRow(info,L.TARIFF,2),spending:lawRow(info,L.PUBLIC_SPENDING,0),
    data:Buffer.concat(parts).toString('base64')};
}

export function* demandsNative(ctx,pin) {
  const {world:w}=ctx,p=w.politics;
  const result=yield {phase:'demands',packet:demandInputs(ctx,pin)};
  const bytes=Buffer.from(result.data,'base64');
  if (bytes.length!==w.dims.nNations*NG*2)throw Error('Demand result size mismatch');
  // A petition's immediate default reads the previous demand. Apply writes
  // only after defiance and mood effects have run for the current nation.
  return n=>{
    for(let k=n*NG;k<(n+1)*NG;k++) {
      const row=bytes.readInt16LE(k*2);
      if (p.demand[k]!==row) {p.demand[k]=row;p.demandSince[k]=w.week;}
    }
  };
}
