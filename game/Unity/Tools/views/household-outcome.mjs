import {scratchOf} from '../core/labour/market.js';
import {V3_PKG} from '../core/labour/params.js';

const encode=a=>Buffer.from(a.buffer,a.byteOffset,a.byteLength).toString('base64');
const decode=(a,text)=>Buffer.from(text,'base64').copy(Buffer.from(a.buffer,a.byteOffset,a.byteLength));

// Supply only needs one bit per cell. Preserve the entire prior availability
// counter separately so every value (including old saves) survives the bridge.
function availability(prior,supply) {
  const n=prior.length, data=Buffer.alloc(n+Math.ceil(n/8));
  data.set(prior);
  for(let i=0;i<n;i++) if(supply[i]>0) data[n+(i>>3)]|=1<<(i&7);
  return data.toString('base64');
}

export function householdOutcomeInputs(ctx,omitCurves=false) {
  const w=ctx.world,h=w.households,sc=ctx.scratch.hh,lab=scratchOf(ctx);
  const packet={states:w.dims.nStates,goods:availability(h.avail,w.markets.supply),
    services:availability(h.availK,w.services?.supply)};
  if(!sc) return packet;
  packet.heads=encode(h.heads);
  packet.cpi=encode(h.cpi);
  if(h.fE) packet.fE=encode(h.fE);
  packet.svcPaid=encode(lab.svcPaid);
  for(const key of ['eatG','stapleQ','stapleNeed','stapleGot','spent','homeValue','C']) packet[key]=encode(sc[key]);
  const mask=new Uint8Array(h.heads.length);
  let curves=null;
  for(let i=0;i<mask.length;i++) if(sc.curves[i]) {
    mask[i]=1;
    if(!omitCurves) {
      curves??=new Float64Array(mask.length*100);
      curves.set(sc.curves[i].curve,i*100);
    }
  }
  if(curves) packet.curves=encode(curves);
  if(mask.includes(1)) {
    packet.mask=encode(mask);
    packet.v3Pkg=V3_PKG;
  }
  return packet;
}

export function applyHouseholdOutcome(ctx,result) {
  const h=ctx.world.households;
  for(const key of ['avail','availK','foodFill','fE','level','realSpend'])
    if(result[key]!=null) decode(h[key],result[key]);
}
