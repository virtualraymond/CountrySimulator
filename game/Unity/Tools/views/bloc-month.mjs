import { borders, decentralized, gdpGold } from '../core/politics/diplomacy.js';
import { depMatrix, resistanceLaws } from '../core/politics/blocs.js';
import { blocFx } from '../core/politics/principles.js';
import { capitalState } from '../core/politics/campaigns.js';
import { rankOf } from '../core/politics/rank.js';

function observations(w,tables,weeks) {
  const D=w.diplo, {nNations:N,nStates:S,nGoods:G}=w.dims;
  const organized=Array.from({length:N},(_,n)=>!decentralized(tables,n));
  const blocs=D.blocs.map(({leader,members})=>({leader,members}));
  const packet={weeks,N,S,G,organized,blocs};
  if (!blocs.some(b=>organized[b.leader])) return packet;
  const border=borders(tables,w), dep=depMatrix(w,tables).dep;
  const chunks=[];
  function add(col) {
    const values=col instanceof Float64Array?col:Float64Array.from(col);
    chunks.push(Buffer.from(values.buffer,values.byteOffset,values.byteLength));
  }
  add(w.states.nation);
  add(w.households.pop);
  add(w.flows.made);
  const nations=[];
  for (let n=0;n<N;n++) nations.push(gdpGold(w,n),resistanceLaws(w,n),rankOf(w,tables,n));
  add(nations);
  // Only the current leaders' rows can survive the update.
  for (const b of D.blocs) {
    const L=b.leader;
    if (!organized[L]) continue;
    const cap=capitalState(w,tables,L);
    const row=[b.cohesion,b.mandates,b.mandateProgress,blocFx(b,'depMult')];
    for (let g=0;g<G;g++) row.push(cap>=0?w.markets.band[cap*G+g]:0);
    for (let t=0;t<N;t++) {
      const i=t*N+L;
      row.push(D.leverage[L*N+t],D.rel[i],dep[i],border[i],D.agree[i]);
    }
    add(row);
  }
  packet.data=Buffer.concat(chunks).toString('base64');
  return packet;
}

export function* blocMonth({world:w,tables},weeks) {
  const D=w.diplo;
  if (!D.blocs) return;
  const result=yield {phase:'blocMonth',packet:observations(w,tables,weeks)};
  const bytes=Buffer.from(result.data,'base64');
  const values=new Float64Array(bytes.buffer,bytes.byteOffset,bytes.length/8);
  const N=w.dims.nNations;
  D.union.set(result.union);
  D.leverage.fill(0);
  let i=0;
  D.blocs=result.blocs.map(({index,members,advance})=>{
    const b=D.blocs[index];
    b.members=members;
    b.cohesion=values[i++];
    if (advance) {
      b.mandates=values[i++];
      b.mandateProgress=values[i++];
    }
    D.leverage.set(values.subarray(i,i+N),b.leader*N);
    i+=N;
    return b;
  });
  if (i!==values.length) throw Error('Bloc month result size mismatch');
}
