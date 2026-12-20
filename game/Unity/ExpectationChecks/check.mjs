import {execFileSync} from 'node:child_process';
import {deepStrictEqual,ok} from 'node:assert';
import {resolve,join} from 'node:path';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {pathToFileURL} from 'node:url';
import {loadTables} from '../../data/load.js';
import {decodeValue} from '../../saves/codec.js';
import {signals, floorOf, linesOf, needs, expectedWeek, decisionMargin} from '../../core/labour/market.js';
import {labourParams} from '../../core/labour/params.js';
import {recipeOf, salesShare} from '../../core/production.js';
import {legalMixes,idOf} from '../../core/pm.js';
import {HOLDER} from '../../core/money.js';
import {MAPS} from '../../ui/session.js';

const dir=resolve(process.argv[2] ?? join(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const code=readFileSync(new URL('../Tools/views/expectations.mjs',import.meta.url),'utf8')
  .replaceAll("'../core/","'"+new URL('../../core/',import.meta.url).href);
const {expectationInputs,applyExpectations}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
const fixtures=[];
const cases=new Set();
for (const map of MAPS.filter(m=>['aurelith','test5'].includes(m.id))) {
  const {tables}=await loadTables([map.tables,map.map].map(x=>pathToFileURL(resolve(import.meta.dirname,'../..',x))));
  const lp=labourParams(tables);
  const seed=JSON.parse(gunzipSync(readFileSync(join(dir,map.id+'.opening.gz'))));
  for (const mode of ['opening','restart','sales','methods','mixes','empty']) {
    if(mode==='mixes' && !tables.methodsteps) continue;
    const world=decodeValue(structuredClone(seed.state));
    const ctx={world,tables,scratch:{nativeSignals:[]},reason(){},alert(){}};
    if (mode==='empty') world.buildings=[];
    if ((mode==='methods'||mode==='mixes') && tables.methods) {
      const original=world.buildings.find(b=>!b.plot && b.ownerType!==HOLDER.TREASURY);
      const methods=mode==='methods' ? tables.methods.rows : tables.buildings.rows.flatMap(({id})=>{
        const mixes=legalMixes(tables,id);
        return mixes.length ? [{building:id,id:idOf(tables,mixes[mixes.length-1])}] : [];
      });
      world.buildings=methods.map((m,i)=>({...structuredClone(original),id:'method-'+i,
        type:m.building,method:m.id,run:1,capacity:3,levels:3,emp:undefined,empP:undefined}));
    }
    if (mode!=='opening') {
      world.labour.pins=[];
      world.invest ??= {};
      world.invest.fillLast=Float64Array.from(world.markets.pe,(_,i)=>(i%13-1)/10);
      if(world.services?.pe) world.services.fill=Float64Array.from(world.services.pe,(_,i)=>i%2?.3:0);
      world.mods.output=Float64Array.from(world.markets.pe,(_,i)=>i%17===0?0:.72+i%6/10);
      if(mode==='sales') delete world.states.fertility;
    }
    needs(ctx);
    const expected=new Array(world.buildings.length);
    for (const [b,bd] of world.buildings.entries()){
      if (bd.plot || bd.mothballed || bd.closed || !(bd.capacity>0) || bd.ownerType===HOLDER.TREASURY ||
          tables.buildings?.rows[tables.buildings.index.get(bd.type)]?.public===true) continue;
      const recipe=recipeOf(tables,bd), lines=linesOf(tables,lp,bd);
      if (mode!=='opening') {
        bd.levels=b%3?41:1;
        if(mode==='restart'||mode==='methods') bd.emp.fill(0);
        else bd.emp=lines.map(l=>l.perCap*bd.capacity*.5);
        if (b%7===0) world.labour.pins.push({building:bd.id,margin:.15});
        if (b%3===1) bd.wage=0;
        bd.soldAvg={}; bd.held={};
        for(const {item} of recipe.outputs) if(item.kind==='good') {
          const id=tables.goods.rows[item.idx].id;
          if (b%5) bd.soldAvg[id]=b%4===0?0:.031;
          bd.held[id]=b%2?.02:.15;
        }
      }
      const sig=signals(world,tables,b), floor=floorOf(world,lp,bd,lines);
      ctx.scratch.nativeSignals[b]={sig,floor};
      const priced=bd.wage<floor-1e-12?{...bd,wage:floor}:bd;
      let staff=0, need=0;
      for(let j=0;j<lines.length;j++){staff+=bd.emp[j];need+=ctx.scratch.emp.need[b][j];}
      const dm=decisionMargin(world,tables,priced,lines,sig,staff,need);
      const x=expectedWeek(world,tables,priced,lines,priced.wage);
      const sold=dm.under||sig.pm?1:salesShare(world,tables,priced);
      expected[b]={dm,x,sold};
      if (recipe.outputs.length>1) cases.add('joint');
      if (recipe.outputs.some(o=>o.item.kind==='service')) cases.add('services');
      if (dm.under) cases.add('restart');
      if (sig.pm) cases.add('pin');
      if (sold>0 && sold<1) cases.add('sales');
      if (sold===0) cases.add('unsold');
      if (priced!==bd) cases.add('floor');
    }
    fixtures.push({label:map.id+' '+mode,expected,packet:{...expectationInputs(ctx),map:map.id}});
  }
}
const opts={cwd:import.meta.dirname,encoding:'utf8'};
execFileSync('dotnet',['build','-c','Release','--nologo'],{...opts,stdio:'inherit'});
const input=fixtures.map(f=>JSON.stringify(f.packet)).join('\n')+'\n';
const lines=execFileSync('dotnet',['bin/Release/net8.0/ExpectationChecks.dll',dir],{...opts,input,maxBuffer:32*1024*1024}).trim().split(/\r?\n/);
for(const [i,{packet,expected,label}] of fixtures.entries()) {
  const scratch={};
  applyExpectations({scratch,world:{buildings:{length:expected.length}}},JSON.parse(lines[i]));
  for(const [b,value] of expected.entries()) deepStrictEqual(scratch.nativeExpectations[b],value,label+' '+b);
  ok(packet.count===expected.filter(Boolean).length);
  console.log(label,packet.count,'private employers',packet.data.length,'input and',lines[i].length,'output bytes');
}
for(const key of ['restart','pin','sales','unsold','floor','joint','services'])ok(cases.has(key),key);
