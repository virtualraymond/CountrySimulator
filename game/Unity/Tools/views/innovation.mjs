import { QUEUE, NSRC } from '../core/research/research.js';
import { fx } from '../core/politics/principles.js';
import { techId } from '../core/pm.js';

// Only the selected project's cost and progress are used between month ends.
// Preserve workplace order and let the existing method parser resolve variants.
export function innovationInputs({world:w,tables,date},sourcesOnly=false) {
  const r=w.research;
  if (!r || (date.monthEnd&&!sourcesOnly)) return {data:null};
  const {nStates:ns,nNations:nn}=w.dims, nt=tables.techs.rows.length;
  const workplaces=[];
  let bytes=nn*68+ns*20;
  for (const b of w.buildings) {
    if (b.type!=='university' && b.type!=='research_laboratory') continue;
    if (!tables.buildings?.index.has(b.type)) continue;
    workplaces.push(b);
    bytes+=32+8*((b.inFill?.length??0)+(b.runFill?.length??0));
  }
  const buf=Buffer.allocUnsafe(bytes);
  let pos=0;
  const number=x=>{pos=buf.writeDoubleLE(x,pos);};
  const integer=x=>{pos=buf.writeInt32LE(x,pos);};
  for (let n=0;n<nn;n++) {
    const t=r.queue[n*QUEUE], i=n*nt+t;
    number(r.fund[n]); number(r.extraUni[n]); number(w.nations.patents?.[n]??1);
    number(fx(w,n,'innovCap')); number(w.schools?.size?.[n]??0);
    integer(t); number(r.pool[n]); number(t>=0 ? r.cost[i] : 0); number(t>=0 ? r.prog[i] : 0);
  }
  for (let s=0;s<ns;s++) {
    integer(w.states.nation[s]); number(w.households.pop[s]); number(r.lit[s]);
  }
  for (const b of workplaces) {
    const uni=b.type==='university';
    integer(w.states.nation[b.state]??-1);
    integer(uni ? tables.methods?.index.get(techId(tables,b.method))??-1 : -2);
    number(b.capacity); number(b.staffFill??1);
    const offset=pos;
    integer(0);
    let count=0;
    for (const fill of [b.inFill,b.runFill]) if (fill) for (const value of fill)
      if (typeof value==='number') { number(value); count++; }
    buf.writeInt32LE(count,offset);
  }
  return {sourcesOnly,data:buf.toString('base64',0,pos),tech:Buffer.from(w.nations.tech).toString('base64'),
    week:w.week,statWeek:r.statWeek??-1,weekOfMonth:date.weekOfMonth};
}

export function* monthlySources(ctx) {
  const result=yield {phase:'monthlySources',packet:innovationInputs(ctx,true)};
  const r=ctx.world.research, buf=Buffer.from(result.data,'base64');
  let pos=0;
  for(let n=0;n<ctx.world.dims.nNations;n++) {
    r.rate[n]=buf.readDoubleLE(pos); pos+=8;
    for(let k=0;k<NSRC;k++) { r.src[n*NSRC+k]=buf.readDoubleLE(pos); pos+=8; }
  }
  if(pos!==buf.length) throw Error('Monthly research source count');
}

export function applyInnovation({world:w,tables,date},result) {
  const r=w.research;
  if (!r || date.monthEnd) return;
  const nt=tables.techs.rows.length, buf=Buffer.from(result.data,'base64');
  let pos=0;
  const read=()=>{const x=buf.readDoubleLE(pos);pos+=8;return x;};
  r.statWeek=w.week;
  r.paid.fill(0); r.sunk.fill(0);
  for (let n=0;n<w.dims.nNations;n++) {
    r.rate[n]=read();
    for (let k=0;k<NSRC;k++) r.src[n*NSRC+k]=read();
    r.added[n]=read();
    r.pool[n]=read();
    const progress=read(), t=r.queue[n*QUEUE];
    if (t>=0 && t<nt) r.prog[n*nt+t]=progress;
  }
  if (pos!==buf.length) throw Error('Weekly innovation result size mismatch');
}
