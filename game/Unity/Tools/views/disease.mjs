import { meta } from '../core/pop/state.js';
import { COL, NCOL_FLOW } from '../core/pop/params.js';
import { takeOut } from '../core/pop/move.js';
import { portLevelsOf } from '../core/pop/disease.js';
import { legGraph } from '../core/trade/legs.js';
import { OVERSEAS } from '../core/trade/overseas.js';

// City data is a monthly snapshot. Send ages and adjacency only for states
// that were active on entry. A newly infected state cannot spread this month.
export function diseaseInputs({world:w,tables,rng},C,weeks) {
  const {nStates:ns,nGoods:ng}=w.dims, m=meta(tables), p=w.pop, graph=legGraph(tables);
  const ports=portLevelsOf(w,tables), overseas=w.continent?.overseas, routes=w.trade?.routes??[];
  const lots=overseas ? ng*4 : 0;
  let active=0;
  for (const left of p.cholera) if (left>0) active++;
  const buf=Buffer.allocUnsafe(m.nR*(16+lots*8)+ns*64+active*(12+24*m.nP)+
    (active ? graph.adjTo.length*4+routes.length*8 : 0));
  let pos=0;
  const number=x=>{pos=buf.writeDoubleLE(x,pos);};
  const integer=x=>{pos=buf.writeInt32LE(x,pos);};
  for (let r=0;r<m.nR;r++) {
    number(p.regionChol[r]); number(m.regions[r].prof?.chol??0);
    if (overseas) for (let g=0;g<ng;g++) for (let k=0;k<4;k++) {
      const h=((w.week-k)%OVERSEAS.RING+OVERSEAS.RING)%OVERSEAS.RING;
      const j=(r*ng+g)*OVERSEAS.RING+h;
      number(overseas.shipped[j]+overseas.bought[j]);
    }
  }
  for (let s=0;s<ns;s++) {
    number(p.pressure[s]); number(p.portAcc[s]); number(w.nations.quarantine[w.states.nation[s]]??0);
    number(C.Pr[s]); number(C.Ps[s]);
    integer(p.cholera[s]); integer(p.immune[s]);
    buf[pos++]=graph.seaZone[s]>=0 && ports[s]>0 ? 1 : 0;
    if (!(p.cholera[s]>0)) continue;
    number(C.svCity[s]);
    for (let i=s*m.nP*3;i<(s+1)*m.nP*3;i++) number(p.n[i]);
    integer(graph.adjStart[s+1]-graph.adjStart[s]);
    for (let j=graph.adjStart[s];j<graph.adjStart[s+1];j++) integer(graph.adjTo[j]);
  }
  if (active) for (const r of routes) {
    if (!r.sea || r.sea.region!=null || !(r.flow>0) || r.src===r.dst) continue;
    if (!(p.cholera[r.src]>0 || p.cholera[r.dst]>0)) continue;
    integer(r.src); integer(r.dst);
  }
  return {data:buf.toString('base64',0,pos),states:ns,regions:m.nR,week:w.week,weeks,lots,
    city:m.prof.map(x=>x.city==='sv' ? 2 : x.city===1 ? 1 : 0),rng:Array.from(rng.stream('population').s)};
}

export function applyDisease(ctx,result) {
  const {world:w,tables}=ctx, p=w.pop, rows=tables.states.rows;
  const buf=Buffer.from(result.data,'base64');
  let pos=0;
  const number=()=>{const x=buf.readDoubleLE(pos);pos+=8;return x;};
  const integer=()=>{const x=buf.readInt32LE(pos);pos+=4;return x;};
  for (let r=0;r<p.regionChol.length;r++) p.regionChol[r]=number();
  const abar=number();
  for (let s=0;s<w.dims.nStates;s++) {
    const high=buf[pos++];
    if (high && !p.pressHigh[s]) ctx.alert({kind:'disease-pressure',state:rows[s].id,pressure:p.pressure[s],abar});
    p.pressHigh[s]=high;
  }
  const states=result.active;
  for (let i=0;i<states;i++) {
    const s=integer();
    p.immune[s]=integer();
    const count=integer();
    for (let j=0;j<count;j++) takeOut(w,integer(),[number(),number(),number()]);
    const dead=number();
    w.flows.pop[s*NCOL_FLOW+COL.EPI]+=dead;
    p.cholDead[s]+=dead;
    p.cholera[s]=integer();
    if (p.cholera[s]===0) {
      ctx.reason({kind:'disease',actor:{type:'state',id:rows[s].id},act:'cholera_end',amount:p.cholDead[s],
        because:[{factor:'source',value:p.cholSrc[s]},{factor:'pressure',value:p.pressure[s]}]});
      p.cholDead[s]=0;
    }
  }
  while (pos<buf.length) {
    const s=integer(), source=integer(), from=integer();
    p.cholera[s]=integer(); p.immune[s]=integer(); p.cholSrc[s]=source; p.cholDead[s]=0;
    const rec={source,from,pressure:p.pressure[s],slum_share:number()};
    ctx.reason({kind:'disease',actor:{type:'state',id:rows[s].id},act:'cholera',
      because:[{factor:'source',value:source},{factor:source===3?'from':'region',value:from},
        {factor:'pressure',value:rec.pressure},{factor:'slum_share',value:rec.slum_share},{factor:'cover',value:rec.cover}]});
    ctx.alert({kind:'cholera',state:rows[s].id,...rec});
  }
  ctx.rng.stream('population').s.set(result.rng);
}
