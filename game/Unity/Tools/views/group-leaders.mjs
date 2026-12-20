import {G,NG,L,NLG,LG,LG_IDS,LEADER,LEADER_NAMES,CLS} from '../core/politics/consts.js';
import {lawInfo,lawRow,classMap} from '../core/politics/laws.js';
import {lawOpen} from '../core/research/gates.js';
import {nationJobless,stateHeads} from '../core/politics/inputs.js';
import {grainRatio} from '../core/politics/groups.js';
import {appoint} from '../core/politics/elections.js';

export function* groupLeaders(ctx,pin,first) {
  const {world:w,tables}=ctx,p=w.politics,N=w.dims.nNations,K=w.dims.nGoods;
  const info=lawInfo(tables),rng=ctx.rng.stream('politics'),bk=w.trade?.book;
  const works=new Set(), grain=tables.goods.index.get('grain')??-1;
  if(!first)for(const b of tables.buildings?.rows??[]) {
    if(classMap(tables).get(b.id)!==CLS.WORKS)continue;
    const g=tables.goods.index.get(b.output);
    if(g!==undefined)works.add(g);
  }
  const tariff=step=>info.stance[info.rowOf[L.TARIFF][step]*NG]??0;
  const nations=[];
  for(let n=0;n<N;n++){
    const row={types:Array.from(p.leader.subarray(n*NG,(n+1)*NG)),
      retire:Array.from(p.retire.subarray(n*NG,(n+1)*NG)),low:tariff(0),high:tariff(2)};
    nations.push(row);
    if(first)continue;
    const total=(g,out)=>{
      let sum=0;
      if(bk&&g>=0)for(let m=0;m<N;m++)sum+=bk.year[((out?m:n)*N+(out?n:m))*K+g];
      return sum;
    };
    let worksIn=0,worksOut=0,imports=0,deaths=0,heads=0,arable=false,owe=0,own=0,service=0,tech=0;
    for(const g of works){worksIn+=total(g,false);worksOut+=total(g,true);}
    for(let g=0;g<K;g++)imports+=total(g,false);
    for(let s=0;s<pin.nS;s++)if(w.states.nation[s]===n){
      const h=stateHeads(pin,s);
      deaths+=h*pin.deathRate[s]; heads+=h;
      if(pin.arable[s])arable=true;
    }
    for(const b of w.credit?.bonds??[]){
      if(b.issuer===n)service+=b.face*(b.rate??0);
      if(b.holderType!=='bank')continue;
      if(b.issuer===n&&b.holder!==n)owe+=b.face;
      if(b.holder===n&&b.issuer!==n)own+=b.face;
    }
    const size=tables.techs?.rows.length??0;
    if(w.nations.tech)for(let t=0;t<size;t++)tech+=w.nations.tech[n*size+t];
    const target=lawRow(info,L.ECONOMIC_SYSTEM,3),clout=p.clout[n*NG+LG];
    Object.assign(row,{tech,imports,worksIn,worksOut,arable,owe,own,service,clout,
      open:clout>=.4&&target>=0&&lawOpen(w,tables,n,info.ids[target]),
      grainIn:total(grain,false),grainOut:total(grain,true),jobless:nationJobless(pin,w,n),
      mortality:heads>0?deaths/heads:0,revenue:w.nations.revenueYear?.[n]??0,
      land:p.law[n*NLG+L.LAND_REFORM],press:p.law[n*NLG+L.PRESS],combination:p.law[n*NLG+L.COMBINATION],
      ratio:grainRatio(w,pin,n),grain:Array.from(p.grainYear.subarray(n*4,n*4+4)),years:p.grainN});
  }
  const packet={first,nations,groups:NG,week:w.week,tech:!!(tables.techs&&w.nations.tech),
    leader:LEADER,laws:L,rng:Array.from(rng.s)};
  const result=yield {phase:'groupLeaders',packet};
  rng.s.set(result.rng);
  const actor=(n,g)=>({type:'group',id:G[g],nation:tables.nations.rows[n]?.id??n});
  let ri=0,si=0;
  for(let n=0;n<N;n++) {
    while(result.rules[ri]?.[0]===n){
      const [,g,lg,on,values]=result.rules[ri++];
      let changed=false;
      for(let step=0;step<info.nSteps[lg];step++){
        const k=(n*NG+g)*info.nL+info.rowOf[lg][step],value=values[step]??127;
        if(p.calc[k]!==value){p.calc[k]=value;changed=true;}
      }
      if(changed)ctx.reason({kind:'politics',actor:actor(n,g),act:'want',
        target:{type:'lawGroup',id:LG_IDS[lg]},amount:+on,because:[{factor:'test',value:on}]});
    }
    while(result.seats[si]?.[0]===n){
      const [,g,next,retire,fit]=result.seats[si++],k=n*NG+g;
      p.retire[k]=retire;
      if(!first&&p.governance?.[n]===1&&p.headGroup[n]===g&&p.rulers){
        appoint(w,n,g);p.rulers[n].ideology=LEADER_NAMES[g][next];
      }
      if(p.leader[k]===next)continue;
      p.leader[k]=next;
      if(!first)ctx.reason({kind:'politics',actor:actor(n,g),act:'leader',
        target:{type:'leader',id:LEADER_NAMES[g][next]},amount:next,because:[{factor:'fit',value:fit}]});
    }
  }
}
