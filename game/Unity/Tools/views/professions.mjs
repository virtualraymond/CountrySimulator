import {meta} from '../core/pop/state.js';
import {slotsOf,MAX_SLOTS} from '../core/pop/professions.js';
import {lowerJobs} from '../core/pop/inputs.js';
import {familyTake,moveGroup} from '../core/pop/move.js';
import {stepOf} from '../core/labour/landReform.js';
import {NLG,L} from '../core/politics/consts.js';
import {techId} from '../core/pm.js';
import {HOLDER} from '../core/money.js';
import {foundingShare,gentryShare} from '../core/finance/dividends.js';

const encode=a=>Buffer.from(a.buffer,a.byteOffset,a.byteLength).toString('base64');
const decode=(a,text)=>Buffer.from(text,'base64').copy(Buffer.from(a.buffer,a.byteOffset,a.byteLength));

export function professionInputs(ctx,I,mf) {
  const {world:w,tables}=ctx,p=w.pop,M=meta(tables),states=w.dims.nStates;
  // Keep the same slot indices as the browser's saved profNoted column.
  const packet={states,mf,slots:slotsOf(tables),width:MAX_SLOTS,pw:encode(M.pw),
    n:encode(p.n),lit:encode(p.lit),poor:encode(p.poorMonths),qual:p.qualifications?encode(p.qualifications):null,
    land:encode(p.freeLand),prior:encode(p.profNoted),cash:encode(w.households.cash),
    laws:[],schools:[],owners:[]};
  if(!p.qualifications&&p.capitalistQualifications) packet.legacy=encode(p.capitalistQualifications);
  if(w.households.wl) packet.wealth=encode(Float64Array.from(w.households.wl));
  for(const key of ['wage','wfh','plotIncome','spendWeek','u','openings','level']) packet[key]=encode(I[key]);
  for(let s=0;s<states;s++) {
    const nation=w.states.nation[s];
    packet.laws.push([w.nations.landReform?.[nation]??3,stepOf(w,tables,nation),
      w.politics?.law?.[nation*NLG+L.CHURCH_AND_STATE]===2]);
  }
  for(const b of w.buildings) {
    if(b.type==='university'&&!b.closed&&!b.mothballed)
      packet.schools.push([b.state,b.method&&techId(tables,b.method),b.levels??b.capacity,b.staffFill??1]);
    if((M.pr<0&&M.ge<0)||b.plot||b.closed||b.bankHeld||!(b.levels>0)) continue;
    const home=w.states.nation[b.state];
    for(const h of b.shares??[]) {
      if(h.type!==HOLDER.OWNERS||h.heldBy!=null) continue;
      const s=h.id===home?b.state:tables.states.index.get(tables.nations.rows[h.id].capital);
      if(s!=null) packet.owners.push([s,h.lv,foundingShare(w,b,h.id),gentryShare(b.type,w.nations.econ[h.id])]);
    }
  }
  return packet;
}

export function applyProfessions(ctx,result) {
  const {world:w,tables}=ctx,p=w.pop,M=meta(tables),slots=slotsOf(tables),P=M.nP;
  if(!p.qualifications) {
    p.qualifications=new Float64Array(p.lit.length*P);
    delete p.capitalistQualifications;
  }
  decode(p.qualifications,result.qual);
  decode(p.poorMonths,result.poor);
  decode(p.freeLand,result.land);
  const data=Buffer.from(result.moves,'base64');
  let moved=0,pos=0;
  const number=()=>{pos+=8;return data.readDoubleLE(pos-8);};
  while(pos<data.length) {
    const k=data.readInt32LE(pos);pos+=4;
    const s=Math.floor(k/MAX_SLOTS),r=slots[k%MAX_SLOTS],flags=data[pos++];
    if(flags&1) {
      const take=[number(),number(),number()];
      moved+=moveGroup(ctx,s*P+r.from,s*P+r.to,take,{litOne:!!r.litOne});
    }
    if(flags&2) {
      const amount=number(),gap=number(),open=number();
      p.profNoted[k]=amount>0?amount:0;
      ctx.reason({kind:'profession',actor:{type:'state',id:tables.states.rows[s].id},act:r.act,
        target:{type:'profession',id:M.ids[r.to]},amount,
        because:[{factor:'wage_gap',value:gap},{factor:'openings',value:open},{factor:'rule',value:r.rule},
          {factor:'from',value:M.ids[r.from]}]});
    }
  }
  // Lower jobs use the remaining families after the main move sequence.
  for(const e of lowerJobs(ctx)) {
    const g=e.s*P+e.p;
    moved+=moveGroup(ctx,g,e.s*P+e.q,familyTake(w,g,e.workers/M.pw[e.p]));
  }
  return moved;
}
