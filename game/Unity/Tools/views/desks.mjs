import { civicDesk } from './civic-desk.mjs';
import { blocDesk } from './bloc-desk.mjs';
import { tradeDesk } from './trade-desk.mjs';
import { centralDesk } from './central-desk.mjs';
import { treasuryDesk } from './treasury-desk.mjs';
import { DESK_BY_ID, UNCLAIMED_DESKS, AUTO_BUDGET_DESKS } from '../core/ai/index.js';
import { leadershipInputs, applySetup, applyLeadership } from './leadership.mjs';
import { crisisDesk } from './crisis-desk.mjs';
import { worksDesk } from './works-desk.mjs';
import { yearDesk } from './year-desk.mjs';
import { orders } from './works-orders.mjs';
import { projects } from './public-works.mjs';
import { worksPaused } from '../core/fiscal/statebuild.js';
import { deskRecordInputs, applyDeskRecords } from './desk-records.mjs';

export function* desks(ctx) {
  const {world:w,tables}=ctx, a=w.ai;
  if(!a) return;
  const leadership=yield {phase:'leadership',packet:leadershipInputs(ctx)};
  applySetup(ctx,leadership);
  applyDeskRecords(ctx,yield {phase:'deskRecords',packet:deskRecordInputs(ctx)});
  const plan=yield {phase:'deskCalendar',packet:{
    week:w.week,ai:Array.from(a.isAI),unclaimed:tables.nations.rows.map(row=>row.playable===false),
    budget:Array.from(a.isAI,(_,i)=>Number(!!a.autoBudget?.[i])),
    build:Array.from(a.isAI,(_,i)=>Number(!!a.autoBuild?.[i]))}};
  const dials=applyLeadership(ctx,leadership);
  let units=0;
  const later=[];
  function* run(job,queued) {
    const n=job.n, desk=DESK_BY_ID.get(job.desk);
    if(!desk || !a.isAI[n]) return;
    if(!queued && later.some(j=>j.n===n && j.desk===job.desk)) return;
    const cost=desk.cost(ctx,n,dials(n));
    if((queued&&later.length) || units+cost>plan.limit) later.push(job);
    else if(desk.id==='treasury') units+=yield* treasuryDesk(ctx,n,dials(n));
    else if(desk.id==='crisis') units+=yield* crisisDesk(ctx,n,dials(n));
    else if(desk.id==='central') units+=yield* centralDesk(ctx,n,dials(n));
    else if(desk.id==='trade_watch'||desk.id==='trade_review') units+=yield* tradeDesk(ctx,n,dials(n),desk.id);
    else if(desk.id==='blocs') units+=yield* blocDesk(ctx,n);
    else if(desk.id==='movements'||desk.id==='nationalize') units+=yield* civicDesk(ctx,n,desk.id);
    else if(desk.id==='works') units+=yield* worksDesk(ctx,n,dials(n),{projects,orders});
    else if(desk.id==='cabinet') units+=yield* yearDesk(ctx,n,dials(n));
    else throw Error('Missing desktop AI desk '+desk.id);
  }
  for(const job of a.deferred.splice(0)) yield* run(job,true);
  for(const job of plan.jobs) yield* run(job,false);
  for(const n of plan.unclaimed) {
    units+=yield* treasuryDesk(ctx,n,dials(n),UNCLAIMED_DESKS);
    units+=yield* crisisDesk(ctx,n,dials(n));
  }
  for(const n of plan.budgets) units+=yield* treasuryDesk(ctx,n,dials(n),AUTO_BUDGET_DESKS);
  for(const n of plan.works) {
    if(!a.autoBudget?.[n]) a.band[n]=yield* treasuryDesk(ctx,n,dials(n),{preview:true});
    if(worksPaused(w,n)||w.fiscal?.forced[n]) continue;
    if(a.autoBuild[n]!==2) yield* projects(ctx,n,'construction');
    yield* projects(ctx,n,'freight');
  }
  a.deferred=later;
  a.units=units;
}
