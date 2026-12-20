import {COMMAND_HANDLERS} from '../../core/tick.js';
import {decodeValue} from '../../saves/codec.js';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {deepStrictEqual,equal} from 'node:assert/strict';

const root=resolve(process.argv[2]);
const runtime=name=>import(pathToFileURL(resolve(root,'Runtime',name)));
await runtime('core/tick.js');
const {treasuryOrders}=await runtime('views/treasury-orders.mjs');
const raw=name=>readFileSync(resolve(root,'aurelith.'+name));
const tables=JSON.parse(raw('runtime.json'));
for(const t of Object.values(tables))t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
const base=decodeValue(JSON.parse(gunzipSync(raw('opening.gz'))).state);
const n=0,nation=tables.nations.rows[n].id;
const buildings=base.buildings.filter(b=>!b.plot&&!b.closed);
const local=buildings.filter(b=>base.states.nation[b.state]===n);
const {type,id}=local[0];
const foreign=buildings.find(b=>base.states.nation[b.state]!==n);
const cases=[];
function add(kind,args,option={}) {
  const cmd={kind,nation:option.nation??nation,args};
  const w={week:32,flows:{},dims:base.dims,states:{nation:base.states.nation},buildings:structuredClone([...local.slice(0,4),foreign]),
    nations:{revenueYear:[0]},fiscal:{repayOrder:[18],issueOrders:[],taxYear:[option.income??1000],nudges:structuredClone(option.nudges??[])}};
  if(option.absent)delete w.fiscal;
  const expected=structuredClone(w),alerts=[],reference=[];
  COMMAND_HANDLERS[kind]({tables,world:expected,alert:a=>reference.push(a)},cmd);
  const iterator=treasuryOrders({tables,world:w,alert:a=>alerts.push(a)},cmd);
  const {phase,packet}=iterator.next().value;
  equal(phase,'treasuryOrders');
  cases.push({packet,check(reply) {
    equal(iterator.next(reply).done,true);
    deepStrictEqual(alerts,reference);
    deepStrictEqual(w,expected);
  }});
}
for(const option of [{absent:true},{nation:'missing'},{}]) {
  add('lend_abroad',{},option);
  for(const amount of [undefined,null,true,-1,0,.001,1,100,'4']) {
    add('repay_now',{amount},option);
    for(const kind of ['10y','20y','perpetual','bad'])add('issue_bond',{kind,face:amount},option);
  }
}
for(const nudges of [[],[{id:1,nation:n,kind:'licence',type}],[{id:1,nation:n,kind:'guarantee',building:id}],
  [{id:1,nation:n,kind:'licence',type:'other'}]]) {
  const option={nudges};
  for(const cancel of [1,2,null])add('nudge',{cancel},option);
  for(const rate of [-1,0,.02,.1,.2,null])add('nudge',{kind:'licence',type,rate},option);
  for(const building of [id,foreign.id,-1]) {
    for(const on of [true,false,null])add('nudge',{kind:'subsidy',building,on},option);
    for(const income of [0,1e15])add('nudge',{kind:'guarantee',building},{...option,income});
  }
  for(const kind of ['subsidy','missing','licence'])add('nudge',{kind,type},option);
}
const opts={cwd:import.meta.dirname,encoding:'utf8',windowsHide:true,maxBuffer:32*1024*1024};
execFileSync('dotnet',['build','-c','Release'],opts);
const input=cases.map(c=>JSON.stringify(c.packet)).join('\n')+'\n';
const lines=execFileSync('dotnet',['bin/Release/net8.0/Parity.dll','treasuryOrders',root],{...opts,input}).trim().split(/\r?\n/);
equal(lines.length,cases.length);
cases.forEach((c,i)=>c.check(JSON.parse(lines[i])));
console.log(cases.length,'treasury decisions matched browser state and alert order');
