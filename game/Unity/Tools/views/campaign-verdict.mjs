import {encodeValue,decodeValue} from '../saves/codec.js';
import {GOALS} from '../core/progress/paths.js';
import {END_YEAR} from '../core/progress/init.js';

export function* campaignVerdict(ctx,early) {
  const {world:w,date,tables}=ctx,p=w.progress,v=w.verdict;
  const {archetype,fork,forkWeek,marks,feed,over,scored,yearAcc}=p;
  const world=encodeValue({week:w.week,startYear:w.startYear,dims:w.dims,verdict:v,
    progress:{archetype,fork,forkWeek,marks,feed,over,scored,yearAcc},
    states:{nation:w.states.nation},nations:w.nations,politics:w.politics?{}:null,
    banks:w.banks?{deposits:w.banks.deposits,foreign:w.banks.foreign,foreignBonds:w.banks.foreignBonds}:null,
    research:w.research?{first:w.research.first}:null});
  const {values,reasons}=yield {phase:'campaignVerdict',packet:{year:date.year,early,world,goals:GOALS}};
  for(const [key,value] of Object.entries(decodeValue(values))) {
    if(ArrayBuffer.isView(value))v[key].set(value);
    else v[key]=value;
  }
  if(!early) for(const acc of [v.acc,yearAcc]) {
    for(const row of Object.values(acc))if(ArrayBuffer.isView(row))row.fill(0);
    acc.weeks=0;
  }
  for(const {week,...reason} of reasons)ctx.reason(reason);
  if(early)p.scored=1;
  else if(!p.scored&&date.year>=END_YEAR) {
    const n=w.setup.player;
    v.final=1;
    p.over??={week:w.week,nation:n,kind:'verdict'};
    p.scored=1;
    ctx.alert({kind:'game-over',end:'verdict',nation:n>=0?tables.nations.rows[n]?.id??n:null});
  }
}
