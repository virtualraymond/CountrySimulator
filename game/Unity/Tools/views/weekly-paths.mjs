import { FORK_FROM, FORK_TO } from '../core/progress/paths.js';

// Called after events, and again after annual loss marks at year end.
export function* weeklyPaths(ctx,closing=false) {
  const {world:w,date,tables}=ctx,p=w.progress;
  if (closing ? date.year!==FORK_TO : date.year!==FORK_FROM || date.weekOfYear!==0) return;
  const rows=Array.from({length:w.dims.nNations},(_,n)=>[p.archetype[n],p.fork[n],tables.nations.rows[n]?.id??n]);
  const {actions}=yield {phase:'weeklyPaths',packet:{closing,week:w.week,until:FORK_TO,rows}};
  for (const {alert,n,week,reason} of actions) {
    if (alert) ctx.alert(alert);
    else {
      p.fork[n]=reason.amount;
      p.forkWeek[n]=week;
      ctx.reason(reason);
    }
  }
}
