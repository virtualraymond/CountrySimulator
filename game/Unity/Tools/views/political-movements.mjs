import { MONTH_WEEKS } from '../core/state.js';
import { solOf } from '../core/people.js';
import { G, NG, L, NLG, V3STRATA } from '../core/politics/consts.js';
import { relevant } from '../core/politics/elections.js';
import { securityEffects } from '../core/politics/security.js';
import { movementFactor } from '../core/politics/loyalty.js';
import { nationUnrest } from '../core/politics/unrest.js';
import { AUTHORITY_COST, authorityOf, governanceOf } from '../core/politics/authority.js';
import { lawInfo } from '../core/politics/laws.js';
import { profInfo } from '../core/politics/inputs.js';
import { V3TYPE, PRESS_FACTOR, ensureMov, hasTech, movTable, movementStates } from '../core/politics/movements.js';

function encode(a) {
  if (!(a instanceof Float64Array)) a=Float64Array.from(a);
  return Buffer.from(a.buffer,a.byteOffset,a.byteLength).toString('base64');
}
function decode(data) {
  const b=Buffer.from(data,'base64');
  return new Float64Array(b.buffer,b.byteOffset,b.byteLength/8);
}

function packet(ctx,pin,M,T,info,states) {
  const {world:w,tables}=ctx,P=w.politics,W=ctx.scratch?.politicsWSPG;
  const techs=new Set();
  function collect(obj) {
    if (obj && typeof obj==='object') {
      if (obj.tech) techs.add(obj.tech);
      for (const v of Object.values(obj)) collect(v);
    }
  }
  collect(T.rows);
  const professions=profInfo(tables).ids.map(id=>{
    const type=V3TYPE[id]??id;
    // The movement table treats officers as upper, unlike the clout table.
    return {type,stratum:type==='officers'?'upper':V3STRATA[type]??'middle',rural:id==='farmers'||id==='cottagers'};
  });
  const nations=[];
  for (let n=0;n<states.length;n++) {
    if (!states[n].length) continue;
    const law=Array.from(P.law.subarray(n*NLG,(n+1)*NLG)),camp=P.campaign[n];
    const factor=loyal=>movementFactor(P.legitimacy?.[n]??50,P.taxPressure?.[n],law[L.COMBINATION],loyal);
    const list=M.list.filter(m=>m.nation===n).map(m=>{
      const pairs=[];
      if (m.share.length===pin.nS*pin.nP)
        for (let g=0;g<m.share.length;g++) if (m.share[g]!==0) pairs.push(g,m.share[g]);
      return {id:m.id,type:m.type,typeId:m.typeId,bornMonth:m.bornMonth,action:m.action,
        support:m.support,activism:m.activism,target:m.target,share:encode(pairs)};
    });
    nations.push({n,states:states[n],law,seen:Array.from(M.lawSeen.subarray(n*NLG,(n+1)*NLG)),
      campaign:typeof camp?.lg==='number'?[camp.lg,camp.target,[camp.lg,camp.target,camp.start].map(String).join(':')]:null,
      previous:M.campSeen[n],capacity:authorityOf(w,tables,n).capacity,press:PRESS_FACTOR[law[L.PRESS]],
      governance:governanceOf(tables,n),franchise:law[L.FRANCHISE],security:securityEffects(w,n),
      loyal:factor(true),radical:factor(false),unrest:nationUnrest(w,pin,n),
      relevant:G.filter((_,k)=>relevant(P,n*NG+k)),known:[...techs].filter(id=>hasTech(w,tables,n,id)),
      ig:Array.from({length:NG},(_,k)=>M.ig?.[n*NG+k]??[]),list});
  }
  return {nations,professions,cottager:profInfo(tables).cottagers??-1,week:w.week,months:P.months??0,
    weeks:MONTH_WEEKS[ctx.date.month]??4,nextId:M.nextId,recent:M.recent,failed:M.failed,cost:AUTHORITY_COST,
    laws:info.rowOf.map(group=>group.map(i=>info.rows[i].id)),
    types:T.rows.map((r,i)=>({...r,stances:T.stance[i].map(a=>Array.from(a))})),
    cols:[pin.heads,P.rad,P.loy,pin.lit,pin.expected,pin.city,pin.jobless,
      Float64Array.from({length:pin.nS*pin.nP},(_,g)=>solOf(w,g)),W,P.movementAcc].map(a=>a?encode(a):null)};
}

