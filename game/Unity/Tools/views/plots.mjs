import { labourParams } from '../core/labour/params.js';
import { isCoOwned, linesOf, scratchOf } from '../core/labour/market.js';
import { moveFamilies, toPlot } from '../core/labour/plots.js';

// Stage 2f, immediately after matching. The previous coOwnS is used for
// displacement. Today's individual co-owned lines are summed for absorption.
export function plotInputs({world:w,tables,scratch}) {
  const lp=labourParams(tables), {nP,co,ha}=lp, nS=w.dims.nStates;
  const h=w.households, l=w.labour, jobless=scratch.emp.J;
  const pop=w.pop?.on && w.pop.n?.length===3*h.heads.length ? w.pop.n : null;
  const ages=!pop && h.startAges;
  let buf=Buffer.allocUnsafe(24+nP+nS*(57+17*nP)), pos=0;
  const number=x=>{ pos=buf.writeDoubleLE(x,pos); };
  number(lp.HPS); number(lp.PW[co]??0); number(lp.PART[co]??0);
  for (const flag of lp.WP) buf[pos++]=flag;
  for (let s=0;s<nS;s++) {
    const g=s*nP+co;
    buf[pos++]=(h.rural[s]?1:0)|(l.plotFull[s]?2:0);
    number(l.plotP0?.[s]??0); number(l.coOwnS?.[s]??0); number(l.crewPeas?.[s]??0);
    if (co>=0) {
      number(pop ? pop[3*g+1] : h.heads[g]);
      if (ages) { number(ages[3*g]); number(ages[3*g+1]); number(ages[3*g+2]); }
    }
    for (let i=s*nP;i<(s+1)*nP;i++) {
      buf[pos++]=(h.onPlot[i]!==0?1:0)|(jobless[i]>0?2:0);
      if (h.onPlot[i]!==0) number(h.onPlot[i]);
      if (jobless[i]>0) number(jobless[i]);
    }
  }
  for (const b of w.buildings) {
    if (b.plot || b.closed || b.mothballed || !(b.capacity>0) || !isCoOwned(lp,b) || !Array.isArray(b.emp)) continue;
    const lines=linesOf(tables,lp,b);
    for (let j=0;j<lines.length;j++) if (lines[j].p===co && b.emp[j]!==0) {
      if (pos+12>buf.length) {
        const next=Buffer.allocUnsafe(buf.length*2);
        buf.copy(next,0,0,pos);
        buf=next;
      }
      pos=buf.writeInt32LE(b.state,pos);
      number(b.emp[j]);
    }
  }
  return {nS,nP,co,ha,test:lp.test,population:pop?1:ages?2:0,data:buf.toString('base64',0,pos)};
}

// Apply all displacements before any hires. Family accounting owns the amount
// actually moved, including the last available worker in a profession.
export function applyPlots(ctx,result) {
  const {world:w,tables,scratch}=ctx, lp=labourParams(tables), l=w.labour;
  const buf=Buffer.from(result.data,'base64'), coOwn=scratchOf(ctx).coOwn;
  let pos=0;
  const number=()=>{ const x=buf.readDoubleLE(pos); pos+=8; return x; };
  for (let s=0;s<coOwn.length;s++) coOwn[s]=number();
  while (pos<buf.length) {
    const code=buf.readUInt8(pos++), i=buf.readInt32LE(pos); pos+=4;
    switch (code) {
      case 0: w.households.onPlot[i]=number(); break;
      case 1: moveFamilies(ctx,i,lp.co,lp.ha,number()); break;
      case 2: {
        const s=Math.floor(i/lp.nP), moved=toPlot(ctx,s,i%lp.nP,number());
        scratch.emp.J[i]-=moved;
        l.plotIn[s]+=moved;
        break;
      }
      case 3:
        l.plotFull[i]=1;
        ctx.alert({kind:'plots-full',state:tables.states.rows[i].id,amount:number()});
        break;
      case 4: l.plotFull[i]=0; break;
      default: throw Error('Unknown plot operation');
    }
  }
}
