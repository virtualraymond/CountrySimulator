import '../../core/tick.js';
import {createRng} from '../../core/rng.js';
import {drawLeaders,calcWants} from '../../core/politics/groups.js';
import {gather} from '../../core/politics/inputs.js';
import {decodeValue} from '../../saves/codec.js';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {gunzipSync} from 'node:zlib';
import {deepStrictEqual,equal} from 'node:assert/strict';
const dir=resolve(process.argv[2]);
const {groupLeaders}=await import(pathToFileURL(resolve(dir,'Runtime/views/group-leaders.mjs')));
const read=file=>readFileSync(resolve(dir,file));
const opts={cwd:import.meta.dirname,encoding:'utf8',windowsHide:true,maxBuffer:32*1024*1024};
execFileSync('dotnet',['build','-c','Release'],opts);
for(const {id} of JSON.parse(read('catalog.json'))) {
  const tables=JSON.parse(read(id+'.runtime.json'));
  for(const t of Object.values(tables))t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const w=decodeValue(JSON.parse(gunzipSync(read(id+'.opening.gz'))).state);
  if(!w.politics)continue;
  const pin=gather({world:w,tables}),cases=[];
  for(let i=0;i<6;i++){
    const first=i===0;
    const context=()=>{
      const log=[],p=structuredClone(w.politics);
      if(i>=2){
        p.retire.fill(0);p.governance?.fill(1);p.clout.fill(.45);
        p.grainN=4;
        for(let j=0;j<p.grainYear.length;j++)p.grainYear[j]=j%4;
      }
      return {tables,world:{...w,politics:p,week:52*i},rng:createRng(1+i),reason:r=>log.push(r),log};
    };
    const a=context(),b=context(),snapshot={...pin,jobless:pin.jobless.slice(),deathRate:pin.deathRate.slice()};
    if(i>=3){snapshot.jobless.fill(i===3?.03:.11);snapshot.deathRate.fill(31);}
    for(let n=0;n<w.dims.nNations;n++){
      if(!first)calcWants(b,snapshot,n);
      drawLeaders(b,snapshot,n,first);
    }
    const gen=groupLeaders(a,snapshot,first);
    cases.push({packet:gen.next().value.packet,check(reply){
      equal(gen.next(reply).done,true);
      deepStrictEqual(a.log,b.log);
      deepStrictEqual(a.rng.getState(),b.rng.getState());
      deepStrictEqual(a.world.politics,b.world.politics);
    }});
  }
  const input=cases.map(c=>JSON.stringify(c.packet)).join('\n')+'\n';
  const rows=execFileSync('dotnet',['bin/Release/net8.0/Parity.dll','groupLeaders'],{...opts,input}).trim().split(/\r?\n/);
  equal(rows.length,cases.length);
  cases.forEach((c,i)=>c.check(JSON.parse(rows[i])));
  console.log(id,6*w.dims.nNations,'leadership and law preference reviews matched');
}
