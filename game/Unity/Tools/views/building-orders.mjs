import { partsOf, stepGroupsOf } from '../core/pm.js';
import { mixLock } from '../core/research/gates.js';
import { liveRetools } from '../core/finance/investment.js';
import { switchNow, mothballLevel, reopenLevel, downsizeLevel } from '../core/finance/firms.js';
import { mothCap } from '../core/state.js';

export function* buildingOrders(ctx,cmd) {
  const {world:w,tables}=ctx, args=cmd.args??{}, n=tables.nations.index.get(cmd.nation);
  const b=n===undefined?-1:w.buildings.findIndex(x=>x.id===args.building), bd=w.buildings[b];
  const packet={kind:cmd.kind,nation:cmd.nation,b};
  if(b>=0) {
    Object.assign(packet,{host:w.states.nation[bd.state],plot:!!bd.plot,bankHeld:!!bd.bankHeld,
      closed:!!bd.closed,type:bd.type,ownerType:bd.ownerType,econ:w.nations?.econ?.[n],
      levels:bd.levels,capacity:bd.capacity,moth:bd.moth,mothballed:!!bd.mothballed,op:args.op});
    if(cmd.kind==='set_method'&&tables.methods) {
      // Share the method parser's legacy aliases, defaults and group ordering.
      const current=partsOf(tables,bd.method);
      if(current) Object.assign(packet,{current,groups:stepGroupsOf(tables,current.type),
        method:args.method,parts:partsOf(tables,args.method)});
    }
  }
  let r=yield {phase:'buildingOrders',packet};
  if(r.check) {
    const lock=mixLock(w,tables,n,r.check,bd.state);
    r=yield {phase:'buildingOrders',packet:{kind:cmd.kind,target:r.check,
      lock:lock?.code,busy:!lock&&liveRetools(w).has(b)}};
  }
  if(r.alert) {ctx.alert(r.alert);return;}
  const why=[{factor:'player_order',value:1}];
  switch(r.action) {
    case 'switch': bd.playerMethod=true;switchNow(ctx,b,r.method);break;
    case 'idle': mothballLevel(ctx,b,why);bd.hold=true;break;
    case 'open':
      reopenLevel(ctx,b,why);
      if(!(mothCap(bd)>0)) delete bd.hold;
      break;
    case 'downsize': downsizeLevel(ctx,b);break;
  }
}
