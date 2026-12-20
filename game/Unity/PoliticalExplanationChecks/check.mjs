import {fileURLToPath} from "node:url";
import {execFileSync} from "node:child_process";
import assert from "node:assert/strict";
const root=new URL("../../",import.meta.url), load=p=>import(new URL(p,root));
const {loadTables}=await load("data/load.js"), {createSim}=await load("core/tick.js"), {MAPS}=await load("ui/session.js");
const {explain}=await load("worker/explain/index.js"),{newCampaign}=await load("core/politics/campaigns.js");
const dir=process.argv[2];
if(!dir)throw Error("Pass the content.mjs output directory");
const here=fileURLToPath(new URL("./",import.meta.url));
execFileSync("dotnet",["build",here,"-c","Release"],{stdio:"inherit"});
for(const m of MAPS){
  const map=m.id;
  const {tables,hash}=await loadTables([m.tables,m.map].map(x=>new URL(x,root)));
  const sim=createSim({tables,tablesHash:hash,seed:"1"}), {world:w}=sim, p=w.politics;
  const ids=["voice:0:0","mood:0:0","wants:0:0","campaign:0","enactsuccess:0","enactstall:0","authority:0","movsupport:0:absent","movactivism:0:absent","unrest:0","unrest:"+tables.nations.rows[0].id,"relations:0:1","pull:0:1"];
  for(let g=1;g<8;g++)for(const prefix of ["voice","mood","wants"])ids.push(prefix+":0:"+g);
  for(let lg=0;lg<21;lg++)ids.push("lawstep:0:"+lg);
  const entry=id=>explain({sim,me:0},id);
  ids.push("lawstep:0:tariff.test","voice:0:millmasters");const expected=ids.map(entry);
  const campaign=newCampaign(w,0,1,(p.law[1]+1)%3);
  campaign.mods=[{name:"test",success:.1,speed:.3}];campaign.conceded=[2];campaign.patron=[3];
  const typeId=tables.movements?.rows[0].id??'absent';
  const mov=p.mov={list:[{type:0,typeId,id:1,nation:0,popular:.36,strength:.08,support:.22,activism:.7,target:.05,targetLines:[{factor:"law:"+tables.laws.rows[0].id,value:.05}],action:{kind:"bolster",since:1}}]};
  const blocs=w.diplo.blocs=[{leader:0,members:[1],cohesion:54,principles:{}}];
  const active=["campaign:0","enactsuccess:0","enactstall:0","movsupport:0:"+typeId,"movactivism:0:"+typeId,"authority:0","pull:0:1"];
  if(!tables.movements){mov.list=[];active.splice(3,2);}expected.push(...active.map(entry));
  const actual=JSON.parse(execFileSync("dotnet",[here+"bin/Release/net8.0/PoliticalExplanationChecks.dll",dir,map],
    {input:JSON.stringify({ids,campaign,mov,blocs,active}),encoding:"utf8",maxBuffer:8*1024*1024}));
  assert.deepEqual(actual,JSON.parse(JSON.stringify(expected)),map);
  console.log(map,actual.length);
}
