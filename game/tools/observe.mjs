import { writeFileSync,readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { runScenarioSpec } from './scenario.js';
import { hashWorld } from '../core/state.js';
import { args,outputPath,writeWeek,schema,digest } from './diagnostics/io.mjs';
import { observer,profiles } from './diagnostics/observe.mjs';

const o=args('observe RUN --scenario aurelith --profile '+profiles.join('|')+' [--seed 1]. One AI year, all ledgers. Output under thread TEMP.');
if(o.scenario && o.scenario!=='aurelith') throw Error('Only aurelith supported');
const seed=Number(o.seed??1);
if(!Number.isSafeInteger(seed))throw Error('Invalid seed');
const spec={map:'../data/aurelith',tables:'data/tables',seed,years:1,ledger:'all',start:{ai:{nations:'all'}},
  print:{every:'monthly',fields:[],ledger:false},expect:['ledger.breaks == 0']};
const profile=o.profile??'economic';
const selection=JSON.stringify({state:o.state,nation:o.nation,good:o.good,building:o.building});
if((profile==='targeted')===(selection==='{}')||o.week)throw Error('Only targeted takes filters. Capture all weeks, then filter reports.');
const git=(...a)=>execFileSync('git',a,{encoding:'utf8',maxBuffer:128*1024*1024});
const files=git('ls-files','--others','--exclude-standard','-z').split('\0').filter(Boolean);
const meta={schema,profile,selection,spec,scenario:digest(JSON.stringify(spec)),duration:52,weeks:[],
  commit:git('rev-parse','HEAD').trim(),changes:digest(git('diff','HEAD','--','.').concat(JSON.stringify(files.map(p=>[p,digest(readFileSync(p))])))),
  limitations:['Decision logs include accepted projects and cap-related exclusions. No hidden AI alternatives.',
  'Orders identify buyers by week-local index. Current orders exclude refills. Targeted restricts markets, buildings and groups, preserving global context.']};
const dir=outputPath(o.p[0]);
const hooks=observer(profile,o,x=>meta.weeks.push(writeWeek(dir,x)),meta);
const start=performance.now();
try {
  const run=await runScenarioSpec(spec,hooks);
  if(run.error||meta.weeks.length!==meta.duration)throw Error(run.error||run.text.slice(-600));
  const {nations,gold,ok}=run.ledger;
  Object.assign(meta,{ledger:{nations,gold,ok},pass:run.pass,breaks:run.breaks,final:hashWorld(run.sim.world),ms:Math.round(performance.now()-start)});
  writeFileSync(join(dir,'index.json'),JSON.stringify(meta),{flag:'wx'});
  console.log(JSON.stringify({dir,profile,pass:meta.pass,breaks:meta.breaks.length,ms:meta.ms,final:meta.final}));
  if(!run.pass)process.exitCode=1;
} finally {hooks.close()}
