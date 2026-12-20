import { meta } from '../core/pop/state.js';
import { ports } from '../core/trade/legs.js';
import { portLevelsOf } from '../core/pop/disease.js';
import { homeProspects, mobility, UNREACHABLE } from '../core/pop/migration.js';
import { canMigrate } from '../core/labour/landReform.js';
import { yearOf, sailWeeks } from '../core/pop/abroad.js';

export function* emigration({world:w,tables,date},I,mf,LW,exits) {
  const m=meta(tables), S=w.dims.nStates, P=m.nP, R=m.nR, p=w.pop;
  const levels=portLevelsOf(w,tables), steam=ports(w,tables).steam;
  const columns=[], active=!!p.switch.overseas, routes=[];
  for(let t=0;t<S;t++) if(levels[t]>0 && tables.states.rows[t].seaZone) {
    const powered=steam[t]===1;
    routes.push({t,level:levels[t],steam:powered,sail:Array.from({length:R},(_,r)=>sailWeeks(w,tables,t,r,powered))});
  }
  const memories=active?[p.abroad,p.abroad5,p.abroad10,p.arrived]:[];
  columns.push(...memories);
  const plan=active && routes.length>0 && R>0 && p.ref.handWage>0;
  if(plan) {
    const home=new Float64Array(S*P), move=new Float64Array(S*P);
    for(let s=0;s<S;s++) for(let j=0;j<P;j++) {
      const g=s*P+j;
      if(p.n[g*3+1]>0 && canMigrate(w,tables,w.states.nation[s],j===m.co,true)) {
        home[g]=homeProspects(w,tables,I,s,j);
        move[g]=mobility(w,tables,I,s,j);
      }
    }
    columns.push(p.n,I.u,home,move,I.wage,w.households.cash,w.states.nation,m.wageMult);
    for(const {t} of routes) columns.push(Float64Array.from({length:S},(_,s)=>LW[s*S+t]));
  }
  const data=Buffer.concat(columns.map(col=>{
    const a=col instanceof Float64Array?col:Float64Array.from(col);
    return Buffer.from(a.buffer,a.byteOffset,a.byteLength);
  })).toString('base64');
  const packet={S,P,R,ha:m.ha,year:yearOf(date),mf,plan,hand:p.ref.handWage,limit:UNREACHABLE,
    profiles:m.regions.map(r=>r.prof),sizes:memories.map(a=>a.length),routes,data};
  const result=yield {phase:'emigration',packet};
  const bytes=Buffer.from(result.data,'base64');
  const values=new Float64Array(bytes.buffer,bytes.byteOffset,bytes.length/8);
  let at=0;
  for(const col of memories) { col.set(values.subarray(at,at+col.length)); at+=col.length; }
  for(const e of result.exits) exits.push(e);
  return values.slice(at);
}
