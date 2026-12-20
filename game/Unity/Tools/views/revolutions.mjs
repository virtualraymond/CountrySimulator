import '../core/politics/revolution.js'; // L11 card choices
import { openCard } from '../core/events/cards.js';
import { ensureMov, movTable } from '../core/politics/movements.js';
import { securityEffects } from '../core/politics/security.js';
import { profInfo } from '../core/politics/inputs.js';
import { NG } from '../core/politics/consts.js';

const encode=a=>Buffer.from(Float64Array.from(a).buffer).toString('base64');
function uprising(ctx,n,m) {
  const {world:w,tables}=ctx,p=w.politics,P=profInfo(tables).nP;
  const states=[],edges=[],values=[];
  for (let s=0;s<w.dims.nStates;s++) if (w.states.nation[s]===n) states.push(s);
  const owned=new Set(states);
  for (const leg of tables.legs?.rows??[]) {
    const a=tables.states.index.get(leg.from), b=tables.states.index.get(leg.to);
    if (owned.has(a) && owned.has(b)) edges.push([a,b]);
  }
  for (let j=0;j<P*NG;j++) values.push(p.lean[n*P*NG+j]);
  for (const s of states) {
    for (let g=0;g<NG;g++) values.push(p.weightS[s*NG+g]);
    values.push(p.revAcc?.[s]??0);
    for (let j=s*P;j<(s+1)*P;j++) values.push(p.rad[j],p.revAcc?p.headsPrev[j]:0);
  }
  return {states,edges,P,NG,support:m.support,influences:m.influences,supports:m.supports,
    igSupport:m.igSupport?Array.from(m.igSupport):[],data:encode(values)};
}

function* fire(ctx,n,m,M,alert,reason) {
  const w=ctx.world,p=w.politics,packet=uprising(ctx,n,m);
  const {states,rebels,cooldown,data}=yield {phase:'revolutions',packet};
  p.revCool[n]=w.week+cooldown;
  const bytes=Buffer.from(data,'base64');
  const values=new Float64Array(bytes.buffer,bytes.byteOffset,bytes.length/8);
  let i=0;
  for (const s of packet.states) {
    if (p.revAcc) p.revAcc[s]=values[i];
    i++;
    p.rad.set(values.subarray(i,i+packet.P),s*packet.P);
    i+=packet.P;
  }
  if (i!==values.length) throw Error('Revolution result size mismatch');
  (M.uprising??=[])[n]={movement:m.typeId,states,week:w.week};
  alert('revolution',m);
  reason('revolution',m.support,[{factor:'activism',value:m.activism},{factor:'support',value:m.support},
    {factor:'states',value:states.length}]);
  openCard(ctx,{event:'L11',nation:n,unit:{rebels,movement:m.id,typeId:m.typeId,states},kind:'situation'});
  M.rev[n]=null;
  p.rev[n]=0;
}

export function* revolutions(ctx) {
  const {world:w,tables}=ctx,p=w.politics,M=ensureMov(w);
  if (!M || !movTable(tables).rows.length) return;
  const byId=new Map(M.list.map(m=>[m.id,m]));
  const packet={week:w.week,movements:M.list.map(m=>[m.nation,m.id,m.activism]),
    nations:Array.from({length:w.dims.nNations},(_,n)=>{
      const r=M.rev[n];
      return [r?.id??null,r?.last??0,r?.progress??0,p.revCool[n],securityEffects(w,n).revolution];
    })};
  const {rows}=yield {phase:'revolutions',packet};
  for (const {n,stop,id,start,last,progress,percent,trigger} of rows) {
    const nation=tables.nations.rows[n]?.id??n;
    const alert=(kind,m)=>ctx.alert({kind,nation,movement:m.typeId});
    const reason=(act,amount,because)=>ctx.reason({kind:'event',actor:{type:'nation',id:nation},
      act,target:{type:'event',id:'L11'},amount,because});
    if (stop) {
      const prior=M.rev[n], old=byId.get(prior.id);
      reason('organising_stopped',prior.progress,[{factor:old?'activism':'disbanded',value:old?old.activism:1}]);
      M.rev[n]=null;
      p.rev[n]=0;
    }
    if (id==null) continue;
    const m=byId.get(id);
    if (start) {
      M.rev[n]={id,typeId:m.typeId,progress:0,last:w.week};
      alert('revolution-brewing',m);
      reason('brewing',m.activism,[{factor:'activism',value:m.activism},{factor:'support',value:m.support}]);
    }
    M.rev[n].last=last;
    M.rev[n].progress=progress;
    p.rev[n]=percent;
    if (trigger) yield* fire(ctx,n,m,M,alert,reason);
  }
}
