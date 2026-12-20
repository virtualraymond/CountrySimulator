import { labourParams } from '../core/labour/params.js';
import { linesOf, isCoOwned, scratchOf } from '../core/labour/market.js';

const active = b => !b.plot && !b.mothballed && !b.closed && b.capacity > 0;

// Stage 2f, after plot moves. Keep dense group order and send only nonzero
// donor cells in row-major order, so both row and column sums remain exact.
export function groupInputs({world:w,tables,scratch}) {
  const lp=labourParams(tables), {nP,co,ha,sv}=lp, nS=w.dims.nStates;
  const h=w.households, l=w.labour, e=scratch.emp;
  const pop=w.pop?.on && w.pop.n?.length===3*h.heads.length ? w.pop.n : null;
  const ages=!pop && h.startAges;
  let buf=Buffer.allocUnsafe(8+17*nP+nS*(44+40*nP)+w.buildings.length*90), pos=0;
  function reserve(count) {
    if (pos+count<=buf.length) return;
    const next=Buffer.allocUnsafe(Math.max(pos+count,buf.length*2));
    buf.copy(next,0,0,pos);
    buf=next;
  }
  const number=x=>{ pos=buf.writeDoubleLE(x,pos); };
  number(lp.HPS);
  for (let p=0;p<nP;p++) {
    buf[pos++]=lp.WP[p];
    number(lp.PW[p]); number(lp.PART[p]);
  }
  for (let s=0;s<nS;s++) {
    reserve(44+40*nP);
    number(e.crewNeed[s]); number(e.crewGot[s]); number(l.crewPeas?.[s]??0);
    number(e.svNeed[s]); number(e.svGot[s]);
    const offset=s*nP;
    for (let g=offset;g<offset+nP;g++) {
      number(h.heads[g]); number(h.onPlot[g]);
      if (pop) number(pop[g*3+1]);
      else if (ages) { number(ages[g*3]); number(ages[g*3+1]); number(ages[g*3+2]); }
    }
    const header=pos;
    pos+=4;
    let count=0;
    for (let i=0;i<nP*nP;i++) {
      const amount=l.from[offset*nP+i];
      if (amount===0) continue;
      reserve(12);
      pos=buf.writeInt32LE(i,pos);
      number(amount);
      count++;
    }
    buf.writeInt32LE(count,header);
  }
  for (let i=0;i<w.buildings.length;i++) {
    const b=w.buildings[i];
    if (!b.plot && !active(b)) continue;
    reserve(13);
    pos=buf.writeInt32LE(b.state,pos);
    if (b.plot) { buf[pos++]=1; number(b.built??0); continue; }
    const lines=linesOf(tables,lp,b), run=b.runPlan??b.run, prev=b.staffFill??1;
    reserve(27+43*lines.length);
    buf[pos++]=(isCoOwned(lp,b)?2:0) | (run!==1?4:0) | (prev!==1?8:0);
    number(b.capacity);
    if (run!==1) number(run);
    if (prev!==1) number(prev);
    pos=buf.writeUInt16LE(lines.length,pos);
    for (let j=0;j<lines.length;j++) {
      const req=e.req[i]?.[j]??0, got=e.got[i]?.[j]??0;
      pos=buf.writeUInt16LE(lines[j].p,pos);
      number(lines[j].perCap); number(e.need[i][j]); number(b.emp[j]);
      buf[pos++]=req!==got ? 1 : 0;
      if (req!==got) { number(req); number(got); }
    }
  }
  return {nS,nP,co,ha,sv,population:pop?1:ages?2:0,data:buf.toString('base64',0,pos)};
}

export function applyGroups(ctx,result) {
  const {world:w,tables}=ctx, lp=labourParams(tables), h=w.households, l=w.labour;
  const nS=w.dims.nStates, lab=scratchOf(ctx);
  const buf=Buffer.from(result.data,'base64');
  let pos=0;
  const number=()=>{ const x=buf.readDoubleLE(pos); pos+=8; return x; };
  function column(a) {
    for (let i=0;i<a.length;i++) a[i]=number();
  }
  if (l.coOwnS?.length!==nS) l.coOwnS=new Float64Array(nS);
  if (l.vacant?.length!==l.openProd.length) l.vacant=new Float64Array(l.openProd.length);
  column(lab.coOwn); l.coOwnS.set(lab.coOwn);
  for (const a of [l.openProd,l.vacant,l.hired,l.supply,l.fillProd,h.employed,h.pop,h.labour,h.jobless,h.onPlotS]) column(a);
  for (const b of w.buildings) {
    if (b.plot) {
      b.capacity=number(); b.built=number(); b.run=buf.readUInt8(pos++); b.staffFill=1;
      continue;
    }
    if (!active(b)) continue;
    const flags=buf.readUInt8(pos++);
    b.run=flags&1 ? number() : 1;
    const fill=flags&2 ? number() : 1;
    if (flags&4) {
      const p=buf.readUInt16LE(pos); pos+=2;
      ctx.reason({kind:'hire',actor:{type:'building',id:b.id},act:flags&8?'short':'staffed',
        target:{type:'profession',id:lp.ids[p]},amount:fill,
        because:[{factor:'openings',value:l.openProd[b.state*lp.nP+p]},{factor:'jobseekers',value:number()}]});
    }
    b.staffFill=fill;
  }
  if (pos!==buf.length) throw Error('Group settlement size mismatch');
}
