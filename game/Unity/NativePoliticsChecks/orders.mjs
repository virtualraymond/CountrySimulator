import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {openEnvelope,makeEnvelope} from '../../saves/envelope.js';
import {COMMAND_HANDLERS} from '../../core/tick.js';
import {compare} from '../NativeChecks/compare.mjs';

const root=process.argv[2],map='aurelith';
const read=ext=>readFileSync(join(root,map+ext));
const tables=JSON.parse(read('.runtime.json'));
const opening=JSON.parse(gunzipSync(read('.opening.gz')));
for(const t of Object.values(tables))t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
const {sim}=openEnvelope(opening,{tables,tablesHash:opening.tablesHash});
const {world,rng}=sim,week=world.week;
const nation=tables.nations.rows[0].id;
const options={nation:opening.nation,gameVersion:opening.gameVersion};
world.politics.cabinet[0]=255;
world.politics.party.fill(-1,0,8);
world.events.cards=[{event:'L03',nation:0,id:9}];
const commands=[];
const add=(kind,args={})=>commands.push({kind,nation,args});
for(const kind of ['decree','cancelCampaign','startCampaign','concede','patronage','set_law','event_choose'])add(kind);
for(const choice of ['invalid','A','B'])add('event_choose',{card:9,choice});
for(const law of tables.laws.rows){
  add('startCampaign',{step:law.id});
  add('patronage',{group:1});
  add('concede',{group:1,step:law.id});
  add('cancelCampaign');
}
for(const mask of [0,1,1.5,3,127,255,256])for(const confirmed of [false,true])add('reform_government',{mask,confirmed});
for(const law of tables.laws.rows)add('set_law',{step:law.id});
const input=JSON.stringify(makeEnvelope(sim,options))+'\n'+JSON.stringify(commands)+'\n';
const reasons=[];
const ctx={world,rng,tables,scratch:{},reason:r=>reasons.push({week,...r}),alert:a=>world.alerts.push({week,...a})};
for(const cmd of commands)COMMAND_HANDLERS[cmd.kind](ctx,cmd);
const out=execFileSync('dotnet',[process.argv[3]??join(import.meta.dirname,'bin/Release/net8.0/NativePoliticsChecks.dll'),root,map,'orders'],
  {input,encoding:'utf8',maxBuffer:128*1024*1024}).trim().split(/\r?\n/);
compare(JSON.parse(out[0]),JSON.parse(JSON.stringify(makeEnvelope(sim,options))),'political orders');
compare(JSON.parse(out[1]),JSON.parse(JSON.stringify(reasons)),'reasons');
console.log(commands.length,'political orders matched including',reasons.length,'reasons');
