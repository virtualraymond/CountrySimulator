import { labourParams } from '../core/labour/params.js';
import { linesOf, workers } from '../core/labour/market.js';
import { openCap } from '../core/state.js';

// Keep the host's dense row numbering on the wire. Consumers index staff and
// peasant pools by global state, so expand just those columns on return.
export function* siteCapacity(ctx,nT,h,local) {
  const {world:w,tables}=ctx, lp=labourParams(tables), P=lp.nP, S=w.dims.nStates;
  const H=w.households, L=w.labour, emp=ctx.scratch?.emp, asked=emp?.req;
  const states=[], index=new Int32Array(S);
  for(let s=0;s<S;s++) if(w.states.nation[s]===h) {
    index[s]=states.length;
    states.push(s);
  }
  const liveST=new Float64Array(local.cells),staffSP=new Float64Array(S*Math.max(1,P)),peasants=new Float64Array(S);
  if(!states.length) return {liveST,staffSP,peasants};

  let bytes=Buffer.allocUnsafe(4096),pos=0;
  const reserve=n=>{
    if(pos+n<=bytes.length) return;
    const next=Buffer.allocUnsafe(Math.max(pos+n,bytes.length*2));
    bytes.copy(next,0,0,pos);
    bytes=next;
  };
  const int=x=>{pos=bytes.writeInt32LE(x,pos);};
  const num=x=>{pos=bytes.writeDoubleLE(x,pos);};
  const recipeAt=local.recipes.site;
  for(const site of local.sites) {
    if(site.done||site.abandoned||site.retool) continue;
    const lines=P>0?recipeAt(site).staff:[];
    reserve(20+12*lines.length);
    const type=tables.buildings.index.get(site.type);
    int(index[site.state]);int(type===undefined?-1:local.offset[site.state]+type);
    num(site.size);int(lines.length);
    for(const x of lines) {int(x.prof);num(x.perCap);}
  }
  reserve(4);int(-1);

  if(P>0&&H?.employed&&L) for(const b of local.indices) {
    const bd=w.buildings[b];
    if(bd.plot||bd.closed||bd.mothballed||!(bd.capacity>0)) continue;
    const open=openCap(bd);
    if(!(open>0)) continue;
    const lines=linesOf(tables,lp,bd);
    reserve(32+20*lines.length);
    int(index[bd.state]);int(lines.length);
    if(!asked) {num(bd.capacity);num(open);num(bd.runPlan??Infinity);}
    for(let j=0;j<lines.length;j++) {
      int(lines[j].p);
      if(asked) {num(asked[b]?.[j]??0);num(emp.got?.[b]?.[j]??0);}
      else {num(lines[j].perCap);num(Array.isArray(bd.emp)?bd.emp[j]??0:0);}
    }
  }
  reserve(4);int(-1);

  const stock=w.pop?.qualifications;
  if(!lp.test&&lp.co>=0&&H?.employed&&L) for(const s of states) {
    if(!(L.plotWage?.[s]>0)) continue;
    reserve(20+24*P+(stock?8*P*P:0));
    int(index[s]);num(L.coOwnS?.[s]??0);num(L.crewPeas?.[s]??0);
    for(let p=0;p<P;p++) {
      const g=s*P+p;
      num(workers(w,lp,s,p));num(H.employed[g]);num(H.onPlot?.[g]??0);
    }
    if(stock) for(let i=s*P*P;i<(s+1)*P*P;i++) num(stock[i]);
  }
  const packet={nT,states:states.length,P,asked:!!asked,stock:!!stock,generic:lp.generic,
    co:lp.co,sv:lp.sv,ha:lp.ha,wp:Array.from(lp.WP),pw:Array.from(lp.PW),donors:lp.donors,
    data:bytes.toString('base64',0,pos)};
  const {data}=yield {phase:'siteCapacity',packet};
  const result=Buffer.from(data,'base64');
  const values=new Float64Array(result.buffer,result.byteOffset,result.length/8);
  liveST.set(values.subarray(0,local.cells));
  let at=local.cells;
  for(const s of states) {
    staffSP.set(values.subarray(at,at+P),s*P);
    at+=P;
    peasants[s]=values[at++];
  }
  return {liveST,staffSP,peasants};
}
