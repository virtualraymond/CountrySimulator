import {HOLDER} from '../core/money.js';
import {labourParams} from '../core/labour/params.js';
import {settle} from '../core/labour/plots.js';

const encode=a=>Buffer.from(a.buffer,a.byteOffset,a.byteLength).toString('base64');
const decode=(a,text)=>Buffer.from(text,'base64').copy(Buffer.from(a.buffer,a.byteOffset,a.byteLength));

export function labourRecordInputs({world:w,tables,date}) {
  const l=w.labour, h=w.households;
  const packet={vaMonth:encode(l.vaMonth),wbMonth:encode(l.wbMonth)};
  // One row for each open non-plot building. Multi-owner rows append the
  // levels and a treasury flag for every share, preserving summation order.
  let length=0;
  for(const b of w.buildings) if(!b.plot && !b.closed)
    length+=24+(b.shares?.length>1?9*b.shares.length:0);
  const rows=Buffer.allocUnsafe(length);
  let p=0;
  const notes=[];
  for(const b of w.buildings) {
    if(b.plot) continue;
    if(!b.closed) {
      const count=b.shares?.length>1?b.shares.length:b.ownerType===HOLDER.TREASURY?-1:0;
      p=rows.writeInt32LE(b.state,p);
      p=rows.writeInt32LE(count,p);
      p=rows.writeDoubleLE(b.acct?.profit??0,p);
      p=rows.writeDoubleLE(b.acct?.wages??0,p);
      if(count>0) for(const share of b.shares) {
        rows[p++]=share.type===HOLDER.TREASURY && share.heldBy==null?1:0;
        p=rows.writeDoubleLE(share.lv,p);
      }
    }
    if(date.monthEnd && Array.isArray(b.emp) && (b.excessMonth||b.quitMonth||b.poachedMonth))
      notes.push([b.id,b.emp,b.excessMonth||0,b.quitMonth||0,b.poachedMonth||0,b.wage,b.poachFrom]);
  }
  packet.rows=rows.toString('base64');
  if(!date.monthEnd) return packet;
  packet.notes=notes;
  packet.months=l.months;
  for(const key of ['va12','wb12','unemp']) packet[key]=encode(l[key]);
  if(l.plotIn) for(const key of ['plotIn','plotOut','plotQuit','plotWage']) packet[key]=encode(l[key]);
  const {nP,sv}=labourParams(tables);
  if(sv>=0){
    packet.svLast=encode(l.svLast);
    packet.servants=encode(Float64Array.from(l.svLast,(_,s)=>l.hired[s*nP+sv]));
  }
  packet.jobless=encode(h.jobless);
  packet.labour=encode(h.labour);
  packet.nation=Array.from(w.states.nation);
  return packet;
}

export function applyLabourRecords(ctx,result) {
  const w=ctx.world,l=w.labour;
  decode(l.vaMonth,result.vaMonth);
  decode(l.wbMonth,result.wbMonth);
  if(result.months==null) return;
  for(const event of result.events) {
    if(event.actor) ctx.reason(event);
    else ctx.alert(event);
  }
  for(const b of w.buildings) if(!b.plot && Array.isArray(b.emp)) {
    b.excessMonth=0; b.quitMonth=0; b.poachedMonth=0; b.firedMonth=0; b.poachFrom=0;
  }
  if(l.plotIn) { l.plotIn.fill(0); l.plotOut.fill(0); l.plotQuit.fill(0); }
  decode(l.va12,result.va12);
  decode(l.wb12,result.wb12);
  if(result.svLast!=null) decode(l.svLast,result.svLast);
  // Moving families also updates cash, qualifications and political mood.
  // The jobless and labour totals used by the crossing check stay unchanged.
  settle(ctx);
  l.months=result.months;
  for(const alert of result.alerts) ctx.alert(alert);
  decode(l.unemp,result.unemp);
}
