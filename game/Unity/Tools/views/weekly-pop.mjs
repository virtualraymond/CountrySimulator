import { meta } from '../core/pop/state.js';

function doubles(values) {
  if (values==null) return null;
  const a = values instanceof Float64Array ? values : Float64Array.from(values);
  return Buffer.from(a.buffer,a.byteOffset,a.byteLength).toString('base64');
}

export function* weeklyPop(ctx) {
  const {world:w,tables} = ctx, p = w.pop;
  if (!p?.on) return;
  const h=w.households, m=meta(tables), S=w.dims.nStates, G=S*m.nP, L=w.legs;
  const packet = {
    weeks:p.weeksAcc, pins:p.pin?.fed,
    n:doubles(p.n), food:doubles(h.foodFill), fed:doubles(p.fedSum),
    wealth:doubles(h.wl), bonus:doubles(w.health?.solAdd),
    distress:h.wl && p.subWeeks?.length===G ? Buffer.from(p.subWeeks).toString('base64') : null,
    lodging:doubles(p.lodgAcc), traffic:doubles(p.trafficAcc), ports:doubles(p.portAcc),
    sold:m.lodging<0 ? null : doubles(Float64Array.from({length:S},(_,s)=>w.services.sold[s*m.nK+m.lodging])),
    used:doubles(L?.used), portUsed:doubles(L?.portUsed)
  };
  const result=yield {phase:'weeklyPop',packet};
  const bytes=Buffer.from(result.data,'base64');
  let pos=0;
  function copy(array,start=0,count=array.length) {
    const length=count*array.BYTES_PER_ELEMENT;
    bytes.copy(Buffer.from(array.buffer,array.byteOffset+start*array.BYTES_PER_ELEMENT,length),0,pos,pos+length);
    pos+=length;
  }
  if (h.wl) {
    if (p.subWeeks?.length!==G) p.subWeeks=new Uint8Array(G);
    if (p.distress?.length!==S*m.nR) {
      p.distress=new Float64Array(S*m.nR);
      p.distressCash=new Float64Array(S*m.nR);
    }
    copy(p.subWeeks);
  }
  if(bytes.readInt32LE(pos)!==0) throw Error('Unexpected retired population transitions');
  pos+=4;
  copy(p.fedSum);
  copy(p.lodgAcc); copy(p.trafficAcc); copy(p.portAcc);
  p.weeksAcc=bytes.readInt32LE(pos);
  if (pos+4!==bytes.length) throw Error('Weekly population packet size mismatch');
}
