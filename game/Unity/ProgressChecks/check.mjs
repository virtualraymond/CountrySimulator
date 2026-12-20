import { execFileSync } from 'node:child_process';
import { deepStrictEqual } from 'node:assert';
import { resolve, join } from 'node:path';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { loadTables } from '../../data/load.js';
import { dateOf, listServices } from '../../core/state.js';
import { decodeValue, encodeValue } from '../../saves/codec.js';
import { COMMANDS } from '../../core/progress/commands.js';
import { GOALS, goalsOf, goalValue, goalPoints, progressOf, weekly, yearEnd } from '../../core/progress/paths.js';

const dir = resolve(import.meta.dirname, '../Assets/StreamingAssets/Ledger');
const { tables } = await loadTables(['tables', 'aurelith'].map(s => pathToFileURL(resolve(import.meta.dirname, '../../data', s))));
const opening = JSON.parse(readFileSync(join(dir, 'ch1.json'), 'utf8'));
const states = opening.state;
const { setup, progress, nations, research, banks, dims, week, startYear } = states;
opening.state = { setup, progress, nations, research, banks, dims, week, startYear, politics: {}, verdict:states.verdict, states:{nation:states.states.nation} };
const world = decodeValue(opening.state);
const [a,b,c,d] = tables.nations.rows.map(r => r.id);
const noPath = tables.nations.rows.find((_, i) => world.progress.archetype[i] < 0).id;
const actions = [];
const configure = (week, args) => actions.push({week, cmd:{kind:'progress_setup', args}});
const fork = (week, nation, set) => actions.push({week, cmd:{kind:'choose_path', nation, args:{set}}});
for (const difficulty of ['gentle','standard','hard','sealed',0,1,2,3,4,-1,1.2,null,'2',false])
  configure(0, {player:a,difficulty});
configure(0, {difficulty:'hard',player:'bad'});
configure(0, {player:null});
configure(5, {player:'bad'});
configure(5, {player:b});
configure(5, {player:c});
configure(5, {difficulty:'gentle'});
const first = 15*52, last = 30*52-1;
fork(first-1, a,'A');
fork(first, 'bad','C');
fork(first, c,'C');
fork(first, noPath,'A');
fork(first, a,'B');
actions.push({week:first, stage:'weekly'}, {week:first+1,stage:'weekly'});
fork(first+1, a,'A');
fork(last,b,'A');
fork(last,c,'B');
fork(last+1,d,'B');
actions.push({week:last-52, stage:'yearEnd'}, {week:last, stage:'yearEnd'}, {week:last, stage:'yearEnd'});
import { score } from '../../core/progress/verdict.js';
import { SCORE_FIELDS } from '../../core/progress/init.js';
const fields = [...SCORE_FIELDS,'goal','grade','rank','endLine'];
const modes = [{weeks:0,early:false},{weeks:12,early:true},{weeks:13,early:true}];
const v = world.verdict;
for(const i of [0,12,14,16,24,26,27,28]) v.rec[i] = 1;
for(const key of ['pop','workers','made','gp','inc','va','wkInc','svcSold','weeks','pmed','stateP']){
  for(const data of [v[key],v.acc[key]]){
    if(!ArrayBuffer.isView(data))continue;
    for(let i=0;i<data.length;i++)data[i]=(i*17+5)%73;
  }
}
for(let i=0;i<v.pop.length;i+=dims.nNations) v.pop[i]=0;
world.progress.feed.greatWorks[0]=2;
opening.state=encodeValue(world);
const opts = {cwd:import.meta.dirname, encoding:'utf8'};
execFileSync('dotnet', ['build','-c','Release'], {...opts,stdio:'inherit'});
const actual = JSON.parse(execFileSync('dotnet', ['bin/Release/net8.0/ProgressChecks.dll',dir],
  {...opts,input: JSON.stringify({opening,actions,modes,fields}),maxBuffer:16*1024*1024}));
const answers = actions.map(({week,cmd,stage}) => {
  world.week = week;
  const reasons = [], alerts = [];
  const ctx = {world,tables,date:dateOf(week,world.startYear),reason:r=>reasons.push({week,...r}),alert:r=>alerts.push({week,...r})};
  if (cmd) COMMANDS[cmd.kind](ctx,cmd);
  if (stage === 'weekly') weekly(ctx);
  if (stage === 'yearEnd') yearEnd(ctx);
  return encodeValue({reasons,alerts,setup:world.setup,fork:world.progress.fork,forkWeek:world.progress.forkWeek});
});
const win = {serviceIds:listServices(tables).map(s=>s.id),madeShare:(n,g)=>(n+g)/100,
  svcShare:(n,s)=>(n+s)/20,wageG:n=>(n+1)/4,popRatio:n=>(n+3)/2};
const all = [], totals = [], result = new Float64Array(dims.nNations*3);
for(let n=0;n<dims.nNations;n++){
  const check = goal => {
    const value = goalValue({world,tables},n,goal,win), p = progressOf(value,goal.x,goal.kind);
    return [value,p,goalPoints(p)];
  };
  for(const goal of Object.values(GOALS).flat(2)) all.push(check(goal));
  let total = 0;
  goalsOf(world,tables,n).forEach((goal,i)=>{
    const [,p,points] = check(goal);
    result[n*3+i] = p;
    total += points;
  });
  totals.push(total);
}
deepStrictEqual(actual.answers,answers);
for (let i=0;i<all.length;i++) deepStrictEqual(actual.all[i],all[i],'goal '+i);
deepStrictEqual(actual.points,totals);
deepStrictEqual(actual.progress,encodeValue(result));
console.log(answers.length,'actions with reload,',all.length,'goal evaluations and all nation progress arrays matched');

for(const [index,{weeks,early}] of modes.entries()){
  v.acc.weeks=weeks;
  world.progress.over={nation:0,kind:'collapse'};
  const trace=[];
  score({world,tables,reason:r=>trace.push({week:world.week,...r})},{early});
  for(const key of fields) deepStrictEqual(actual.scores[index][key],encodeValue(v[key]), key+' at '+weeks);
  deepStrictEqual(actual.scores[index].trace,trace);
}
console.log('Verdict arrays, grades, ranks and reasons matched for complete years and early endings at 12 and 13 weeks');
