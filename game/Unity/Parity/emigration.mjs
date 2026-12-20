import {deepStrictEqual,ok} from 'node:assert/strict';
import {resolve} from 'node:path';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
import {decodeValue} from '../../saves/codec.js';
import {read} from '../../core/pop/inputs.js';
import {landWeeks} from '../../core/pop/migration.js';
import {berths,decay,planOut} from '../../core/pop/abroad.js';

const dir=resolve(process.argv[2]);
const {emigration}=await import(pathToFileURL(resolve(dir,'Runtime/views/emigration.mjs')));
const tables=JSON.parse(readFileSync(resolve(dir,'aurelith.runtime.json')));
for(const table of Object.values(tables)) table.index=new Map(table.rows.map((r,i)=>[r.id,i]));
const opening=decodeValue(JSON.parse(gunzipSync(readFileSync(resolve(dir,'aurelith.opening.gz')))).state);
const fixtures=[];
for(const mode of [0,1,2,3,4,5]) {
  const world=structuredClone(opening), p=world.pop, date={year:[1836,1895,1901,1853,1860,1836][mode],weekOfYear:8};
  p.switch.overseas=mode!==5;
  p.ref.handWage=mode===4?0:200;
  p.abroad.fill(.025); p.abroad5.fill(.006); p.abroad10.fill(.012); p.arrived.fill(.004);
  world.households.cash.fill(mode===1?.00001:1e6);
  for(const b of world.buildings) if(b.type==='port') {
    if(mode===3) b.closed=true;
    if(mode===2) b.capacity=.00001;
  }
  const ctx={world,tables,date}, I=read(ctx), mf=(mode%2?5:4)*12/52;
  I.u.fill(.25); I.wage.fill(.8); I.wfh.fill(.8);
  const LW=landWeeks(world,tables), exits=[];
  const gen=emigration(ctx,I,mf,LW,exits);
  const {packet}=gen.next().value;
  const ref=structuredClone(world), berth=berths(ref,tables,mf);
  if(p.switch.overseas) decay(ref,mf);
  const expected=p.switch.overseas?planOut({...ctx,world:ref},I,mf,LW,date,berth):[];
  fixtures.push({gen,packet,expected,berth,ref,world,exits});
}
const opts={cwd:import.meta.dirname,encoding:'utf8',windowsHide:true,maxBuffer:32*1024*1024};
execFileSync('dotnet',['build','-c','Release'],opts);
const lines=execFileSync('dotnet',['bin/Release/net8.0/Parity.dll','emigration'],
  {...opts,input:fixtures.map(f=>JSON.stringify(f.packet)).join('\n')+'\n'}).trim().split(/\r?\n/);
let total=0;
fixtures.forEach(({gen,expected,berth,ref,world,exits},i)=>{
  const answer=gen.next(JSON.parse(lines[i]));
  ok(answer.done);
  deepStrictEqual(answer.value,berth);
  deepStrictEqual(exits,expected);
  deepStrictEqual(world.pop,ref.pop);
  if(i<3) ok(exits.length>0);
  total+=exits.length;
});
console.log('Six emigration cases matched',total,'exits including port capacity, cash limits and memory decay');
