import { meta } from '../core/pop/state.js';
import { COL, NCOL_FLOW, HOUSING } from '../core/pop/params.js';
import { foodBonus } from '../core/pop/starve.js';
import { pinOf } from '../core/pop/inputs.js';
import { solOf } from '../core/people.js';
import { partsOf, stepGroupsOf, stepRow } from '../core/pm.js';
import { recipeOf } from '../core/production.js';
import { conditionsOf, conditionsMult } from '../core/politics/workplace.js';
import { securityEffects } from '../core/politics/security.js';
import { fx } from '../core/politics/principles.js';
import { resizeMood } from '../core/politics/loyalty.js';

// Resolve recipes and external policy modifiers here. Preserve building and
// employee order when aggregating workplace mortality in the native pass.
export function vitalInputs({world:w,tables},I,C,mf) {
  const p=w.pop, h=w.households, m=meta(tables), ns=w.dims.nStates, np=m.nP;
  const flows=w.flows.pop;
  let buf=Buffer.allocUnsafe(8*(1+ns*(13+7*np))+4096), pos=0;
  const number=x=>{pos=buf.writeDoubleLE(x,pos);};
  number(mf);
  for (let s=0;s<ns;s++) {
    const n=w.states.nation[s], city=pinOf(w,tables,'cityShare',s);
    number(p.freeLand[s]); number(city===undefined ? C.cityShare[s] : city); number(C.svCity[s]);
    number(w.nations.housing[n]===HOUSING.CODES ? 1 : 0);
    number(securityEffects(w,n).mortality); number(w.politics?.unrest?.[s]??0);
    number(fx(w,n,'mortality')); number(foodBonus(w,n));
    number(w.health?.mort?.[n]??0); number(w.health?.mortW?.[n]??0);
    number(conditionsMult(w,n));
    number(flows[s*NCOL_FLOW+COL.BORN]); number(flows[s*NCOL_FLOW+COL.DIED]);
    for (let j=0;j<np;j++) {
      const g=s*np+j, o=g*3, fed=pinOf(w,tables,'fed',s,j), sol=pinOf(w,tables,'sol',s,j);
      number(p.n[o]); number(p.n[o+1]); number(p.n[o+2]); number(p.lit[g]); number(p.slum[g]);
      number(fed!==undefined ? fed : h.fE ? h.fE[g] : 1);
      number(sol!==undefined ? sol : h.wl?.[g]>0 ? solOf(w,g) : 5);
    }
  }
  if (tables.methodsteps) for (const b of w.buildings) {
    if (b.closed || b.plot || !Array.isArray(b.emp)) continue;
    const parts=partsOf(tables,b.method);
    if (!parts) continue;
    let extra=0;
    for (const key of stepGroupsOf(tables,parts.type))
      extra+=(parts[key] ? stepRow(tables,parts[key])?.mortality : 0)||0;
    const staff=recipeOf(tables,b).staff;
    for (let i=0;i<staff.length;i++) {
      if (!(b.emp[i]>0)) continue;
      const id=tables.professions?.rows[staff[i].prof]?.id, j=m.ids.indexOf(id);
      const risk=conditionsOf(b.type,id);
      if (j<0 || (!risk && !extra)) continue;
      if (pos+28>buf.length) {
        const next=Buffer.allocUnsafe(buf.length*2);
        buf.copy(next,0,0,pos); buf=next;
      }
      pos=buf.writeInt32LE(b.state*np+j,pos);
      number(extra); number(risk); number(b.emp[i]);
    }
  }
  return {data:buf.toString('base64',0,pos),states:ns,pw:Array.from(m.pw),
    city:m.prof.map(c=>c.city==='sv' ? 2 : c.city===1 && !c.ownHouse ? 1 : 0),
    births:m.prof.map(c=>c.births),to:m.prof.map((c,j)=>c.birthsTo==='hands' && m.ha>=0 ? m.ha : j)};
}

export function applyVital({world:w,tables},result) {
  const p=w.pop, np=meta(tables).nP, flows=w.flows.pop;
  const buf=Buffer.from(result.data,'base64');
  let pos=0;
  const number=()=>{const v=buf.readDoubleLE(pos);pos+=8;return v;};
  const survivors=new Float64Array(np);
  for (let s=0;s<w.dims.nStates;s++) {
    const start=s*np;
    for (let g=start;g<start+np;g++) {
      const o=3*g, before=p.n[o]+p.n[o+1]+p.n[o+2];
      p.dRate[g]=number();
      const after=survivors[g-start]=number();
      if (before>0) resizeMood(w.politics,g,before,after);
    }
    flows[s*NCOL_FLOW+COL.BORN]=number();
    flows[s*NCOL_FLOW+COL.DIED]=number();
    for (let g=start;g<start+np;g++) {
      const before=survivors[g-start], born=number(), o=3*g;
      resizeMood(w.politics,g,before,before+born,born);
      p.n[o]=number(); p.n[o+1]=number(); p.n[o+2]=number();
    }
  }
  if (pos!==buf.length) throw Error('Vital result size mismatch');
}
