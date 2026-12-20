import { meta } from '../core/pop/state.js';
import { yearOf } from '../core/pop/abroad.js';
import { COL, NCOL_FLOW } from '../core/pop/params.js';
import { takeOut } from '../core/pop/move.js';
import { canMigrate } from '../core/labour/landReform.js';
import { solOf } from '../core/people.js';
import { HOLDER } from '../core/money.js';
import { payAcross } from '../core/trade/tariffs.js';

// Read post-migration groups. Old saves create counters on first use, even
// if no eligible region or wage history is available yet.
export function distressInputs({world:w,tables,date},mf) {
  const h=w.households, p=w.pop;
  if (!h?.wl || !w.continent?.overseas) return {data:null};
  const m=meta(tables), S=w.dims.nStates, R=m.nR, G=S*m.nP;
  if (p.subWeeks?.length!==G) p.subWeeks=new Uint8Array(G);
  if (p.distress?.length!==S*R) {
    p.distress=new Float64Array(S*R);
    p.distressCash=new Float64Array(S*R);
  }
  if (!R || m.ha<0 || !(p.ref?.handWage>0)) return {data:null};
  const jobs=[m.co,m.ha,m.fm].filter(j=>j>=0);
  const buf=Buffer.allocUnsafe(24+S*jobs.length*45);
  let pos=0;
  const number=x=>{pos=buf.writeDoubleLE(x,pos);};
  number(yearOf(date)); number(p.ref.handWage); number(mf);
  for (let s=0;s<S;s++) for (const j of jobs) {
    const g=s*m.nP+j, o=g*3;
    if (!(p.n[o+1]>0) || !canMigrate(w,tables,w.states.nation[s],j===m.co,true)) continue;
    pos=buf.writeInt32LE(g,pos);
    buf[pos++]=p.subWeeks[g];
    number(solOf(w,g)); number(p.n[o]); number(p.n[o+1]); number(p.n[o+2]); number(h.cash[g]);
  }
  return {data:buf.toString('base64',0,pos),profiles:m.regions.map(r=>r.prof)};
}

export function applyDistress(ctx,result) {
  if (!result.data) return 0;
  const {world:w,tables}=ctx, m=meta(tables), p=w.pop, r=result.region;
  const buf=Buffer.from(result.data,'base64');
  let pos=0, total=0;
  const number=()=>{const x=buf.readDoubleLE(pos); pos+=8; return x;};
  while (pos<buf.length) {
    const g=buf.readInt32LE(pos); pos+=4;
    const s=Math.floor(g/m.nP), scale=number();
    const t=takeOut(w,g,[number(),number(),number()]);
    const moved=t[0]+t[1]+t[2], amount=number();
    if (!(moved>0)) continue;
    if (amount>0) payAcross(ctx,HOLDER.HOUSEHOLDS,g,HOLDER.OVERSEAS,r,amount);
    w.flows.pop[s*NCOL_FLOW+COL.EMIG]+=moved;
    const i=s*m.nR+r;
    p.abroad[i]+=moved; p.abroad5[i]+=moved; p.abroad10[i]+=moved;
    p.distress[i]+=moved; p.distressCash[i]+=amount;
    ctx.reason({kind:'migrate',actor:{type:'state',id:tables.states.rows[s].id},act:'distress',
      target:{type:'region',id:m.regions[r].id},amount:moved,
      because:[{factor:'below_subsistence',value:scale},{factor:'weeks_below',value:p.subWeeks[g]}]});
    total+=moved;
  }
  return total;
}
