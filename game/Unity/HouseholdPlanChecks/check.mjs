import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { labourParams, V3_PKG, V3_NEED_PKG, V3_NEEDS_OF, lamOfWl, wlOfLam, levelOfCost } from '../../core/labour/params.js';

// Access the private helper in memory without changing player exports.
const source = new URL('../../core/households.js', import.meta.url);
const testURL = source.href + '?plan-test';
const hooks = registerHooks({
  load(url, context, next) {
    if (url !== testURL) return next(url, context);
    return { format:'module', shortCircuit:true, source:readFileSync(source,'utf8')+'\nexport {topLevel};' };
  }
});
const { costs, plan, levelOf, topLevel, basketAt, levelStep } = await import(testURL);
hooks.deregister();

const content = resolve(process.argv[2] ?? resolve(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const read = name => JSON.parse(readFileSync(resolve(content,name)));
const fixtures = [];
function add(name, needs, hps, pn, psv) {
  const { nN, fine, packages, v3 } = needs;
  const LP = {needs, HPS:hps};
  const groups = [];
  for (const [heads, dc, market] of [[0,1,1], [123.9,.73,.05], [13/7,1,1]]) {
    const q = Array.from(needs.Bq, v => v * dc);
    const ds = packages ? [0,0,0,0] : [0,.001,.013,.052];
    const Q = {q,ds,dc,market};
    const C = costs(LP,Q,pn,psv,heads);
    const rows = [];
    function run(x, wl) {
      const i = rows.length, f = i%2 ? 1 : .5;
      const wealth = i%3 ? wl : null, l = i%103 - 1.27;
      const {lam,Qh,ds,spend} = plan(LP,Q,pn,C,heads,x,f,wealth);
      const target = [-5,100,wl,wl+2.5,wl-5,wl-13][i%6], deep = i%5 < 2;
      rows.push({x,wl,f,l,wealth,lam,qh:[...Qh],ds,spend,target,deep,
        level:levelOf(x,C),at:basketAt(C,l),position:lamOfWl(l),inverse:wlOfLam(lam),
        afford:levelOfCost(C,x),top:topLevel(C,x),step:levelStep(wl,x,C),
        pinned:levelStep(wl,x,C,{target,deep})});
    }
    for (const x of [-1,0,1,1e12,...C,...C.map(v=>v*.89),C[3]*1.009,C[3]*2.43]) run(x,25);
    if (heads > 0) for (let wl=1;wl<=99;wl++) {
      const cost = basketAt(C,wl);
      const boundary = [cost*.75,cost*.98,basketAt(C,wl+1)*1.02][wl%3];
      for (const x of [boundary*(1-Number.EPSILON),boundary,cost*market*.5]) run(x,wl);
    }
    groups.push({heads,dc,market,q,ds,cost:[...C],curve:C.curve && [...C.curve],rows});
  }
  fixtures.push({name,pn,psv,hps,fine,packages:packages ? [...packages] : null,
    v3:packages ? null : v3.map(keys=>keys.map(k=>V3_NEED_PKG[k])),groups});
}

for (const {id} of read('catalog.json')) {
  const tables = read(id+'.runtime.json');
  for (const t of Object.values(tables)) t.index = new Map(t.rows.map((r,i)=>[r.id,i]));
  const {needs,HPS} = labourParams(tables);
  add(id,needs,HPS,needs.list.map((_,i)=>(i+1)/3),11/7);
}
const v3 = [[], ...Object.values(V3_NEEDS_OF)];
const nN = v3.length;
const legacy = {nN,v3,fine:1,Bq:Array.from({length:4*nN},(_,i)=>(i+1)/17)};
add('mixed',legacy,2.13,v3.map((_,i)=>i===2?0:i+.17),3.2);
add('fine fallback',{...legacy,v3:v3.map(()=>[])},2,v3.map(()=>1),0);
add('unavailable',legacy,2,v3.map(()=>0),0);
add('nonmonotone',{...legacy,packages:Array.from({length:100*nN},(_,i)=>(i*7)%37)},2,v3.map(()=>3),0);

const result = spawnSync('dotnet',['run','-c','Release'],{
  cwd:import.meta.dirname,encoding:'utf8',input:JSON.stringify({pkg:V3_PKG,fixtures}),maxBuffer:32*1024*1024
});
if (result.error) throw result.error;
if (result.status) throw Error(result.stdout+result.stderr);
console.log(result.stdout.trim());
