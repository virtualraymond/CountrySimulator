// Stage 2d. Keep the world and family-transfer hooks here. Send only staff lines
// that could change, with exact binary wages, reserves, cuts and worker counts.
import { labourParams } from '../core/labour/params.js';
import { isCoOwned, linesOf, signals, workers } from '../core/labour/market.js';
import { landOf, toPlot } from '../core/labour/plots.js';

export function separationInputs({world:w,tables,scratch}) {
  const lp=labourParams(tables), n=lp.nP, states=w.dims.nStates, e=scratch.emp;
  const h=w.households, l=w.labour, rows=w.buildings;
  const coOwn=new Float64Array(states);
  let lines=0;
  for (const b of rows) if (Array.isArray(b.emp)) lines+=b.emp.length;
  const buf=Buffer.allocUnsafe(8+n+states*(24+16*n)+rows.length*19+lines*44);
  let pos=buf.writeInt32LE(states);
  pos=buf.writeInt32LE(n,pos);
  for (const flag of lp.WP) buf[pos++]=flag;
  const start=pos;
  pos+=states*(24+16*n);
  for (let b=0;b<rows.length;b++) {
    const bd=rows[b], E=bd.emp;
    if (bd.plot || !Array.isArray(E) || !E.some(x=>x>0)) continue;
    const s=bd.state;
    if (bd.mothballed || bd.closed || !(bd.capacity>0)) {
      pos=buf.writeInt32LE(b,pos);
      buf[pos++]=0;
      pos=buf.writeUInt16LE(E.length,pos);
      for (const x of E) pos=buf.writeDoubleLE(x,pos);
      continue;
    }
    const staff=linesOf(tables,lp,bd), cut=e.cut[b], need=e.need[b], full=e.full[b];
    const co=isCoOwned(lp,bd), rural=h.rural[s], header=pos;
    pos+=19;
    let count=0, reserve=false;
    for (let j=0;j<E.length;j++) {
      const {p,lad}=staff[j], pay=bd.wage*lad;
      if (co && p===lp.co) coOwn[s]+=E[j];
      if (!(E[j]>0)) continue;
      // Over-include borderline lines. Native separation owns the precise thresholds.
      if (E[j]<=full[j] && E[j]<=need[j] && !(cut?.[j]>0) &&
          !(rural && lp.WP[p] && pay<=l.plotWage[s])) continue;
      count++;
      if (E[j]>need[j]) reserve=true;
      pos=buf.writeUInt16LE(j,pos);
      pos=buf.writeUInt16LE(p,pos);
      pos=buf.writeDoubleLE(E[j],pos);
      pos=buf.writeDoubleLE(full[j],pos);
      pos=buf.writeDoubleLE(need[j],pos);
      if (cut) pos=buf.writeDoubleLE(cut[j],pos);
      if (rural) pos=buf.writeDoubleLE(pay,pos);
    }
    if (!count) { pos=header; continue; }
    buf.writeInt32LE(b,header);
    buf[header+4]=1 | (cut?2:0) | (rural?4:0);
    buf.writeUInt16LE(count,header+5);
    buf.writeInt32LE(s,header+7);
    buf.writeDoubleLE(reserve ? signals(w,tables,b).res : 0,header+11);
  }
  let offset=start;
  for (let s=0;s<states;s++) {
    const free=lp.co<0 ? 0 : Math.max(0,workers(w,lp,s,lp.co)-coOwn[s]-(l.crewPeas?.[s]??0));
    offset=buf.writeDoubleLE(h.rural[s] ? landOf(w,tables,s) : 0,offset);
    offset=buf.writeDoubleLE(free,offset);
    offset=buf.writeDoubleLE(l.plotWage[s],offset);
    for (let p=0;p<n;p++) {
      offset=buf.writeDoubleLE(lp.WP[p] ? workers(w,lp,s,p) : 0,offset);
      offset=buf.writeDoubleLE(h.onPlot[s*n+p],offset);
    }
  }
  return {data:buf.toString('base64',0,pos)};
}

// Apply in building and line order. A family's population, cash and living
// conditions must move through the same toPlot hook used by labour matching.
export function applySeparation(ctx,result) {
  const {world:w,tables}=ctx, lp=labourParams(tables), n=lp.nP, fired=w.politics?.fired;
  const buf=Buffer.from(result.data,'base64');
  const note=(s,p,x)=>{ if (fired && x>0) fired[s*n+p]+=x; };
  for (let pos=0;pos<buf.length;) {
    const code=buf.readUInt8(pos++), i=buf.readInt32LE(pos); pos+=4;
    const x=buf.readDoubleLE(pos); pos+=8;
    if (code===0) { w.households.onPlot[i]=x; continue; }
    const b=w.buildings[i], s=b.state;
    if (code===1) {
      ctx.reason({kind:'fire',actor:{type:'building',id:b.id},act:'mothball',amount:x,
        because:[{factor:'need',value:0},{factor:'employed',value:x}]});
      b.firedMonth=(b.firedMonth??0)+x;
      const staff=linesOf(tables,lp,b);
      for (let j=0;j<b.emp.length;j++) note(s,staff[j].p,b.emp[j]);
      b.emp.fill(0);
      continue;
    }
    const j=buf.readUInt16LE(pos), p=buf.readUInt16LE(pos+2); pos+=4;
    b.emp[j]=buf.readDoubleLE(pos); pos+=8;
    switch (code) {
      case 2: b.excessMonth+=x; break;
      case 3: b.excessMonth+=x; note(s,p,x); break;
      case 4: b.firedMonth+=x; note(s,p,x); break;
      case 5:
        toPlot(ctx,s,p,x);
        w.labour.plotIn[s]+=x; w.labour.plotQuit[s]+=x; b.quitMonth+=x;
        break;
      default: throw Error('Unknown separation operation');
    }
  }
}
