import { NLG, L } from '../core/politics/consts.js';

import { HEALTH } from '../core/progress/health.js';
import { SOCSEC } from '../core/fiscal/socialSecurity.js';
import { SECURITY } from '../core/politics/security.js';

const fields={
  set_schools:['schools','education'],
  set_workplace_safety:['workplace',null],
  set_health:['health','healthSystem'],
  set_social_security:['socsec','poorRelief'],
  set_police:['police','policing'],
  set_home_affairs:['home_affairs','internalSecurity'],
};

export function* institutionOrders(ctx,cmd) {
  const w=ctx.world,N=w.nations,count=w.dims.nNations;
  const [key,mirror]=fields[cmd.kind], security=key==='police'||key==='home_affairs';
  const prior=security?w.security?.[key]:w[key];
  const law=mirror?(N?.[mirror]??(key==='schools'?w.progress?.eduLaw:null)):null;
  const packet={kind:cmd.kind,nation:cmd.nation,level:cmd.args?.level,
    laws:Array.from({length:count},(_,n)=>mirror?(law?.[n]??0):(w.politics?.law?.[n*NLG+L.WORKING_HOURS]??0))};
  // Only the relevant technology columns can affect the cap.
  const caps=security?SECURITY[key].caps:key==='health'?HEALTH.CAP_TECHS:key==='socsec'?SOCSEC.CAP_TECHS:null;
  if(caps) {
    packet.add=caps.map(x=>x[1]);
    const t=ctx.tables.techs;
    if(t&&N?.tech) {
      const indices=caps.map(([id])=>t.index.get(id));
      const tech=Buffer.alloc(count*caps.length);
      for(let n=0;n<count;n++) for(let i=0;i<indices.length;i++)
        if(indices[i]!==undefined) tech[n*caps.length+i]=N.tech[n*t.rows.length+indices[i]];
      packet.tech=tech.toString('base64');
    }
  }
  if(!security&&prior?.level?.length===count&&prior?.size?.length===count)
    packet.levels=Array.from(prior.level);
  const r=yield {phase:'institutionOrders',packet};
  if(r.init) w[key]=r.init;
  if(r.changes) {
    const state=security?((w.security??={})[key]??={level:Array(count).fill(0),size:Array(count).fill(0)}):w[key];
    for(const [n,level,reset] of r.changes) {
      state.level[n]=level;
      if(reset) state.size[n]=0;
    }
  }
  if(r.alert) ctx.alert(r.alert);
}
