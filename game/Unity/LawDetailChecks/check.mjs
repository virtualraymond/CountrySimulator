import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {decodeValue,encodeValue} from '../../saves/codec.js';
import {answerDetail} from '../../worker/detail.js';

const dir=resolve(process.argv[2]),cwd=import.meta.dirname;
execFileSync('dotnet',['build','-c','Release'],{cwd,stdio:'inherit'});
const ids=['bureaucracy','police','home_affairs','schools','health','workplace','socialSecurity'];
for(const id of ['test5','mid12','aurelith']){
  const path=resolve(dir,id);
  const tables=JSON.parse(readFileSync(path+'.runtime.json'));
  for(const t of Object.values(tables))t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const save=JSON.parse(gunzipSync(readFileSync(path+'.opening.gz')));
  if(!save.state.politics)continue;
  const fixtures=[],expected=[];
  function test(world,n){
    fixtures.push(JSON.stringify({save:{...save,state:encodeValue(world)},n}));
    const detail=what=>answerDetail({sim:{world,tables},me:n},{what});
    expected.push({services:Object.fromEntries(ids.map(k=>[k,detail(k)])),movements:detail('movements')});
  }
  test(decodeValue(save.state),0);
  if(id==='aurelith')for(let step=0;step<4;step++){
    const w=decodeValue(save.state),n=0;
    w.nations.education[n]=step;
    w.nations.policing[n]=step;w.nations.internalSecurity[n]=step;
    w.nations.healthSystem[n]=step;w.nations.poorRelief[n]=step;
    w.politics.law[4]=Math.min(2,step);w.politics.law[10]=step;
    w.nations.tech.fill(1);w.nations.bureaucracy[n]=3;
    for(const k of ['schools','socsec','health','workplace']){
      w[k]={level:[3],size:[2.15]};
      w[k].level=Array(w.dims.nNations).fill(3);w[k].size=Array(w.dims.nNations).fill(2.15);
    }
    w.security={police:{level:[4],size:[1.25]},home_affairs:{level:[2],size:[1.6]}};
    w.diplo.union[n]=0;w.diplo.blocs=[{leader:0,principles:{advanced_research:step}}];
    w.politics.mov={list:tables.movements.rows.map((r,i)=>({nation:n,id:i,type:i,typeId:r.id,support:i%3/4,popular:.25,
      strength:.4,activism:i%5*.25,prevSupport:.1,target:.4,supports:[0,1],influences:[2,3],
      action:i<step?{kind:'bolster',since:i}:null})),rev:[{id:1,progress:.25}]};
    test(w,n);
  }
  const result=execFileSync('dotnet',['bin/Release/net8.0/LawDetailChecks.dll',path+'.runtime.json'],
    {cwd,input:fixtures.join('\n')+'\n',encoding:'utf8',maxBuffer:64*1024*1024}).trim().split(/\r?\n/);
  result.forEach((line,i)=>{
    const got=JSON.parse(line);
    for(const key of ids)assert.deepEqual(got.services[key],expected[i].services[key],id+' '+i+' '+key);
    assert.deepEqual(got.movements,expected[i].movements,id+' '+i+' movements');
  });
  console.log(id,fixtures.length,'read-only services and movements matched');
}
