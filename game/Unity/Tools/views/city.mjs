import {meta} from '../core/pop/state.js';

const encode=a=>Buffer.from(a.buffer,a.byteOffset,a.byteLength).toString('base64');
const decode=(a,text)=>Buffer.from(text,'base64').copy(Buffer.from(a.buffer,a.byteOffset,a.byteLength));

export function cityInputs({world:w,tables},I,mf) {
  const p=w.pop,m=meta(tables),states=w.dims.nStates;
  const packet={states,mf,first:!!I.first,weeks:p.weeksAcc,people:encode(p.n),fed:encode(I.fed),
    traffic:encode(p.trafficAcc),lodged:encode(p.lodgAcc),rent:encode(p.rentAvg),
    owners:Array.from(w.states.nation),housing:Array.from(w.nations.housing),pins:{}};
  for(const key of ['rent','places','housed','traffic','pressure'])
    if(p.pin?.[key]) packet.pins[key]=p.pin[key];
  if(m.lodging>=0) {
    packet.prices=encode(Float64Array.from({length:states},(_,s)=>w.services.price[s*m.nK+m.lodging]));
    // Only send a type and method once. The ordered records retain each
    // building's capacity, including closed buildings with positive capacity.
    const types=[],index=new Map(),buf=Buffer.allocUnsafe(w.buildings.length*16);
    let offset=0;
    for(const b of w.buildings) {
      if(!(b.capacity>0)) continue;
      const key=b.type+'\0'+(b.method??'');
      if(!index.has(key)) {
        index.set(key,types.length);
        types.push({type:b.type,method:b.method});
      }
      offset=buf.writeInt32LE(index.get(key),offset);
      offset=buf.writeInt32LE(b.state,offset);
      offset=buf.writeDoubleLE(b.capacity,offset);
    }
    packet.types=types;
    packet.buildings=buf.toString('base64',0,offset);
  }
  return packet;
}

export function applyCity({world:w},result) {
  const C={};
  for(const key of ['city','slum','places','crowd','pressure','rentAvg','rentCap']) decode(w.pop[key],result[key]);
  for(const key of ['svCity','Pc','Pr','Ps','cityShare']) {
    C[key]=new Float64Array(w.dims.nStates);
    decode(C[key],result[key]);
  }
  return C;
}
