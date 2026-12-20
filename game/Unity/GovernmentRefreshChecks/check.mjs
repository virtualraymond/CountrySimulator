import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { NG, NLG, L, G, LG_IDS } from '../../core/politics/consts.js';
await import('../../core/stages/politics.js');
const {refreshGovernment,allocatePolitics,initHead}=await import('../../core/politics/elections.js');
const content=resolve(process.argv[2] ?? resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
await import(pathToFileURL(resolve(content,'Runtime/core/stages/politics.js')));
const {governmentRefresh}=await import(pathToFileURL(resolve(content,'Runtime/views/government-refresh.mjs')));
function dotnet(args,input) {
  const r=spawnSync('dotnet',args,{cwd:import.meta.dirname,encoding:'utf8',input,maxBuffer:32*1024*1024});
  if (r.error) throw r.error;
  if (r.status) throw Error(r.stdout+r.stderr);
  return r.stdout.trim();
}
const table=rows=>({rows,index:new Map(rows.map((r,i)=>[r.id,i]))});
function fixture(mode,N) {
  const laws=LG_IDS.flatMap((group,k)=>[2,0,1].map(order=>({id:group+order,order,group,
    groupName:k%2?'Group '+k:undefined,name:order?'Law '+order:undefined,
    needs:order===2?['tech']:[],stances:Object.fromEntries(G.map((id,g)=>[id,((g+order*k)%5)-2]))})));
  const tables={nations:table(Array.from({length:N},(_,n)=>({id:n,governance:['monarchy','presidential_republic','parliamentary_republic','none'][n%4]})))};
  if (mode!=='bare') {
    tables.laws=table(laws);
    tables.techs=table([{id:'tech'}]);
  }
  const p={leader:new Uint8Array(N*NG),law:new Uint8Array(N*NLG),ruling:new Int8Array(N),
    clout:new Float64Array(N*NG),calc:new Int8Array(N*NG*laws.length).fill(127),
    stanceMods:[{group:1,nation:3,step:0,until:101,add:.5}]};
  allocatePolitics(p,N);
  if (mode!=='legacy') initHead(p,tables);
  if (mode!=='bare') p.taxPressure=new Uint8Array(N);
  const f={on:new Uint8Array(N*5),rate:new Float64Array(N*5),band:new Float64Array(N*3),duty:new Float64Array(N*4)};
  const world={week:100,politics:p,dims:{nNations:N,nGoods:4},nations:{tech:Uint8Array.from({length:N},(_,n)=>n%2)},
    events:{cards:[{event:'L11',nation:3,unit:{rebels:[0,1]}},{event:'L11',nation:3,unit:{rebels:[1,7]}},
      {event:'L11',nation:4},{event:'L12',nation:3,unit:{rebels:[3]}}]}};
  if (mode==='full') world.fiscal=f;
  for (let n=0;n<N;n++) {
    p.cabinet[n]=n;
    p.law[n*NLG+L.FRANCHISE]=n%3;
    p.ruling[n]=n%NG;
    if (p.rulers) {
      p.headGroup[n]=n%2?-1:2;
      if (n%5===0) p.rulers[n]={serial:9};
      p.governance[n]=n%5;
      p.confidence[n]=(n%13)/12;
      p.confidenceRelief[n]=(n%11)/10;
      p.reliefEnd[n]=n*4;
      p.impositionUntil[n]=n*2;
      p.insurrection[n]=255;
      p.ideology[n]=[{stale:true}];
    }
    for (let g=0;g<NG;g++) {
      const i=n*NG+g;
      p.party[i]=n%4===0?-1:g%3;
      p.votes[i]=(g+1)/36;
      p.clout[i]=n%2?(g+1)/36:1/8;
      p.leader[i]=i%2;
      p.calc[i*laws.length+3]=g%3-1;
    }
    f.on[n*5+n%5]=1;
    const band=Math.floor(n/5)%5;
    f.rate[n*5+1]=[0,.475,.625,.775,.925][band];
    f.rate[n*5]=1.5*f.rate[n*5+1];
    f.rate[n*5+3]=[0,.0375,.075,.125,.175][band];
    f.band[n*3+2]=.2*f.rate[n*5+1];
    const d=[0,.175,.225,.275,.325][band];
    f.duty.set([d,0,-1,d],n*4);
  }
  return {world,tables};
}
dotnet(['build','-c','Release']);
for (const mode of ['full','legacy','bare']) {
  const ctx=fixture(mode,mode==='legacy'?17:256), expected=structuredClone(ctx.world);
  for (let n=0;n<expected.dims.nNations;n++) refreshGovernment(expected,ctx.tables,n);
  const gen=governmentRefresh(ctx),{phase,packet}=gen.next().value;
  assert.equal(phase,'governmentRefresh');
  const answer=JSON.parse(dotnet(['bin/Release/net8.0/GovernmentRefreshChecks.dll'],JSON.stringify(packet)));
  assert.ok(gen.next(answer).done);
  assert.deepEqual(ctx.world,expected,mode);

  // Keep old values even after research and stance changes. An absent entry
  // alone is rebuilt. An empty array still counts as a cached entry.
  const p=ctx.world.politics;
  p.calc.fill(2);
  ctx.world.nations.tech.fill(1);
  p.ideology[3]=[[{weight:2,name:'Stored',group:'Saved',values:[-2,2,0,0,2,0,0,-2]},
                  {weight:.25,name:'Other',group:'Saved',values:[2,-2,0,0,2,0,0,-2]}]];
  p.ideology[6]=null;
  p.ideology[7]=[];
  p.rulers[4]=null;
  p.confidence[2]=0;
  ctx.world.events.cards=[];
  ctx.world.week=213;
  const previous=p.ideology.slice(),weekly=structuredClone(ctx.world);
  for (let n=0;n<weekly.dims.nNations;n++) refreshGovernment(weekly,ctx.tables,n,false);
  const repeat=governmentRefresh(ctx,false),step=repeat.next().value;
  assert.equal(step.phase,'governmentRefresh');
  const output=JSON.parse(dotnet(['bin/Release/net8.0/GovernmentRefreshChecks.dll'],JSON.stringify(step.packet)));
  assert.ok(repeat.next(output).done);
  assert.deepEqual(ctx.world,weekly,'weekly '+mode);
  for (const [n,entry] of previous.entries()) if (entry) assert.equal(p.ideology[n],entry);
}
for (const politics of [null,{}, {cabinet:new Uint8Array(2)}]) {
  const ctx={world:{politics,dims:{nNations:2}}},before=structuredClone(ctx);
  assert.ok(governmentRefresh(ctx).next().done);
  assert.deepEqual(ctx,before);
}
console.log('GovernmentRefreshChecks: annual and weekly refresh across all 255 cabinets, legacy heads, absent laws and empty governments matched.');
