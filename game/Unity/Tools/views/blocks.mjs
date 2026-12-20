// With no active restriction, ship one flag byte per route and no path data.
// If a leg is closed, send original path modes (not overflow alternatives).
export function blocksInputs({world:w},routes) {
  const overrides=(w.trade.overrides??[]).filter(o=>o.kind==='embargo'||o.kind==='export_ban'||o.kind==='guarantee');
  const exceptions=w.trade.exceptions??[];
  const closed=w.legs?.closed?.some(x=>x)?w.legs.closed:null;
  const embargo=exceptions.some(e=>e.kind==='embargo');
  const indexed=embargo || overrides.length>0;
  let length=routes.length*(indexed?21:1);
  if (closed) for(const r of routes)length+=4+5*r.legs.length;
  const buf=Buffer.allocUnsafe(length);
  let p=0;
  const int=x=>{p=buf.writeInt32LE(x,p);};
  for(const r of routes){
    buf[p++]=(r.kept?1:0)|(r.flow>0?2:0)|(r.waiting>0?4:0);
    if(indexed){
      int(r.src);int(r.dst);int(r.good);
      int(r.src<0?-1:w.states.nation[r.src]);
      int(r.dst<0?-1:w.states.nation[r.dst]);
    }
    if(closed){
      int(r.legs.length);
      for(let j=0;j<r.legs.length;j++){
        int(r.legs[j]);buf[p++]=r.modes[j];
      }
    }
  }
  return {count:routes.length,overrides,exceptions:embargo?exceptions:[],
    closed:closed?Buffer.from(closed).toString('base64'):null,data:buf.toString('base64')};
}

const codes=[null,'embargo_good','embargo','export_ban','closed_leg'];
export function applyBlocks(input,result) {
  const bytes=Buffer.from(result.data,'base64');
  const prevBlocked=result.mayBlock?[]:null;
  const routes=result.dropped?[]:input;
  let p=0;
  for(const r of input) {
    const code=bytes[p++];
    if(code===255)continue;
    if(result.dropped)routes.push(r);
    if(prevBlocked)prevBlocked.push(r.blocked);
    r.blocked=codes[code&127];
    if(code&128){r.guaranteed=bytes.readInt32LE(p);p+=4;}
    else r.guaranteed=-1;
  }
  if(p!==bytes.length)throw Error('Route block packet size mismatch');
  return {routes,prevBlocked};
}
