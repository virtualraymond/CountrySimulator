import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,writeFileSync,rmSync,mkdirSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {tmpdir} from 'node:os';
const root=resolve(process.argv[2]);
const load=p=>import(pathToFileURL(join(root,'Runtime',p)).href);
const {openEnvelope,makeEnvelope}=await load('saves/envelope.js');
const {populationReport}=await load('views/population.mjs');
const {workforce,recordWorkforce}=await load('views/workforce.mjs');
const {summariseHouseholds}=await load('worker/host.js');
const people=await load('core/people.js');
const parent=join(tmpdir(),process.env.CODEX_THREAD_ID??'views');
mkdirSync(parent,{recursive:true});
const dir=mkdtempSync(join(parent,'population-'));
const input=join(dir,'save.json'),output=join(dir,'result.json');
function diff(a,b,path,errors){
  if(a===b||errors.length>=30)return;
  if(a&&b&&typeof a==='object'&&typeof b==='object'){
    for(const k of new Set([...Object.keys(a),...Object.keys(b)]))diff(a[k],b[k],path+'.'+k,errors);
    return;
  }
  errors.push(path+' '+String(a)+' vs '+String(b));
}
try{
  for(const map of process.argv.length>3?process.argv.slice(3):['test5','mid12','aurelith','earth','earth1836']){
    const tables=JSON.parse(readFileSync(join(root,map+'.runtime.json')));
    for(const t of Object.values(tables))t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
    const opening=JSON.parse(gunzipSync(readFileSync(join(root,map+'.opening.gz'))));
    opening.nation??=tables.nations.rows.find(n=>n.playable!==false&&n.id!=='unclaimed').id;
    const {sim}=openEnvelope(opening,{tables,tablesHash:opening.tablesHash});
    const w=sim.world,n=tables.nations.index.get(opening.nation);
    writeFileSync(input,JSON.stringify(makeEnvelope(sim,{nation:opening.nation,gameVersion:opening.gameVersion})));
    recordWorkforce(sim);
    const report=populationReport(sim,n,null);
    delete report.food;
    const states=Array.from(w.states.nation.keys()).filter(s=>w.states.nation[s]===n);
    const households=states.map(s=>Array.from({length:people.nProf(tables)},(_,p)=>{
      const i=people.groupOf(w,s,p),h=w.households;
      return {heads:h.heads[i],employed:h.employed[i],plots:h.onPlot?.[i]??0,unemployed:people.joblessGroup(w,s,p),
        vacancies:w.labour.vacant[i],wage:people.wageWeek(w,tables,s,p),living:people.solOf(w,i),food:h.foodFill[i],literacy:w.pop?.lit?.[i],cash:h.cash[i]};
    }));
    const expected={workforce:workforce(sim,n,null),report,households,unemployment:people.unemployment(w,n)};
    const hh={};
    for(const key of ['got','qG','stapleNeed','stapleGot','stapleQ','eatG']){
      const count=w.households.heads.length*(['got','qG'].includes(key)?w.dims.nGoods:1);
      hh[key]=Float64Array.from({length:count},(_,i)=>key==='got'?i%5*.125:i%7*.25);
    }
    w.week=4;w.labour.wage[0]*=1.5;
    recordWorkforce(sim);
    const purchases=summariseHouseholds(sim,hh);
    expected.later=workforce(sim,n,purchases);
    expected.purchases=Object.fromEntries(Object.entries(purchases).filter(([,v])=>ArrayBuffer.isView(v)).map(([k,v])=>[k,[...v]]));
    execFileSync('dotnet',[join(import.meta.dirname,'bin/Release/net8.0/Check.dll'),root,map,input,String(n),output],{stdio:'inherit'});
    // The new native reader includes the levels flag introduced in 7778c1a0.
    for(const data of [expected.workforce,expected.later])if(data.rows.length)data.levels??=!!w.households.wl;
    const errors=[];
    diff(JSON.parse(readFileSync(output)),JSON.parse(JSON.stringify(expected)),map,errors);
    if(errors.length)throw Error(errors.join('\n'));
    console.log(map,states.length,'states matched');
  }
}finally{rmSync(dir,{force:true,recursive:true});}
