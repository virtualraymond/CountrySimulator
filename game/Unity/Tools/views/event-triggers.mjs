import {eventHandler,available,defaultChoice} from '../core/events/cards.js';
import {REGISTRY,DEFAULT_COOLDOWN} from '../core/progress/triggers.js';
import {fire} from '../core/progress/events.js';
import {nUnits} from '../core/progress/init.js';

function* cards(ctx) {
  const w=ctx.world,E=w.events;
  if(!E?.cards)return;
  const year=ctx.date?.year??(w.startYear+Math.floor(w.week/52));
  const timers=E.timers;
  const packet={id:'calendar',year,week:w.week,capYear:E.capYear,timers:timers.map(t=>t.week)};
  const {reset,due,pending}=yield {phase:'eventTriggers',packet};
  if(reset){E.cardsYear.fill(0);E.capYear=year;}
  const nationId=n=>ctx.tables.nations.rows[n]?.id??n;
  if(timers.length)E.timers=pending.map(i=>timers[i]);
  for(const i of due) {
    const t=timers[i], handle=ctx.handlers?.[t.kind];
    const nation=typeof t.nation==='number'?nationId(t.nation):t.nation;
    const command={kind:t.kind,nation,args:t.args,seq:-1,src:'timer'};
    if(ctx.dispatchTimer)yield* ctx.dispatchTimer(command);
    else if(handle)handle(ctx,command);
    else ctx.alert({kind:'command-unknown',command:t.kind});
  }
  if(!E.cards.length)return;
  const keep=[];
  // A choice can expire the next card or change which options are legal.
  for(const card of E.cards) {
    const stale=!!eventHandler(card.event)?.stale?.(ctx,card);
    const valid=!stale&&card.choice!==-1&&!!available(ctx,card,card.choice);
    const {action}=yield {phase:'eventTriggers',packet:{id:'answer',stale,valid,week:w.week,due:card.due}};
    if(action==='drop')continue;
    if(action==='keep'){keep.push(card);continue;}
    const choice=action==='choose'?card.choice:defaultChoice(ctx,card);
    if(choice!=null)eventHandler(card.event)?.apply(ctx,card,choice);
    ctx.reason({kind:'event',actor:{type:'nation',id:nationId(card.nation)},act:action,
      target:{type:'event',id:card.event},amount:card.id,because:[{factor:'choice',value:choice}]});
  }
  E.cards=keep;
}

export function* eventTriggers(ctx,enabled) {
  const w=ctx.world,E=w.events,B=w.banks,N=w.dims.nNations;
  yield* cards(ctx);
  if(E?.goldRing&&B?.gold) {
    const slot=w.week%13;
    const values=Array.from({length:N},(_,n)=>[E.goldRing[n*13+slot],B.gold[n]]);
    const {drain}=yield {phase:'eventTriggers',packet:{id:'gold',values}};
    E.drain??=new Uint8Array(N);
    for(let n=0;n<N;n++){
      E.drain[n]=drain[n];
      E.goldRing[n*13+slot]=B.gold[n];
    }
  }
  if(!enabled||!E.ids)return;
  const stride=nUnits(w);
  // Applying a card may change later tests. Refresh observations between events
  // and only test for closing situations after all openings have run.
  for(const closing of [false,true]) for(let e=0;e<E.ids.length;e++) {
    const id=E.ids[e], ev=REGISTRY[id];
    if(!ev||closing&&ev.kind!=='situation')continue;
    const offset=e*stride, counters=closing?E.endHold:E.hold;
    const rows=Array.from({length:N},(_,n)=>[counters[offset+n],E.stage[offset+n],E.last[offset+n],
      B?.phase?.[n]??-1,B?.panic?.[n]??-1,B?.conf?.[n]??0,w.progress?.feed.unemp[n]??0,
      B?.loss12?.[n]??0,B?.capital?.[n]??0,w.central?.card?.[n]??-1,w.nations.standard?.[n]??-1,E.drain?.[n]??0]);
    const threshold=closing?ev.endWeeks??1:Math.max(1,ev.hold??1);
    const packet={id,week:w.week,finance:!!(B&&w.central),closing,rows,threshold,cooldown:ev.cooldown??DEFAULT_COOLDOWN[ev.scope]};
    const {counts,actions}=yield {phase:'eventTriggers',packet};
    counters.set(counts,offset);
    for(const n of actions) {
      if(!closing)fire(ctx,id,ev,e,n,stride);
      else {
        E.stage[offset+n]=0;
        ctx.reason({kind:'event',actor:{type:'nation',id:ctx.tables.nations.rows[n]?.id??n},act:'end',
          target:{type:'event',id},amount:n,because:[{factor:'end_weeks',value:threshold}]});
      }
    }
  }
}
