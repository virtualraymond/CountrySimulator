import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { run } from '../../core/pop/migration.js';
import { meta } from '../../core/pop/state.js';
import { NCOL_FLOW } from '../../core/pop/params.js';

const content=resolve(process.argv[2] ?? resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const {migrationLimitInputs,applyMigrationLimits}=await import(pathToFileURL(resolve(content,'Runtime/views/migration-limits.mjs')));
const {distressInputs,applyDistress}=await import(pathToFileURL(resolve(content,'Runtime/views/distress.mjs')));
const read=name=>JSON.parse(readFileSync(resolve(content,name)));
function dotnet(args,input) {
  const result=spawnSync('dotnet',args,{cwd:import.meta.dirname,encoding:'utf8',input,maxBuffer:32*1024*1024});
  if (result.error) throw result.error;
  if (result.status) throw Error(result.stdout+result.stderr);
  return result.stdout.trim();
}

function fixture(tables,mode) {
  const M=meta(tables), R=M.nR, P=M.nP, S=tables.states.rows.length, N=tables.nations.rows.length, G=S*P;
  const col=(n,f)=>Float64Array.from({length:n},(_,i)=>f(i)), zero=n=>new Float64Array(n);
  const ages=col(G*3,i=>(i%13+1)/7);
  if (mode==='scarce') {
    ages[0]=1e-14; ages[1]=.0007; ages[2]=0;
  }
  const size=g=>ages[g*3]+ages[g*3+1]+ages[g*3+2];
  const pop={nP:P,n:ages,lit:col(G,i=>i%17/16),E:col(G,i=>i%5),qualifications:col(G*P,i=>i%11/13),
    ties:zero(S*S),migNoted:zero(S*(S+R)),outNoted:col(S,i=>i%3 ? 1 : .41),
    abroad:zero(S*R),abroad5:zero(S*R),abroad10:zero(S*R),switch:{overseas:R>0},ref:{handWage:0}};
  for (let i=0;i<S*S;i+=43) pop.ties[i]=i/97;
  for (let i=0;i<pop.migNoted.length;i+=101) pop.migNoted[i]=.331;
  const world={pop,dims:{nStates:S,nNations:N},states:{nation:Int32Array.from({length:S},(_,i)=>i%N)},
    households:{heads:col(G,size),cash:col(G,i=>2+i%7),jobless:col(S,i=>mode==='blocked' ? 99999 : i%7/17),
      incE:col(G,i=>i%13/11),wl:col(G,i=>i%6+1),fE:col(G,i=>i%5/4)},
    politics:{headsPrev:col(G,size),fired:col(G,i=>i/7),rad:col(G,i=>i/17),loy:col(G,i=>i/19)},
    nations:{par:col(N,i=>.7+i%3/5),ownersCash:zero(N),goldNet:zero(N)},
    continent:{overseas:{purse:zero(R)}},buildings:[1,3].map(capacity=>({type:'port',state:0,capacity,cash:0})),
    flows:{pop:zero(NCOL_FLOW*S)}};
  if (mode==='quota') world.diplo={union:new Int32Array(N),blocs:[{leader:0,principles:{freedom_of_movement:3}}]};
  if (mode==='quota') {
    pop.ref.handWage=1.05;
    pop.subWeeks=new Uint8Array(G).fill(8);
  }
  const exits=[], reasons=[];
  if (mode!=='empty') for (let s=S-1;s>=0;s--) {
    const amount=s%4===2 ? .000019 : 4/7, t=mode==='plots' ? S-1 : (s+1)%S;
    const move={kind:'move',s,p:0,g:s*P,t,q:mode==='plots' && M.co>=0 ? M.co : P-1,
      take:[amount/3,amount,amount/7],gap:s+.03,pHome:s/7,pDest:t/9,cost:1.71,chain:.1,room:.033};
    exits.push(move,{...move,p:P-1,g:s*P+P-1,q:0,t:(s+2)%S});
    if (s%2===0) exits.push({...move,gap:133,room:1e-6});
    if (R) exits.push({kind:'emig',s,p:0,g:s*P,r:s%R,t:0,fare:.17,steam:s%2===0,take:move.take,
      gap:.13,pHome:.02,pDest:.27,cost:7,chain:.09});
  }
  return {world,tables,exits,mf:(mode==='quota'?5:4)*12/52,date:{year:1836,month:0,weekOfYear:3},
    scratch:{popBerthUsed:zero(S)},reasons,reason:r=>reasons.push(r)};
}

dotnet(['build','-c','Release']);
let cases=0,plans=0,notes=0;
const actions=new Set();
for (const {id} of read('catalog.json')) {
  const tables=read(id+'.runtime.json');
  for (const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const modes=['empty','mixed','blocked','plots','scarce','quota'];
  const fixtures=modes.map(mode=>fixture(tables,mode));
  const input=fixtures.map(ctx=>JSON.stringify(migrationLimitInputs(ctx,ctx.exits,ctx.mf))).join('\n');
  const results=dotnet(['bin/Release/net8.0/MigrationLimitChecks.dll'],input).split(/\r?\n/);
  assert.equal(results.length,modes.length);
  fixtures.forEach((ctx,i)=>applyMigrationLimits(ctx,ctx.exits,JSON.parse(results[i])));
  const next=fixtures.map(ctx=>JSON.stringify(ctx.world.pop.switch.overseas ? distressInputs(ctx,ctx.mf) : {data:null})).join('\n');
  const distress=dotnet(['bin/Release/net8.0/MigrationLimitChecks.dll','distress'],next).split(/\r?\n/);
  fixtures.forEach((ctx,i)=>{
    const expected=fixture(tables,modes[i]), label=id+' '+modes[i];
    run(expected,expected.exits,expected.mf,expected.date);
    if (ctx.world.pop.switch.overseas) applyDistress(ctx,JSON.parse(distress[i]));
    assert.deepEqual(ctx.exits,expected.exits,label+' exit order');
    assert.deepEqual(ctx.scratch,expected.scratch,label+' berths');
    assert.deepEqual(ctx.reasons,expected.reasons,label+' reasons');
    for (const key of Object.keys(expected.world))
      assert.deepEqual(ctx.world[key],expected.world[key],label+' '+key);
    for (const r of ctx.reasons) actions.add(r.act);
    cases++; plans+=ctx.exits.length; notes+=ctx.reasons.length;
  });
}
assert.deepEqual([...actions].sort(),['cap','distress','emigrate','move']);
console.log(`MigrationLimitChecks: ${cases} fixtures, ${plans} ordered exits, ${notes} reasons, exact movement and money parity.`);
