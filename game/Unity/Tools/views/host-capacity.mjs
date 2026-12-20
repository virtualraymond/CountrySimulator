// The building and site lists stay on the JS side. The native pass consumes
// their live values in encounter order, never a cached snapshot from a prior host.
export function* hostCapacity(ctx,h,nT,R,scan) {
  const {world:w,tables}=ctx,nS=w.dims.nStates,owners=w.states.nation;
  const states=[];
  for(let s=0;s<nS;s++) if(owners[s]===h) states.push(s);
  const offset=new Int32Array(nS),cells=states.length*nT;
  const local={cells,offset,indices:[],buildings:[],sites:[]};
  const capST=new Float64Array(cells),allST=new Float64Array(cells),mothST=new Float64Array(cells);
  const liveIdx=new Int32Array(cells).fill(-1),natRing=new Float64Array(nT*R),natCap=new Float64Array(nT);
  if(scan) local.live=(s,type)=>{
    const t=tables.buildings?.index?.get(type);
    return t===undefined?undefined:liveIdx[offset[s]+t];
  };
  for(const site of w.sites??[]) if(owners[site.state]===h) local.sites.push(site);
  for(const i of scan?.indices[h]??w.buildings.keys()) {
    const bd=w.buildings[i];
    if(owners[bd.state]!==h) continue;
    local.indices.push(i);
    local.buildings.push(bd);
  }
  const view={offset,capST,allST,mothST,liveIdx,local,natRing,natCap};
  if(!cells) return view;

  // Send each potentially active profit history only once. Unused cells of
  // the world-sized history stay in place. The C# pass orders sums by state.
  const data=Buffer.allocUnsafe(states.length*4+local.indices.length*25);
  let p=0;
  for(const s of states) p=data.writeInt32LE(s,p);
  const histories=new Set();
  for(let j=0;j<local.indices.length;j++) {
    const bd=local.buildings[j];
    if(bd.closed) continue;
    const t=tables.buildings?.index?.get(bd.type);
    if(t===undefined) continue;
    const global=bd.state*nT+t;
    p=data.writeInt32LE(local.indices[j],p);
    p=data.writeInt32LE(global,p);
    p=data.writeUInt8(+!!bd.plot | (!!bd.hold<<1) | ((bd.into!=null)<<2) | (!!bd.mothballed<<3),p);
    p=data.writeDoubleLE(bd.capacity,p);
    p=data.writeDoubleLE(bd.moth??0,p);
    if(bd.capacity>0 && !bd.mothballed) histories.add(global);
  }
  const history=Buffer.allocUnsafe(histories.size*(4+8*R));
  let pos=0;
  for(const global of histories) {
    pos=history.writeInt32LE(global,pos);
    const ring=w.invest.profitRing;
    if(ring instanceof Float64Array) {
      Buffer.from(ring.buffer,ring.byteOffset+global*R*8,R*8).copy(history,pos);
      pos+=R*8;
    } else for(let i=0;i<R;i++) pos=history.writeDoubleLE(ring[global*R+i],pos);
  }
  const result=yield {phase:'hostCapacity',packet:{nT,R,states:states.length,records:(p-4*states.length)/25,
    data:Buffer.concat([data.subarray(0,p),history]).toString('base64')}};
  const bytes=Buffer.from(result.data,'base64');
  p=0;
  const int=()=>{const x=bytes.readInt32LE(p);p+=4;return x;};
  const num=()=>{const x=bytes.readDoubleLE(p);p+=8;return x;};
  for(const s of states) offset[s]=int();
  for(let i=int();i>=0;i=int()) {
    liveIdx[i]=int();
    capST[i]=num();
    allST[i]=num();
    mothST[i]=num();
  }
  while(p<bytes.length) {
    const t=int();
    natCap[t]=num();
    bytes.copy(Buffer.from(natRing.buffer,t*R*8,R*8),0,p,p+R*8);
    p+=R*8;
  }
  return view;
}
