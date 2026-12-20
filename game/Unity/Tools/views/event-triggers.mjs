import {runCards} from '../core/events/cards.js';
import {REGISTRY,DEFAULT_COOLDOWN} from '../core/progress/triggers.js';
import {fire} from '../core/progress/events.js';
import {nUnits} from '../core/progress/init.js';

export function* eventTriggers(ctx,enabled) {
  const w=ctx.world,E=w.events,B=w.banks,N=w.dims.nNations;
  runCards(ctx);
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
