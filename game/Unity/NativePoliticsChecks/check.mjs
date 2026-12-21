import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {openEnvelope,makeEnvelope} from '../../saves/envelope.js';
import {runPolitics} from '../../core/stages/politics.js';
import {dateOf} from '../../core/state.js';
import {compare} from '../NativeChecks/compare.mjs';

const root=process.argv[2],map=process.argv[3]??'aurelith';
const read=ext=>readFileSync(join(root,map+ext));
const tables=JSON.parse(read('.runtime.json'));
const opening=JSON.parse(gunzipSync(read('.opening.gz')));
execFileSync('dotnet',[join(import.meta.dirname,'bin/Release/net8.0/NativePoliticsChecks.dll'),root,map,'affiliation'],
  {input:JSON.stringify(opening)+'\n',stdio:['pipe','inherit','inherit']});
if(process.argv[4]==='--affiliation-only')process.exit(0);

for(const t of Object.values(tables))t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
const {sim}=openEnvelope(opening,{tables,tablesHash:opening.tablesHash});
const {world,rng}=sim;
const options={nation:opening.nation,gameVersion:opening.gameVersion};

for(const week of [3,7,12,51]){
  world.week=week;
  if(week===12&&world.politics)world.politics.eventsOff=0;
  const input=JSON.stringify(makeEnvelope(sim,options));
  const reasons=[];
  runPolitics({world,rng,tables,date:dateOf(week),scratch:{},reason:r=>reasons.push({week,...r}),
    alert:a=>world.alerts.push({week,...a}),issue:cmd=>sim.inbox.push({...cmd,src:cmd.src??'ai'})});
  const output=execFileSync('dotnet',[join(import.meta.dirname,'bin/Release/net8.0/NativePoliticsChecks.dll'),root,map],
    {input:input+'\n',encoding:'utf8',maxBuffer:512*1024*1024});
  const rows=output.trim().split(/\r?\n/);
  compare(JSON.parse(rows[0]),JSON.parse(JSON.stringify(makeEnvelope(sim,options))),map+' week '+week);
  compare(JSON.parse(rows[1]),JSON.parse(JSON.stringify(reasons)),map+' reasons '+week);
  console.log(map,'politics week',week,'matched.');
}
