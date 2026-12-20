import { PUB, typesOf, govBureaucracy, retireOld, advanceServices, eduStep } from '../core/progress/public.js';
import { SCHOOLS } from '../core/progress/schools.js';
import { INSTITUTIONS, bureauState, treasuryLevels } from '../core/politics/bureaucracy.js';
import { staffFill } from '../core/people.js';

function pack(...columns) {
  return Buffer.concat(columns.map(col=>{
    const a=col instanceof Float64Array?col:Float64Array.from(col);
    return Buffer.from(a.buffer,a.byteOffset,a.byteLength);
  })).toString('base64');
}
function reader(data) {
  const b=Buffer.from(data,'base64'), values=new Float64Array(b.buffer,b.byteOffset,b.length/8);
  let i=0;
  return {
    next:()=>values[i++],
    copy(a) {
      if (a.set) a.set(values.subarray(i,i+a.length));
      else for (let j=0;j<a.length;j++) a[j]=values[i+j];
      i+=a.length;
    },
    finish() { if (i!==values.length) throw Error('Public service result size mismatch'); }
  };
}

export function* publicServices(ctx) {
  const {world:w,tables}=ctx, svc=w.progress.svc, S=w.dims.nStates, N=w.dims.nNations;
  const types=typesOf(tables), offices=[], rows=[];
  svc.adminCap.fill(0);
  retireOld(ctx);
  for (let i=0;i<w.buildings.length;i++) {
    const b=w.buildings[i], t=tables.buildings?.index?.get(b.type);
    if (t===undefined || !types.pub[t]) continue;
    const kind=types.kind[t], gov=kind===PUB.GOV;
    if (!gov && kind!==PUB.TRADE && kind!==PUB.TAX) continue;
    if (gov) offices.push(b);
    rows.push(kind,b.state,types.perLevel[t],b.closed || b.mothballed?0:1,b.capacity,
      b.run,b.runPlan??b.run,staffFill(w,i),gov?govBureaucracy(tables,b):0);
    const start=rows.length;
    rows.push(0);
    for (const fill of [b.inFill,b.runFill]) if (fill)
      for (const x of fill) if (typeof x==='number') rows.push(x);
    rows[start]=rows.length-start-1;
  }
  const first=yield {phase:'publicServices',packet:{S,N,data:pack(w.states.nation,rows)}};
  const output=reader(first.data);
  output.copy(svc.adminCap);
  for (const b of offices) b.admin={effective:output.next(),rate:output.next(),points:output.next(),
    staff:output.next(),inputs:output.next(),run:b.runPlan??b.run};

  // The weekly increment also applies the health effects. Access and
  // bureaucracy must observe the post-increment school sizes and legal levels.
  advanceServices(w,tables,7-(w.institutionDays??0));
  svc.places.fill(0);
  output.copy(svc.tradeSchool);
  output.copy(svc.collectCap);
  output.finish();

  const B=bureauState(w,tables), H=w.households, institutions=[], buildings=[];
  for (let n=0;n<N;n++) {
    institutions.push(eduStep(w,n)|0,w.schools.size[n],w.nations.bureaucracy?.[n]===3?1:0);
    for (const inst of INSTITUTIONS) institutions.push(inst.level(w,n),inst.costMult(w,n).mult);
  }
  for (const b of w.buildings) {
    const levels=treasuryLevels(b);
    if (levels) buildings.push(w.states.nation[b.state],levels);
  }
  const packet={S,N,access:true,P:H.heads.length/S,I:INSTITUTIONS.length,wealth:!!H.wl,
    rates:SCHOOLS.RATE,wealthRates:SCHOOLS.WEALTH_RATE,
    data:pack(w.states.nation,H.heads,H.wl??[],B.k,svc.adminCap,institutions,buildings)};
  const second=reader((yield {phase:'publicServices',packet}).data);
  for (const a of [svc.schoolRate,B.produced,B.used,B.d,B.s]) second.copy(a);
  second.finish();
}
