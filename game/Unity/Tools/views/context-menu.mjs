import {menuFor,LEVEL_STEPS,LEVELS,rateOf} from '../ui/kit/context-reader.js';
import {pct,money} from '../ui/kit/fmt.js';
import {staticOf,buildSnapshot,createListWatch} from '../worker/snapshot.js';
import {answerDetail} from '../worker/detail.js';
import {levelLock,levelAt} from '../core/trade/tariffs.js';

export function contextMenu(sim,me,hit) {
  const {world:w,tables}=sim;
  const store={static:staticOf(sim),week:w.week};
  const env={store,tables,me,watched:watch=>hit.pins?.some(p=>p.route==='good' && p.id===watch.good && (!p.state || p.state===watch.state))};
  if(hit.open==='diplomacy' && hit.args?.nation || hit.args?.good || hit.explain?.startsWith('price:')) {
    // buildSnapshot drains its own alert queue. A menu must never consume live alerts.
    store.snap=buildSnapshot({...sim,world:{...w,alerts:[]}},{me,compactRoutes:true});
    store.lists=createListWatch().next(sim);
    if(hit.open==='diplomacy') env.agreements=answerDetail({sim,me},{what:'agreements'});
  } else store.lists={buildings:w.buildings};
  const menu=menuFor(hit,env);
  menu.items=menu.items.filter(item=>item.act?.open?.[0]!=='map');
  for(const item of menu.items) {
    if(!item.tariff) continue;
    const dir=item.tariff, g=tables.goods.index.get(item.good), law=LEVELS[w.nations.tariffLevel?.[me]??0];
    const lock=levelLock(w,dir,me,g), current=levelAt(w,dir,me,g);
    const net=(dir==='import'?w.nations.dutyImp:w.nations.dutyExp)?.[me*tables.goods.rows.length+g]??0;
    item.flow=Math.abs(net)>.0005?(net>0?'+':'−')+money(Math.abs(net)):'';
    item.lock=lock.locked?Math.max(1,lock.until-w.week)+'w':lock.undoUntil!=null?'Undo until week '+lock.undoUntil:'';
    item.steps=LEVEL_STEPS.map(s=>{
      const {cap,rate}=rateOf(law.caps,dir,s.level);
      const off=lock.locked?'Locked until week '+lock.until:s.level!==0 && !cap?law.label+' allows no '+dir+(s.level>0?' tariffs':' subventions'):null;
      return {...s,pressed:current===s.level,off,tip:s.name+(off && current!==s.level?'. '+off:s.level?': '+pct(rate)+' ('+law.label+' cap '+pct(cap)+')':'')};
    });
  }
  return {menu};
}
