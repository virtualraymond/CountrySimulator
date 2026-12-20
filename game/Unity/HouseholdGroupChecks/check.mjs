import {execFileSync} from 'node:child_process';
import {deepStrictEqual} from 'node:assert';
import {resolve,join} from 'node:path';
import {readFileSync} from 'node:fs';
import {labourParams,expectedWl} from '../../core/labour/params.js';
import {workers} from '../../core/labour/market.js';
import {groupQ,plotShares,plotMade} from '../../core/households.js';

const dir=resolve(process.argv[2] ?? join(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const inputs=[],expected=[];
for(const mode of ['packages','baskets','test','generic']){
  const raw=JSON.parse(readFileSync(join(dir,'aurelith.json'),'utf8'));
  if(mode!=='packages'){
    const needs=['staple_food','heat_and_light','lodging','household_goods','fine_goods','modern_goods','stimulants','intoxicants','luxury_drinks','clothing'];
    raw.needs.rows=needs.map((id,i)=>({id,goods:[{good:raw.goods.rows[0].id}],
      basket:{subsistence:.13+i,basic:1.45+i,comfortable:2.98+i,prosperous:4.35+i}}));
  }
  if(mode==='test'||mode==='generic')delete raw.methods;
  if(mode==='generic')delete raw.professions;
  const tables=Object.fromEntries(Object.entries(raw).map(([name,t])=>[name,{...t,index:new Map(t.rows.map((r,i)=>[r.id,i]))}]));
  const lp=labourParams(tables),np=lp.nP,ng=tables.goods.rows.length;
  const packet={tables:JSON.stringify(raw),rows:[]};
  const result={ids:lp.ids,strata:lp.strata,wp:Array.from(lp.WP,Boolean),owner:Array.from(lp.OWNER,Boolean),
    rate:[...lp.RATE],bline:[...lp.BLINE],pw:[...lp.PW],part:[...lp.PART],rows:[]};
  for(let j=0;j<9;j++){
    const row={tier:j%3,eSv:j/8,own:j===5?100:1.3,crew:j/7,capacity:j===1?0:65,run:j===2?0:.77,
      yield:.8,land:4.2,fertility:j%2?null:1.13,mod:.914,groups:[]};
    const heads=new Float64Array(2*np),startAges=new Float64Array(6*np);
    const pop={on:j%3!==1,n:j%3===0?new Float64Array(6*np):null,city:j%3===2?new Float64Array(2*np):null};
    const output=new Float64Array(2*ng).fill(row.mod);
    const onPlot=j%2?null:Array.from(heads,(_,i)=>i*.192);
    row.onPlot=onPlot;
    const world={dims:{nGoods:ng},pop,households:{heads,startAges,onPlot,tier:[0,row.tier]},
      labour:{crewPeas:[0,row.crew],plotYield:[0,row.yield],plotP0:[0,row.land]},
      states:{fertility:row.fertility==null?null:[0,row.fertility]},mods:{output}};
    const quantities=[];
    for(let p=0;p<np;p++){
      const g=np+p,h=heads[g]=(p+j)%7===0?0:52+p*.31;
      if(pop.n)pop.n[g*3+1]=j===3?110:34;
      if(pop.city)pop.city[g]=h*.48;
      if(j%2)startAges[g*3+1]=.63;
      const lit=p/8-.2,sub=j/6-.11;
      row.groups.push({heads:h,adults:pop.n?.[g*3+1],city:pop.city?.[g],lit,sub,
        startAdult:startAges[g*3+1],startTotal:startAges[g*3+1]});
      const q=groupQ(world,lp,1,p,row.eSv);
      quantities.push([workers(world,lp,1,p),expectedWl(lp,p,lit,sub),[...q.q],[...q.ds],q.dc??1,q.market??1]);
    }
    packet.rows.push(row);
    result.rows.push([quantities,[...plotShares(world,tables,lp,1,row.own)],
      plotMade(world,tables,{state:1,capacity:row.capacity,run:row.run})]);
  }
  inputs.push(JSON.stringify(packet));
  expected.push(result);
}
const opts={cwd:import.meta.dirname,encoding:'utf8'};
execFileSync('dotnet',['build','-c','Release','--nologo'],{...opts,stdio:'inherit'});
const lines=execFileSync('dotnet',['bin/Release/net8.0/HouseholdGroupChecks.dll'],
  {...opts,input:inputs.join('\n')+'\n',maxBuffer:32*1024*1024}).trim().split(/\r?\n/);
deepStrictEqual(lines.map(x=>JSON.parse(x)),expected);
console.log(expected.reduce((n,x)=>n+x.ids.length*x.rows.length,0),'isolated profession calculations and 36 plot cases matched');