export function* politicalMovements(ctx,pin) {
  const {world:w,tables}=ctx,P=w.politics,T=movTable(tables),info=lawInfo(tables);
  if (!P||!T.rows.length||!info) return;
  const M=ensureMov(w),states=movementStates(w);
  const byId=new Map(M.list.map(m=>[m.id,m]));
  let result=yield {phase:'politicalMovements',packet:packet(ctx,pin,M,T,info,states)};
  const streams=new Map();
  while (result.draw!=null) {
    const rng=streams.has(result.draw)?streams.get(result.draw):ctx.rng?.stream('movements');
    streams.set(result.draw,rng);
    result=yield {phase:'politicalMovements',packet:{roll:rng?rng.next():null}};
  }
  for (const batch of result.batches) {
    const {n,campaign,changes,cuts,created,updated,ig}=batch,nation=tables.nations.rows[n]?.id??n;
    const reason=(m,act,amount,because)=>ctx.reason?.({kind:'politics',actor:{type:'nation',id:nation},
      act,target:{type:'movement',id:m.typeId},amount,because});
    for (const [id,activism] of changes) {
      const m=byId.get(id);
      m.activism=activism;
      if (m.share.length!==pin.nS*pin.nP) m.share=new Float64Array(pin.nS*pin.nP);
    }
    M.lawSeen.set(P.law.subarray(n*NLG,(n+1)*NLG),n*NLG);
    M.campSeen[n]=campaign;
    for (const [id,because] of cuts) {
      const m=byId.get(id);
      reason(m,m.action.kind+'_cancelled',AUTHORITY_COST,because);
      m.action=null;
    }
    for (const [id,type,support,popular,power] of created) {
      const m={id,nation:n,type,typeId:T.rows[type].id,born:w.week,bornMonth:P.months??0,
        share:new Float64Array(pin.nS*pin.nP),support:0,popular:0,strength:0,activism:0,target:0,targetLines:[],action:null,
        igSupport:new Float64Array(NG),influences:[],supports:[],revProgress:0};
      M.nextId=id+1;
      M.list.push(m);
      byId.set(id,m);
      reason(m,'movement_formed',support,[{factor:'popular_support',value:popular},{factor:'political_strength',value:power}]);
      ctx.alert?.({kind:'movement-formed',nation,movement:m.typeId});
    }
    if (!streams.has(n)) ctx.rng?.stream('movements');
    for (const {id,share,support,popular,strength,gone} of updated) {
      const m=byId.get(id),pairs=decode(share);
      m.share.fill(0);
      for (let i=0;i<pairs.length;i+=2) m.share[pairs[i]]=pairs[i+1];
      m.prevSupport=m.support;
      Object.assign(m,{support,popular,strength});
      if (gone) {
        m.gone=gone;
        reason(m,'movement_disbanded',support,[{factor:gone,value:1},{factor:'support',value:support}]);
      }
    }
    M.list=M.list.filter(m=>!(m.nation===n&&m.gone));
    for (const {id,detail,weights} of updated) if (detail) {
      const m=byId.get(id);
      Object.assign(m,detail);
      m.igSupport.set(weights);
    }
    M.ig??=[];
    for(let k=0;k<NG;k++) M.ig[n*NG+k]=ig[k];
  }
  M.failed=result.failed;
  M.recent=result.recent;
  P.rad.set(decode(result.rad));
  P.loy.set(decode(result.loy));
  if (result.acc) (P.movementAcc??=new Float64Array(pin.nS*4)).set(decode(result.acc));
}
