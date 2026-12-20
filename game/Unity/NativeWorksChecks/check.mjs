import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {decodeValue} from '../../saves/codec.js';
import {restoreRng} from '../../core/rng.js';
import {dialsOf} from '../../core/ai/personality.js';
import {run,fillGovernment} from '../../core/ai/works.js';
import '../../core/stages/politics.js';

const cwd=import.meta.dirname, dir=resolve(process.argv[2]);
const read=name=>readFileSync(resolve(dir,name));
execFileSync('dotnet',['build','-c','Release','--nologo'],{cwd,stdio:'inherit'});
for(const {id} of JSON.parse(read('catalog.json'))) {
  if(process.argv.length>3&&!process.argv.slice(3).includes(id))continue;
  const tables=JSON.parse(read(id+'.runtime.json'));
  for(const t of Object.values(tables))t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const save=JSON.parse(gunzipSync(read(id+'.opening.gz')));
  const tests=[], expected=[];
  for(const [week,band] of [[0,0],[1,0],[14,-2],[26,2]]) {
    const world=decodeValue(save.state),a=world.ai,orders=structuredClone(save.inbox),reasons=[];
    const counts=new Map();
    for(const n of world.states.nation)if(n>=0)counts.set(n,(counts.get(n)??0)+1);
    const n=[...counts.keys()].sort((i,j)=>counts.get(j)-counts.get(i))[0];
    const d=dialsOf(world,tables,n),rng=restoreRng(save.rng);
    if(week>0){world.week=week;a.band[n]=band;}
    tests.push({n,d,week,band});
    const ctx={world,tables,scratch:{},rng,issue:x=>orders.push(x),reason:x=>reasons.push({week,...x}),handlers:{state_build:1,nudge:1}};
    const units=run(ctx,n,d);
    expected.push({units,inbox:orders,reasons,score:a.planR[n],type:a.planType[n],state:a.planState[n],
      intents:a.intents[n],recent:a.recent[n],rng:rng.getState()});
  }
  {
    const world=decodeValue(save.state), reasons=[];
    const sector=world.buildings.find(b=>b.type==='construction'&&!b.closed);
    const n=sector?world.states.nation[sector.state]:0;
    world.ai.autoBuild=new Uint8Array(world.dims.nNations).fill(1);
    world.setup.player=n;
    world.nations.treasury[n]=1e12;
    const before=world.sites.length;
    tests.push({fill:true,n});
    fillGovernment({world,tables,scratch:{},reason:x=>reasons.push({week:world.week,...x})},n);
    expected.push({reasons,sites:world.sites.slice(before).map(b=>[b.state,b.type,b.size,b.cost])});
  }
  const out=execFileSync('dotnet',['bin/Release/net8.0/NativeWorksChecks.dll',dir,id],
    {cwd,input:tests.map(t=>JSON.stringify(t)).join('\n'),encoding:'utf8'});
  assert.deepStrictEqual(out.trim().split(/\r?\n/).map(x=>JSON.parse(x)),JSON.parse(JSON.stringify(expected)));
  console.log(id,tests.length,'works decisions',expected.reduce((a,b)=>a+(b.inbox?.length??0),0),'orders',expected.at(-1).sites.length,'automatic starts');
}
