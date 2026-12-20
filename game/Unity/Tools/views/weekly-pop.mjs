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
  const owners=Buffer.allocUnsafe(S*2);
  for (let s=0;s<S;s++) owners.writeInt16LE(w.states?.nation?.[s]??-1,s*2);
  const packet = {
    owners:owners.toString('base64'), weeks:p.weeksAcc, pins:p.pin?.fed,
    n:doubles(p.n), heads:doubles(h.heads), food:doubles(h.foodFill), fed:doubles(p.fedSum),
    smoothed:doubles(h.fE), wealth:doubles(h.wl), bonus:doubles(w.health?.solAdd),
    health:doubles(w.health?.food), size:doubles(w.socsec?.size),
    relief:Array.from(w.nations?.poorRelief??[]),
    distress:h.wl && p.subWeeks?.length===G ? Buffer.from(p.subWeeks).toString('base64') : null,
    famine:p.famState?.length===S ? Buffer.from(p.famState).toString('base64') : null,
    lodging:doubles(p.lodgAcc), traffic:doubles(p.trafficAcc), ports:doubles(p.portAcc),
    sold:m.lodging<0 ? null : doubles(Float64Array.from({length:S},(_,s)=>w.services.sold[s*m.nK+m.lodging])),
    used:doubles(L?.used), portUsed:doubles(L?.portUsed)
  };
  const result=yield {phase:'weeklyPop',packet};
  const bytes=Buffer.from(result.data,'base64');
  let pos=0;
  const num=()=>{const value=bytes.readDoubleLE(pos);pos+=8;return value;};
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
  if (p.famState?.length!==S) p.famState=new Uint8Array(S);
  // Apply group totals up to each transition before invoking its callbacks.
  const changes=bytes.readInt32LE(pos);
  pos+=4;
  let next=0;
  for (let i=0;i<changes;i++) {
    const s=bytes.readInt32LE(pos);
    pos+=4;
    const end=(s+1)*m.nP;
    copy(p.fedSum,next,end-next);
    next=end;
    const on=bytes.readUInt8(pos++), starving=num(), severe=num(), sid=tables.states.rows[s].id;
    p.famState[s]=on;
    ctx.reason({kind:'pop',actor:{type:'state',id:sid},act:on?'famine':'fed',
      target:{type:'state',id:sid},amount:starving,
      because:[{factor:'starving',value:starving},{factor:'severe',value:severe}]});
    if (on) ctx.alert({kind:'famine',state:sid,starving,severe,fed:1-starving});
  }
  copy(p.fedSum,next,G-next);
  copy(p.lodgAcc); copy(p.trafficAcc); copy(p.portAcc);
  p.weeksAcc=bytes.readInt32LE(pos);
  if (pos+4!==bytes.length) throw Error('Weekly population packet size mismatch');
}
