import '../core/politics/events.js'; // Registered choices execute through the shared card store.
import { openCard } from '../core/events/cards.js';
import { wageShock } from '../core/people.js';
import { G, NG, NLG, L, EVENTS, CLS } from '../core/politics/consts.js';
import { clsOf, addUnrest, openWindow } from '../core/politics/laws.js';
import { capitalState } from '../core/politics/campaigns.js';
import { profInfo } from '../core/politics/inputs.js';

function pack(...columns) {
  return Buffer.concat(columns.map(col=>{
    const a=col instanceof Float64Array?col:Float64Array.from(col);
    return Buffer.from(a.buffer,a.byteOffset,a.byteLength);
  })).toString('base64');
}

function inputs({world:w,tables},pin,bread,stage) {
  const p=w.politics,T=p.trig,N=w.dims.nNations,S=w.dims.nStates;
  const packet={stage,N,S,NG,week:w.week,cool:p.cool};
  const nations=fn=>Array.from({length:N},(_,n)=>fn(n));
  const cols=[w.states.nation,p.unrest];
  if (stage<2) {
    packet.strikes=p.strikes.map(x=>[x.state,x.until]);
    packet.hold=p.mods.filter(x=>x.code==='L03').map(x=>x.nation);
  }
  if (stage===0) {
    const pi=profInfo(tables),buildings=[];
    for (const b of w.buildings) {
      const k=clsOf(tables,b);
      if (k===CLS.WORKS || k===CLS.MINE) buildings.push(b.state,k===CLS.WORKS?1:0,b.closed?1:0,b.acct?.wages??0);
    }
    Object.assign(packet,{months:p.months,P:pi.nP,league:[pi.hands,pi.operatives,pi.mechanics]});
    cols.push(T.L01,T.L02,p.mood,p.rwHist,p.worksRing,nations(n=>p.law[n*NLG+L.COMBINATION]),
      pin.heads,pin.rw,buildings);
  } else if (stage===1) {
    packet.grainN=p.grainN;
    cols.push(T.H05,T.L06,p.mood,p.grainYear,p.clout,bread);
  } else {
    cols.push(T.L07,T.L10,p.clout,p.demand,p.demandSince,p.weightS,nations(n=>capitalState(w,tables,n)));
  }
  packet.data=pack(...cols);
  return packet;
}

function fire(ctx,{code,n,s,group,unit,until,law}) {
  const {world:w,tables}=ctx,p=w.politics,nation=tables.nations.rows[n]?.id??n;
  const reason=(amount,because=[])=>ctx.reason({kind:'event',actor:{type:'nation',id:nation},act:code,amount,because});
  p.cool.push({code,nation:n,state:s,until});
  const state=tables.states.rows[s]?.id??s;
  switch (code) {
    case 'L01':
      ctx.alert({kind:'strike',nation,state});
      if (law===0) {
        addUnrest(p,s,EVENTS.STRIKE_RIOT);
        reason(s,[{factor:'riot',value:EVENTS.STRIKE_RIOT}]);
        return;
      }
      if (law===2) {
        if (ctx.rng.stream('politics').next()<EVENTS.RECOGNISED_P) {
          wageShock(w,s,EVENTS.WAGE_SETTLE);
          reason(s,[{factor:'settled',value:EVENTS.WAGE_SETTLE}]);
        }
        return;
      }
      break;
    case 'H05':
      ctx.alert({kind:'bread-riot',nation,state});
      break;
    case 'L03':
      openWindow(p,n,L.COMBINATION,w.week);
      openWindow(p,n,L.WORKING_HOURS,w.week);
      ctx.alert({kind:'general-strike',nation});
      reason(unit);
      openCard(ctx,{event:code,nation:n,unit:n,kind:'situation'});
      return;
    case 'L07':
      reason(unit,[{factor:'group',value:G[group]}]);
      openCard(ctx,{event:code,nation:n,unit:{g:group,row:unit}});
      return;
  }
  reason(unit);
  openCard(ctx,{event:code,nation:n,unit});
}

export function* politicalEvents(ctx,pin,bread) {
  const p=ctx.world.politics;
  // Resolve actions before observing unrest and strikes for the next group.
  // A card can be answered immediately, including when a yearly cap is hit.
  for (let stage=0;stage<3;stage++) {
    const r=yield {phase:'politicalEvents',packet:inputs(ctx,pin,bread,stage)};
    if (r.clear?.length) {
      const clear=new Set(r.clear);
      p.mods=p.mods.filter(x=>x.code!=='L03'||!clear.has(x.nation));
    }
    for (const {code,bits,actions} of r.groups) {
      const flags=p.trig[code], values=bits?Buffer.from(bits,'base64'):null;
      let pos=0;
      for (const action of actions) {
        if (values) {
          flags.set(values.subarray(pos,action.index+1),pos);
          pos=action.index+1;
        }
        fire(ctx,action);
      }
      if (values) flags.set(values.subarray(pos),pos);
    }
  }
}
