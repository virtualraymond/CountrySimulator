import { labourParams } from '../core/labour/params.js';
import { linesOf, crewWkOf } from '../core/labour/market.js';
import { landReformOf } from '../core/labour/landReform.js';
import { moveFamilies } from '../core/labour/plots.js';
import { updateQualifications } from '../core/pop/qualifications.js';
import { HOLDER } from '../core/money.js';

const active=b=>!b.plot&&!b.mothballed&&!b.closed&&b.capacity>0;
export function matchingInputs(ctx) {
  const {world:w,tables:t}=ctx, lp=labourParams(t), l=w.labour, h=w.households, e=ctx.scratch.emp;
  const P=lp.nP, S=w.dims.nStates, pop=w.pop?.on?w.pop:null, skilled=!!pop&&!lp.test;
  if(skilled&&!pop.qualifications) {
    for(let s=0;s<S;s++) for(let p=0;p<P;p++) for(const q of lp.openingDonors[p]) {
      const held=l.from[(s*P+p)*P+q];
      if(held>0&&lp.WP[q])moveFamilies(ctx,s,q,p,held);
    }
    updateQualifications(w,t,lp,0);
  }
  const crews=new Float64Array(S);
  if(lp.test&&lp.ha>=0)for(const site of w.sites??[])
    if(!site.done&&!site.abandoned)crews[site.state]+=crewWkOf(site)*lp.CREW;
  const adults=pop?.n?.length===h.heads.length*3;
  let buf=Buffer.allocUnsafe(S*P*64+w.buildings.length*160+4096),i=0;
  function reserve(len) {
    if(i+len<=buf.length)return;
    const next=Buffer.allocUnsafe(Math.max(buf.length*2,i+len));
    buf.copy(next,0,0,i);buf=next;
  }
  const num=v=>{i=buf.writeDoubleLE(v,i);},int=v=>{i=buf.writeInt32LE(v,i);};
  for(let p=0;p<P;p++) {num(lp.PW[p]);num(lp.PART[p]/lp.HPS);}
  for(let s=0;s<S;s++) {
    reserve(48+32*P+8*P*P);
    num(l.plotWage[s]);num(l.coOwnS?.[s]??0);num(landReformOf(w,t,s).quotaWeek);num(crews[s]);
    for(let p=0;p<P;p++) {
      const g=s*P+p, ages=h.startAges;
      num(adults?pop.n[3*g+1]:h.heads[g]);
      num(!adults&&ages&&ages[3*g]+ages[3*g+1]+ages[3*g+2]>0?ages[3*g+1]:-1);
      num(h.onPlot[g]);num(h.svcWant[g]);
    }
    if(skilled)for(let j=s*P*P;j<(s+1)*P*P;j++)num(pop.qualifications[j]);
  }
  for(let b=0;b<w.buildings.length;b++) {
    const bd=w.buildings[b];
    if(!active(bd))continue;
    const lines=linesOf(t,lp,bd);
    reserve(96+44*lines.length);
    int(b);int(bd.state);
    int(bd.ownerType===HOLDER.TREASURY||t.buildings?.rows[t.buildings.index.get(bd.type)]?.public===true?1:0);
    num(bd.wage);num(bd.quitMonth);num(bd.poachedMonth);num(bd.poachFrom);
    num(bd.hireRate);int(bd.hireFail??0);int(bd.vacWk??-1);
    int(lines.length);
    for(let j=0;j<lines.length;j++) {
      int(lines[j].p);num(lines[j].lad);num(bd.emp[j]);num(e.req[b][j]);num(e.need[b][j]);num(e.full[b][j]);
    }
  }
  return {S,P,skilled,adults:!!adults,test:lp.test,co:lp.co,sv:lp.sv,ha:lp.ha,wp:Array.from(lp.WP,Boolean),
    donors:lp.donors.map(a=>Array.from(a)),allocation:(pop?lp.donors:lp.openingDonors).map(a=>Array.from(a)),
    data:buf.toString('base64',0,i)};
}

export function applyMatching(ctx,result) {
  const {world:w,tables:t}=ctx,lp=labourParams(t),L=w.labour,H=w.households,e=ctx.scratch.emp;
  const P=lp.nP,S=w.dims.nStates,buf=Buffer.from(result.data,'base64');
  let i=0;
  const num=()=>{const v=buf.readDoubleLE(i);i+=8;return v;},int=()=>{const v=buf.readInt32LE(i);i+=4;return v;};
  L.crewPeas??=new Float64Array(S);L.crewLab??=new Float64Array(S);L.quotaHit??=new Uint8Array(S);
  L.crewFill??=new Float64Array(S);
  L.from.fill(0);
  for(let s=0;s<S;s++) {
    e.crewNeed[s]=num();e.crewGot[s]=L.crewLab[s]=num();L.crewPeas[s]=num();L.crewFill[s]=num();
    e.svNeed[s]=num();e.svGot[s]=num();L.quotaHit[s]=int();
    for(let p=0;p<P;p++) {
      const g=s*P+p;
      H.onPlot[g]=num();L.plotOut[s]+=num();e.J[g]=num();
    }
    for(let j=int();j>0;j--)L.from[s*P*P+int()]=num();
    for(let j=int();j>0;j--)moveFamilies(ctx,s,int(),int(),num());
  }
  while(i<buf.length) {
    const b=int(),bd=w.buildings[b];
    bd.quitMonth=num();bd.poachedMonth=num();bd.poachFrom=num();
    for(let j=0;j<bd.emp.length;j++){bd.emp[j]=num();e.got[b][j]=num();}
    const flags=int();
    if(flags&1)bd.hiredWk=w.week;
    if(flags&2)bd.vacWk=int();
    if(flags&4){bd.hireRate=num();bd.hireFail=int();}
    if(flags&8)bd.hireWait=4;
    if(flags&16) {
      const amount=num(),got=num();
      ctx.reason({kind:'hire',actor:{type:'building',id:bd.id},act:'fail',amount,
        because:[{factor:'openings',value:amount},{factor:'jobseekers',value:got},{factor:'hire_rate',value:bd.hireRate}]});
    }
  }
}
