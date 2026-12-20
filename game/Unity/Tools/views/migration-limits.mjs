import { meta } from '../core/pop/state.js';
import { fx } from '../core/politics/principles.js';
import { moveGroup } from '../core/pop/move.js';
import { emigrate } from '../core/pop/abroad.js';

// Send plans in their original order. The last planned peasant arrival for
// each state supplies the plot room, before the stable execution sort.
export function migrationLimitInputs({world:w,tables},exits,mf) {
  const p=w.pop, S=w.dims.nStates, M=meta(tables);
  let buf=Buffer.allocUnsafe(16+24*S+52*exits.length+4096), pos=0;
  const number=x=>{pos=buf.writeDoubleLE(x,pos);};
  const integer=x=>{pos=buf.writeInt32LE(x,pos);};
  number(mf); number(M.pw[M.co]??0);
  for (let s=0;s<S;s++) {
    number(fx(w,w.states.nation[s],'quota'));
    number(w.households.jobless?.[s]??0);
    number(p.outNoted[s]);
  }
  for (const e of exits) {
    integer(e.s); integer(e.p); integer(e.g);
    integer(e.kind==='move' ? e.t : S+e.r);
    integer(e.q??0);
    number(e.room??0);
    for (let j=0;j<3;j++) number(e.take[j]);
  }
  // Both matrices are usually sparse, including on the largest map.
  function sparse(values) {
    for (let i=0;i<values.length;i++) {
      if (values[i]===0) continue;
      if (pos+20>buf.length) {
        const next=Buffer.allocUnsafe(buf.length*2);
        buf.copy(next,0,0,pos); buf=next;
      }
      integer(i); number(values[i]);
    }
    integer(-1);
  }
  sparse(p.ties); sparse(p.migNoted);
  return {data:buf.toString('base64',0,pos),ages:Buffer.from(p.n.buffer,p.n.byteOffset,p.n.byteLength).toString('base64'),
    states:S,regions:M.nR,professions:p.nP,co:M.co,exits:exits.length};
}

export function applyMigrationLimits(ctx,exits,result) {
  const {world:w,tables}=ctx, p=w.pop, S=w.dims.nStates, M=meta(tables), width=S+M.nR;
  const buf=Buffer.from(result.data,'base64');
  let pos=0;
  const number=()=>{const x=buf.readDoubleLE(pos);pos+=8;return x;};
  const integer=()=>{const x=buf.readInt32LE(pos);pos+=4;return x;};
  const state=s=>({type:'state',id:tables.states.rows[s].id});
  number(); // Month fraction echoed by the limits pass.
  for (let s=integer();s>=0;s=integer()) {
    const amount=number();
    ctx.reason({kind:'migrate',actor:state(s),act:'cap',amount,
      because:[{factor:'planned',value:number()},{factor:'cap_limit',value:number()}]});
    p.outNoted[s]=amount;
  }
  for (let i=integer();i>=0;i=integer()) p.ties[i]=number();
  const raw=exits.slice();
  for (let i=0;i<exits.length;i++) {
    const e=exits[i]=raw[integer()];
    const take=[number(),number(),number()], f=number(), expected=number();
    let moved;
    if (e.kind==='move') {
      moved=moveGroup(ctx,e.g,e.t*p.nP+e.q,take);
      p.ties[e.s*S+e.t]+=moved;
    } else moved=emigrate(ctx,e,take,f);
    if (moved!==expected) throw Error('Migration accounting mismatch at exit '+i);
  }
  while (pos<buf.length) {
    const key=integer(), i=integer(), amount=number();
    const s=Math.floor(key/width), d=key%width, e=raw[i];
    p.migNoted[key]=amount>0 ? amount : 0;
    const target=d<S ? state(d) : {type:'region',id:M.regions[d-S].id};
    ctx.reason({kind:'migrate',actor:state(s),act:d<S?'move':'emigrate',target,amount,
      because:e ? [{factor:'gap',value:e.gap},{factor:'p_home',value:e.pHome},{factor:'p_dest',value:e.pDest},
        {factor:'cost_weeks',value:e.cost},{factor:'chain',value:e.chain},{factor:'land',value:e.land??0}] : []});
  }
}
