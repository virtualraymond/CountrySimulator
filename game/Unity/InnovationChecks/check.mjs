import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { weeklyInnovation, QUEUE, RESEARCH_CHECK } from '../../core/research/research.js';
import { decodeValue } from '../../saves/codec.js';

const content=resolve(process.argv[2] ?? resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const {innovationInputs,applyInnovation}=await import(pathToFileURL(resolve(content,'Runtime/views/innovation.mjs')));
const read=name=>readFileSync(resolve(content,name));
function dotnet(args,input) {
  const result=spawnSync('dotnet',args,{cwd:import.meta.dirname,encoding:'utf8',input,maxBuffer:32*1024*1024});
  if (result.error) throw result.error;
  if (result.status) throw Error(result.stdout+result.stderr);
  return result.stdout.trim();
}

function fixture(tables,base,mode) {
  const w=structuredClone(base), r=w.research, ctx={world:w,tables,date:{monthEnd:mode==='month',weekOfMonth:2}};
  if (!r || mode==='opening') return ctx;
  w.week=29;
  if (mode==='legacy') delete r.statWeek;
  else r.statWeek=mode==='repeat' ? w.week : w.week-1;
  const rows=tables.techs.rows, nt=rows.length, nn=w.dims.nNations;
  const t=rows.findIndex(row=>row.tier && row.needs?.length>0);
  assert.ok(t>=0);
  w.nations.tech.fill(0);
  w.nations.patents=new Uint8Array(nn);
  w.schools={size:new Float64Array(nn)};
  w.diplo={union:new Int32Array(nn),blocs:[{leader:0,principles:{advanced_research:3}}]};
  const methods=tables.methods.rows.filter(m=>m.building==='university');
  for (let n=0;n<nn;n++) {
    const i=n*nt+t, state=w.states.nation.indexOf(n);
    w.nations.patents[n]=n%3;
    w.schools.size[n]=[0,.3,1.71,7][n%4];
    r.queue[n*QUEUE]=n%5===1 ? -1 : t;
    r.pool[n]=n%3/7;
    r.prog[i]=n%2 ? 2.1 : 3;
    r.cost[i]=[4,128,411,900,0][n%5];
    if (n%5!==2) for (const id of rows[t].needs) w.nations.tech[n*nt+tables.techs.index.get(id)]=1;
    if (n%5===4) w.nations.tech[i]=1;
    r.extraUni[n]=n%3===2 ? 400 : .78;
    r.fund[n]=n%3/2;
    r.paid[n]=r.sunk[n]=r.added[n]=17;
    if (state<0) continue;
    for (const type of ['university','research_laboratory']) w.buildings.push({
      state,type,method:methods[n%methods.length]?.id,capacity:n+.117,
      staffFill:n%4 ? .93 : undefined,inFill:[1.2,null,.37],runFill:[n%2 ? -.11 : .6]});
  }
  for (let s=0;s<w.dims.nStates;s++) {
    r.lit[s]=[0,.122,1.1,-.1][s%4];
    w.households.pop[s]=w.states.nation[s]%5===0 ? 0 : (s+1)/13;
  }
  return ctx;
}

dotnet(['build','-c','Release']);
let cases=0, credited=0, changed=0;
for (const {id,hash} of JSON.parse(read('catalog.json'))) {
  const tables=JSON.parse(read(id+'.runtime.json'));
  for (const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const {state:w}=JSON.parse(gunzipSync(read(id+'.opening.gz')));
  const base=decodeValue({week:w.week,dims:w.dims,research:w.research,
    states:{nation:w.states.nation},nations:{patents:w.nations.patents,tech:w.nations.tech},
    households:{pop:w.households.pop},schools:{size:w.schools?.size},
    buildings:w.buildings.filter(b=>b.type==='university'||b.type==='research_laboratory')});
  const modes=['opening','active','month','legacy','repeat'];
  const casesByMode=modes.map(mode=>fixture(tables,base,mode));
  const input=casesByMode.map(ctx=>JSON.stringify(innovationInputs(ctx))).join('\n');
  const results=dotnet(['bin/Release/net8.0/InnovationChecks.dll',content,id,hash],input).split(/\r?\n/);
  assert.equal(results.length,modes.length);
  casesByMode.forEach((ctx,i)=>{
    const expected=fixture(tables,base,modes[i]), label=id+' '+modes[i];
    const memo=RESEARCH_CHECK.begin(ctx.world);
    weeklyInnovation(expected);
    applyInnovation(ctx,JSON.parse(results[i]));
    const r=ctx.world.research;
    if (r) {
      for (const key of Object.keys(expected.world.research))
        assert.deepEqual(r[key],expected.world.research[key],label+' '+key);
      assert.deepEqual(RESEARCH_CHECK.end(ctx.world,tables,memo),[],label+' point balance');
      if (r.statWeek===ctx.world.week) credited+=r.added.filter(x=>x>0).length;
      changed+=r.prog.filter((v,j)=>v>memo.prog[j]).length;
    } else assert.equal(r,expected.world.research);
    cases++;
  });
}
assert.ok(credited>0 && changed>0);
console.log(`InnovationChecks: ${cases} fixtures, ${credited} credits, ${changed} project advances and all point balances matched.`);
