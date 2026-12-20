import { techId } from '../core/pm.js';
import { blocOfActive } from '../core/politics/principles.js';

const encode=a=>Buffer.from(a.buffer,a.byteOffset,a.byteLength).toString('base64');
const doubles=a=>encode(a instanceof Float64Array?a:Float64Array.from(a));
const apply=(a,text)=>Buffer.from(text,'base64').copy(Buffer.from(a.buffer,a.byteOffset,a.byteLength));

export function experienceInputs({world:w,tables}) {
  const {nStates,nNations}=w.dims, R=w.research, H=w.households;
  const packet={states:nStates,nations:nNations,owners:Array.from(w.states.nation),
    exp:doubles(R.exp),tech:encode(Uint8Array.from(w.nations.tech??[])),
    principles:Array.from({length:nNations},(_,n)=>blocOfActive(w,n)?.principles??null)};
  if(w.fin&&w.banks?.loans) packet.loans=doubles(w.banks.loans);
  if(w.pop?.on) {
    packet.lit=doubles(R.lit);
    packet.heads=doubles(H.heads);
    packet.stride=H.cash.length/nStates;
    if(w.pop.lit?.length===H.heads.length) packet.groupLit=doubles(w.pop.lit);
    else if(H.lit0) packet.lit0=doubles(H.lit0);
  }
  // Method aliases and retired steps use the shared production-method reader.
  // Steam checks use the entire original mix, even for a non-leading method.
  const rows=Buffer.allocUnsafe(w.buildings.length*21);
  let p=0;
  for(const bd of w.buildings) {
    const type=tables.buildings?.index.get(bd.type);
    if(type===undefined) continue;
    const m=bd.method==null?-1:tables.methods?.index.get(techId(tables,bd.method))??-1;
    p=rows.writeInt32LE(bd.state,p);
    p=rows.writeInt32LE(type,p);
    p=rows.writeInt32LE(m,p);
    p=rows.writeDoubleLE(bd.capacity,p);
    rows[p++]=tables.methods&&/steam/.test(bd.method)?1:0;
  }
  packet.buildings=rows.toString('base64',0,p);
  return packet;
}

export function* experience(ctx,computeSources) {
  const {world,tables}=ctx, R=world.research;
  const result=yield {phase:'experience',packet:experienceInputs(ctx)};
  if(result.lit!=null) apply(R.lit,result.lit);
  const pending=computeSources(world,tables);
  if(pending) yield* pending;
  apply(R.exp,result.exp);
}
