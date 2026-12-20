import {execFileSync} from 'node:child_process';
import {deepStrictEqual,ok} from 'node:assert';
import {resolve,join} from 'node:path';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {pathToFileURL} from 'node:url';
import {loadTables} from '../../data/load.js';
import {decodeValue} from '../../saves/codec.js';
import {signals,floorOf,linesOf} from '../../core/labour/market.js';
import {labourParams} from '../../core/labour/params.js';
import {HOLDER} from '../../core/money.js';
import {registerHooks} from '../../core/hooks.js';
import {MAPS} from '../../ui/session.js';

const dir=resolve(process.argv[2] ?? join(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const code=readFileSync(new URL('../Tools/views/signals.mjs',import.meta.url),'utf8')
  .replaceAll("'../core/","'"+new URL('../../core/',import.meta.url).href);
const {signalInputs,applySignals}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
const fixtures=[];
for (const map of MAPS.filter(m=>['aurelith','test5'].includes(m.id))) {
  const {tables}=await loadTables([map.tables,map.map].map(x=>pathToFileURL(resolve(import.meta.dirname,'../..',x))));
  const lp=labourParams(tables);
  const seed=JSON.parse(gunzipSync(readFileSync(join(dir,map.id+'.opening.gz'))));
  for (const mode of ['opening','packages','baskets','missing','empty']) {
    const world=decodeValue(structuredClone(seed.state)), h=world.households;
    const ctx={world,tables,scratch:{}};
    if (mode==='empty') world.buildings=[];
    if (mode!=='opening') {
      const G=world.dims.nStates*lp.nP;
      h.payC=Float64Array.from({length:G*4},(_,i)=>[1,3,6,10][i%4]);
      h.payS=Float64Array.from({length:G},(_,i)=>i%5/10);
      h.payB=new Float64Array(G).fill(.25);
      h.wlE=Float64Array.from({length:G},(_,i)=>i%17);
      h.rho=Float64Array.from({length:G},(_,i)=>i%5/3);
      if (mode==='packages') {
        // Irregular, non-monotone prices catch accidental binary searches.
        h.payPackages=Float64Array.from({length:G*100},(_,i)=>i%7 ? (i%100)/4 : 0);
        for(let g=0;g<G;g++)h.payPackages[100*g+90]=2;
      } else delete h.payPackages;
      if(mode==='missing') {delete h.payC;delete h.rho;delete h.wlE;}
      world.labour.pins=[];
      for(const [i,b] of world.buildings.entries()){
        if(b.plot)continue;
        b.wage=[0,.1,1,1.3,2.5,3,5,8,9.5,10,10.2,22,60,30000][i%14];
        b.revE=i%3?100:0;b.costE=i%5?30:0;b.cash=i+1;
        if(i%4===0)b.emp?.fill(0);
        if(i%7===1)world.labour.pins.push({building:b.id,margin:-.3,reserve:.15,rho:1.23});
        if(i%7===2)world.labour.pins.push({building:b.id,margin:.4,from:world.week+2});
        if(i%7===3)world.labour.pins.push({building:b.id,rho:0});
        if(i%7===4)world.labour.pins.push({building:b.id,margin:0,reserve:0});
      }
    }
    registerHooks({lawWageFloor:(_,s,p)=>mode==='opening'?0:(s%4+p%3)/2});
    const expected=new Array(world.buildings.length);
    for (const [b,bd] of world.buildings.entries()){
      if (bd.plot || bd.mothballed || bd.closed || !(bd.capacity>0) || bd.ownerType===HOLDER.TREASURY ||
          tables.buildings?.rows[tables.buildings.index.get(bd.type)]?.public===true) continue;
      expected[b]={sig:signals(world,tables,b),floor:floorOf(world,lp,bd,linesOf(tables,lp,bd))};
    }
    fixtures.push({label:map.id+' '+mode,expected,packet:signalInputs(ctx)});
  }
}
const opts={cwd:import.meta.dirname,encoding:'utf8'};
execFileSync('dotnet',['build','-c','Release','--nologo'],{...opts,stdio:'inherit'});
const input=fixtures.map(f=>JSON.stringify(f.packet)).join('\n')+'\n';
const lines=execFileSync('dotnet',['bin/Release/net8.0/SignalChecks.dll'],{...opts,input,maxBuffer:32*1024*1024}).trim().split(/\r?\n/);
for(const [i,{packet,expected,label}] of fixtures.entries()) {
  const scratch={};
  applySignals({scratch,world:{buildings:{length:expected.length}}},JSON.parse(lines[i]));
  deepStrictEqual(scratch.nativeSignals,expected,label);
  ok(packet.count===expected.filter(Boolean).length);
  console.log(label,packet.count,'private employers',packet.data.length,'input and',lines[i].length,'output bytes');
}
