import {execFileSync} from 'node:child_process';
import {deepStrictEqual,ok} from 'node:assert';
import {resolve,join} from 'node:path';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {pathToFileURL} from 'node:url';
import {loadTables} from '../../data/load.js';
import {decodeValue} from '../../saves/codec.js';
import {createRng,restoreRng} from '../../core/rng.js';
import {weekly} from '../../core/trade/overseas.js';
import {overseasInputs,applyOverseas} from '../Tools/views/overseas.mjs';

const dir=resolve(process.argv[2] ?? join(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const {tables}=await loadTables(['tables','aurelith'].map(s=>pathToFileURL(resolve(import.meta.dirname,'../../data',s))));
const opening=decodeValue(JSON.parse(gunzipSync(readFileSync(join(dir,'aurelith.opening.gz')))).state);
const fixtures=[];
function context(world,rng){
  const reasons=[];
  return {world,rng,tables,reasons,reason:r=>reasons.push({week:world.week,...r})};
}
function fixture(label,week,edit=()=>{}) {
  const rng=createRng('overseas '+label);
  rng.stream('other').next();
  if (week>0)rng.stream('overseas').next();
  const world=structuredClone({week,dims:opening.dims,continent:{overseas:opening.continent.overseas,bullion:opening.continent.bullion}});
  const o=world.continent.overseas;
  edit(o,world);
  const actual=context(world,rng), expected=context(structuredClone(world),restoreRng(rng.getState()));
  const packet=overseasInputs(actual);
  weekly(expected);
  fixtures.push({label,packet,actual,expected});
}

fixture('opening',0);
fixture('missing bullion',51,(o,w)=>{delete w.continent.bullion; o.cycleOn=0;});
fixture('zero regions',52,o=>{
  for(const [key,value] of Object.entries(o)) if(ArrayBuffer.isView(value))o[key]=new value.constructor(0);
});
for (const [j,mode] of ['regular','barter','thin','glut','rich','seller transfer','no buyer','stopped','legacy'].entries()){
  fixture(mode,52+j*13,(o,w)=>{
    const G=w.dims.nGoods;
    w.continent.bullion={goldStock:200,goldStock0:100};
    o.cycleOn=mode==='stopped'?0:1;
    o.normal0=new Float64Array(o.normal.length);
    for(const key of ['wkRefill','wkBought','wkSent','wkSold','wkSpoil'])o[key].fill(99);
    for(let r=0;r<o.purse.length;r++){
      const onlySeller=r===0||mode==='no buyer';
      o.normalPurse[r]=onlySeller?0:(100+r);
      o.purse[r]=onlySeller?(mode==='seller transfer'?1e8:100):
        o.normalPurse[r]*2*({barter:.19,thin:.2,glut:.5,rich:4}[mode]??1);
      for(let g=0;g<G;g++){
        const i=r*G+g;
        o.side[i]=g%7===0?0:onlySeller||g%3===0?-1:1;
        o.status[i]=(i+1)%4;
        o.normal0[i]=i%5===0?0:i%2?40:100;
        o.normal[i]=o.normal0[i]*(i%3===0?1.4:1);
        o.price[i]=1+g/7;
        o.ref[i]=1+i/10;
        o.pool[i]=[0,99,19.99][i%3];
        o.cycle[i]=.9+(i%8)/40;
        for(let k=0;k<52;k++){
          o.shipped[i*52+k]=mode==='glut'?15:(i*k%10)/10;
          o.bought[i*52+k]=i%2===1?(i*k%27)/2:1.41;
        }
      }
    }
    if(mode==='legacy')o.normal0=new Float64Array(1);
  });
}
const opts={cwd:import.meta.dirname,encoding:'utf8'};
execFileSync('dotnet',['build','-c','Release','--nologo'],{...opts,stdio:'inherit'});
const input=fixtures.map(f=>JSON.stringify(f.packet)).join('\n')+'\n';
const lines=execFileSync('dotnet',['bin/Release/net8.0/OverseasChecks.dll',dir],{...opts,input,maxBuffer:16*1024*1024}).trim().split(/\r?\n/);
const acts=new Set();
for(const [i,{label,packet,actual,expected}] of fixtures.entries()) {
  applyOverseas(actual,JSON.parse(lines[i]));
  deepStrictEqual(actual.rng.getState(),expected.rng.getState(),label+' stream');
  deepStrictEqual(actual.reasons,expected.reasons,label+' reasons');
  deepStrictEqual(actual.world,expected.world,label+' state');
  for(const reason of actual.reasons)acts.add(reason.act);
  if (i===0) console.log('Opening data bytes',packet.data.length,'in',lines[i].length,'out');
  if(label==='seller transfer')ok(actual.world.continent.overseas.purse[0]<1e8);
}
for(const act of ['barter','glut','thin_purse','normal'])ok(acts.has(act),act);
console.log(fixtures.length,'isolated overseas updates matched, including rings, purses, RNG, prices, refill and all status transitions');
