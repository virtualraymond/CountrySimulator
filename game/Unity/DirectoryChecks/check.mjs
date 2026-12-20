import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
import {decodeValue,encodeValue} from '../../saves/codec.js';
import {deepStrictEqual} from 'node:assert';

const dir=resolve(process.argv[2]);
const {industry,directoryFacts}=await import(pathToFileURL(join(dir,'Runtime/views/industry-ui.mjs')));
const opts={cwd:import.meta.dirname,windowsHide:true};
if(!process.argv.includes('--no-build')) execFileSync('dotnet',['build','-c','Release'],opts);
const maps=process.argv.includes('--earth')?['earth','earth1836']:['test5','mid12','aurelith'];
for(const map of maps) {
  const read=ext=>readFileSync(join(dir,map+ext));
  const tables=JSON.parse(read('.runtime.json'));
  for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const save=JSON.parse(gunzipSync(read('.opening.gz')));
  const world=decodeValue(save.state);
  const n=0;
  const local=world.buildings.filter(b=>world.states.nation[b.state]===n&&!b.plot);
  if(map==='aurelith') {
    const [first,second,third,fourth]=local;
    const {type,state}=first;
    world.sites.push({nation:n,type,state,size:3,stall:1},
      {nation:n,type,state,size:1,retool:{b:world.buildings.indexOf(second),method:second.method},mat:{iron:3,wood:4},got:{iron:6,wood:1}},
      {nation:n,type,state,size:1,retool:{b:world.buildings.indexOf(fourth),method:fourth.method},mat:{},got:{}});
    world.fiscal.queue.push({nation:n,type,state,size:2},{nation:n,type,state,size:20,leg:0});
    world.politics.strikes.push({until:world.week+1,state});
    world.politics.outMult.fill(0,state*4,state*4+4);
    first.moth=first.capacity/2;
    first.subsidyOrder=true;
    third.bankHeld=true;
    save.state=encodeValue(world);
  }
  const expected=JSON.parse(JSON.stringify({registry:industry({world,tables},n,'registry'),facts:directoryFacts(world,tables,n)}));
  const actual=JSON.parse(execFileSync('dotnet',['bin/Release/net8.0/DirectoryChecks.dll',dir,map,String(n)],
    {...opts,input:map==='aurelith'?JSON.stringify(save):undefined,maxBuffer:256*1024*1024}));
  function compare(a,b,path) {
    if (a && b && typeof a==='object' && typeof b==='object') {
      deepStrictEqual(Object.keys(a).sort(),Object.keys(b).sort(),path);
      for (const k of Object.keys(b)) compare(a[k],b[k],path+'.'+k);
    } else if(a!==b) throw Error(path+' native '+JSON.stringify(a)+' browser '+JSON.stringify(b));
  }
  compare(actual,expected,map);
  const options=Object.values(actual.facts.byId).flatMap(f=>f.plates.flatMap(p=>p.options));
  if(map==='aurelith') {
    deepStrictEqual([...new Set(options.map(x=>x.delivery))].sort(),[0.55,1,null]);
  }
  console.log(map,actual.registry.sites.length,'sites',options.length,'options',options.filter(x=>x.lock).length,'locks');
}
