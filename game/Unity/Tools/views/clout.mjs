import { NG, NLG, L, V3TYPE, V3STRATA, V3_FARM } from '../core/politics/consts.js';
import { profInfo } from '../core/politics/inputs.js';
import { allocatePolitics, confidenceLoss, electionStep, updateGovernment } from '../core/politics/elections.js';
import { securityEffects } from '../core/politics/security.js';
import { pressure } from '../core/politics/loyalty.js';
import { cloutAdd } from '../core/progress/health.js';
import { knows } from '../core/research/gates.js';

function encode(columns) {
  const chunks=[];
  for (const column of columns) if (column) {
    const a=column instanceof Float64Array?column:Float64Array.from(column);
    chunks.push(Buffer.from(a.buffer,a.byteOffset,a.byteLength));
  }
  return Buffer.concat(chunks).toString('base64');
}

function countInputs({world:w,tables,scratch},pin) {
  const P=w.politics, h=w.households, {nNations:N}=w.dims;
  const laws=[L.LAND_REFORM,L.EDUCATION,L.BUREAUCRACY,L.CHURCH_AND_STATE,L.PRESS,L.FRANCHISE,L.ECONOMIC_SYSTEM];
  const policy=new Float64Array(N*22);
  for (let n=0;n<N;n++) {
    const sec=securityEffects(w,n), health=cloutAdd(w,n);
    policy.set([...laws.map(l=>P.law[n*NLG+l]),P.cabinet[n],w.schools?.level?.[n]??0,w.schools?.size?.[n]??0,
      w.health?.food?.[n]??0,confidenceLoss(P,n),sec.landowners,sec.armed,sec.petty,sec.officers,
      health?.group??-1,health?.value??0,...['S-PT12','S-PT5','S-ED4','S-PT10'].map(id=>+knows(w,tables,n,id))],22*n);
  }
  const professions=profInfo(tables).ids.map(id=>{
    const type=V3TYPE[id]??'';
    return [id,type,V3STRATA[type]??'lower',V3_FARM[id]??0];
  });
  const extra=[h.wl,w.health?.solAdd,h.fE,P.rad,P.loy,P.fix?.sol,P.fix?.lit,P.fix?.city,P.fix?.clout,scratch.localSupport];
  return {week:w.week,professions,mods:P.orgMods,boosts:P.orgMult??[],optional:extra.map(Boolean),
    data:encode([policy,w.states.nation,pin.heads,pin.lit,pin.city,...extra])};
}

function reader(result) {
  const b=Buffer.from(result.data,'base64');
  let pos=0;
  function read(a) {
    b.copy(Buffer.from(a.buffer,a.byteOffset,a.byteLength),0,pos,pos+a.byteLength);
    pos+=a.byteLength;
    return a;
  }
  function num() {const v=b.readDoubleLE(pos);pos+=8;return v;}
  function entries() {
    const obj={}, count=b[pos++];
    for(let i=0;i<count;i++) {
      const n=b[pos++], key=b.toString('utf8',pos,pos+n);
      pos+=n;
      obj[key]=num();
    }
    return obj;
  }
  function done() { if(pos!==b.length)throw Error('Clout packet size mismatch'); }
  return {read,num,entries,done};
}

export function* cloutNative(ctx,pin) {
  const {world:w,scratch}=ctx, P=w.politics, {nNations:N,nStates:S}=w.dims;
  const size=N*NG, local=S*pin.nP*NG;
  if (!P.party) allocatePolitics(P,N);
  P.taxPressure=Uint8Array.from({length:N},(_,n)=>pressure(w,n));
  const count=reader(yield {phase:'clout',packet:countInputs(ctx,pin)});
  count.read(P.lean);
  count.read(scratch.localSupport??=new Float64Array(local));
  count.read(P.supporters);
  const ballots=count.read(new Float64Array(size));
  P.cloutDetail=Array.from({length:size},()=>({
    professions:count.entries(),effects:count.entries(),wealth:count.num(),
    election:0,modifier:count.num(),bonuses:count.entries()
  }));
  count.done();

  // Election rolls use the existing politics stream in nation order. Only the
  // elected strengths change between the count and the final distribution.
  const elected=new Uint8Array(N);
  if(ctx.rng)for(let n=0;n<N;n++)elected[n]=+electionStep(ctx,n,ballots);
  const shares=reader(yield {phase:'cloutShares',packet:{data:encode([P.elected])}});
  shares.read(P.clout);
  shares.read(P.weightS);
  scratch.politicsWPG=shares.read(new Float64Array(size*pin.nP));
  scratch.politicsWSPG=shares.read(new Float64Array(local));
  shares.done();
  for(let k=0;k<size;k++)P.cloutDetail[k].election=P.elected[k];
  for(let n=0;n<N;n++)updateGovernment(ctx,n,!!elected[n]);
  if(P.memberShares?.length!==local)P.memberShares=new Float64Array(local);
  P.memberShares.set(scratch.localSupport);
}
