import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {gunzipSync} from 'node:zlib';
import assert from 'node:assert/strict';
import {decodeValue} from '../../saves/codec.js';
import {createHistory} from '../../worker/history.js';
import {explain} from '../../worker/explain/index.js';
import '../../core/tick.js';

const cwd=import.meta.dirname,dir=resolve(process.argv[2]);
const run=(...args)=>execFileSync('dotnet',args,{cwd,stdio:'inherit',windowsHide:true});
const read=name=>readFileSync(resolve(dir,name));
if(!process.argv.includes('--no-build')) run('build','-c','Release','--nologo');
for(const {id} of JSON.parse(read('catalog.json'))){
  const tables=JSON.parse(read(id+'.runtime.json'));
  for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const save=JSON.parse(gunzipSync(read(id+'.opening.gz')));
  const world=decodeValue(save.state);
  const env={sim:{tables,world}};
  const ids=[];
  const state=tables.states.rows[0].id,nation=tables.nations.rows[0].id;
  const actor={type:'state',id:state},other={type:'state',id:tables.states.rows[1].id};
  const reasons=[
    {week:0,kind:'profession',actor,act:'promote',target:{type:'profession',id:'mechanics'},amount:1.25},
    {week:0,kind:'disease',actor,act:'begin',because:[{factor:'city_pressure',value:78}]},
    {week:0,kind:'migrate',actor:other,act:'move',target:actor,amount:.3},
    {week:0,kind:'migrate',actor,act:'move',target:other,amount:1.5,because:[{factor:'gap',value:.12},{factor:'cost_weeks',value:3}]}
  ];
  env.hist=createHistory({dims:world.dims});
  env.hist.push({week:0,reasons,arrays:{}});
  for(const kind of ['pop','literacy','jobless'])ids.push(kind+':'+nation);
  for(const kind of ['births','deaths','natural','net'])ids.push('vital:'+nation+':'+kind);
  for(const kind of ['pop','literacy','jobless','needs','mix','moves','fed','rent','disease','deaths','migration'])
    ids.push(kind+':'+state);
  for(const {id:p} of tables.professions.rows){
    for(const kind of ['wage','realwage','literacy','needs'])ids.push(kind+':'+state+':'+p);
    ids.push('egap:'+nation+':'+p);
  }
  const result=JSON.parse(execFileSync('dotnet',['bin/Release/net8.0/NativePeopleChecks.dll',dir,id],
    {cwd,input:JSON.stringify({save,ids,reasons}),maxBuffer:64*1024*1024,windowsHide:true}));
  for(const key of ids)try {assert.deepStrictEqual(result[key],JSON.parse(JSON.stringify(explain(env,key))),id+' '+key);}catch(e){console.error(e.message.slice(0,600));process.exitCode=1;}
  if(!process.exitCode)console.log(id,ids.length,'read-only explanations matched');
}
