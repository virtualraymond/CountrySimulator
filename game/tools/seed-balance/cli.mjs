import {writeReport} from './report.mjs';
import {validateProfile,validatePatch,comparePopulations} from './constraints.mjs';
import {optimize} from './optimizer.mjs';
import {validateOpenings} from './validate.mjs';
import {simulationFingerprint} from "./release.mjs";
import {copyFileSync,readFileSync,writeFileSync,existsSync,mkdirSync,appendFileSync,renameSync,readdirSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {parseArgs} from 'node:util';
import {createHash} from 'node:crypto';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {MAPS} from '../../ui/session.js';
import {loadTables} from '../../data/load.js';
import {read,write,materialize} from './patch.mjs';
import {earth} from './earth.mjs';
import {scoreOpening} from './score.mjs';
import {key} from './search.mjs';

const game=resolve(import.meta.dirname,'../..');
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fileHash=path=>createHash('sha256').update(readFileSync(path)).digest('hex');
const dll=join(game,'tools/earth-opening/check/bin/Release/net8.0/Opening.dll');
const csproj=join(game,'tools/earth-opening/check/Opening.csproj');
function launch(cmd,args){
  if(process.env.LEDGER_STATUS_FILE&&/^- sid:.*timing hold/im.test(readFileSync(process.env.LEDGER_STATUS_FILE,"utf8")))throw Error("Timing hold in STATUS.md");
  execFileSync(cmd,args,{cwd:game,stdio:'inherit',windowsHide:true});
}
function parse(){
  const {positionals,values:o}=parseArgs({allowPositionals:true,options:{
    ...Object.fromEntries('map input out profile overrides nation seed difficulty max-rounds max-evaluations run'.split(' ').map(k=>[k,{type:'string'}])),
    resume:{type:'boolean'}
  }});
  assert(positionals.length===1&&['prepare','inspect','balance','verify'].includes(positionals[0]),'Use prepare, inspect, balance or verify');
  assert(o.out,'Provide --out with a fresh local directory');
  return {...o,action:positionals[0]};
}
function report(out,result,original,patch,history){
  const {summary,blocked}=result;
  write(join(out,'best.patch.json'),patch);
  write(join(out,'summary.json'),{original:original.summary,summary,blocked});
  writeReport(out,original,result,patch,history);
}
async function run(o){
  const out=resolve(o.out), verify=o.action==='verify';
  assert(!o.resume||o.action==="balance","Resume applies only to balance");
  if(!o.resume)mkdirSync(out);
  const prior=verify?read(join(o.run,'run.json')):null;
  const map=MAPS.find(m=>m.id===(prior?.map??o.map));
  assert(map,'Choose an installed --map');
  if(o.action==='prepare'){
    assert(map.id==='earth1836','Other maps use their own source tables');
    const {generate}=await import('../earth-opening/generate.mjs');
    await generate(join(game,'tools/earth-opening/mapping.csv'),join(out,'base'));
    return;
  }
  const base=prior?.base??resolve(o.input??join(game,map.map));
  if(map.id==='earth1836')assert(existsSync(join(base,'summary.json')),'Historical map required. Run prepare and pass --input <output>/base');
  const loaded=await loadTables([pathToFileURL(join(game,map.tables)),pathToFileURL(base)]);
  const {tables,hash}=loaded;
  const profile=prior?.profile??(o.profile?read(o.profile):{});
  const overrides=prior?.overrides??(o.overrides?read(o.overrides):[]);
  assert(Array.isArray(overrides)&&new Set(overrides.map(key)).size===overrides.length,'Duplicate or invalid overrides');
  validateProfile(profile,tables);
  const nation=prior?.nation??o.nation??(tables.nations.index.has('usa')?'usa':tables.nations.rows[0].id);
  assert(tables.nations.index.has(nation),'Unknown nation');
  const seed=prior?.seed??o.seed??'1', difficulty=prior?.difficulty??o.difficulty??'standard';
  if(verify||!o.resume)launch('dotnet',['build',csproj,'-c','Release','-v:q']);
  const sources=['core','tools/seed-balance','Unity/Tools','data'].flatMap(dir=>readdirSync(join(game,dir),{recursive:true}).filter(n=>/\.(m?js)$/.test(n)).sort().map(n=>[dir+'/'+n,fileHash(join(game,dir,n))]));
  sources.push(['simulation',simulationFingerprint()],['methods',fileHash(join(game,'tools/start-methods.js'))]);
  const config={map:map.id,base,hash,profile,overrides,nation,seed,difficulty,engine:digest([fileHash(dll),sources])};
  const stamp=digest(config);
  if(verify)assert.equal(prior.hash,hash,"Baseline tables changed");
  if(o.resume)assert.equal(stamp,digest(read(join(out,'run.json'))),'Run inputs changed. Start a fresh run.');
  write(join(out,'run.json'),config);
  const adapter=map.id==='earth1836'?earth:{setLevels(site,qty){site.levels=site.foundingLevels=qty;if('built' in site)site.built=qty;}};
  const history=[];
  let baselinePath;
  function evaluate(patch,initial=false){
    if(!initial)validatePatch(patch,overrides,tables,profile);
    const start=Date.now(),id=digest([stamp,patch,initial]),dir=join(out,id);
    const markets=join(dir,'result','markets.json'),meta=join(dir,'done.json');
    const cached=o.resume&&existsSync(meta)&&existsSync(markets)&&read(meta).hash===fileHash(markets);
    const source=patch.length?join(dir,'map'):base;
    if(!cached){
      if(existsSync(dir))renameSync(dir,dir+'.partial-'+Date.now());
      mkdirSync(dir);
      if(patch.length)materialize(base,source,patch,tables,adapter,profile);
      comparePopulations(tables,read(join(source,"states.json")).rows);
      const stage=join(dir,'stage');
      launch(process.execPath,['Unity/Tools/content.mjs',stage,'--simulation-only','--campaign-preview','--seed-map='+map.id,'--seed-input='+source]);
      launch('dotnet',[dll,stage,join(dir,'result'),map.id,nation,seed,difficulty,...(initial?[]:[baselinePath]),...(verify?[]:['--quick'])]);
      write(meta,{hash:fileHash(markets)});
    }
    if(initial)baselinePath=markets;
    const rows=read(markets);
    const score=scoreOpening(rows,tables.states.rows,tables.goods.rows,initial?[]:baseline.score.cells,profile);
    const record={id,cached:!!cached,ms:Date.now()-start,failures:score.summary.failures,blocked:score.blocked.length,excess:score.summary.excess};
    history.push(record);appendFileSync(join(out,'iterations.jsonl'),JSON.stringify(record)+'\n');
    console.log(record);
    return {score,rows,patch,source,dir};
  }
  const baseline=evaluate([],true);
  let best=baseline;
  if(verify){
    best=evaluate(read(join(o.run,'best.patch.json')));
    assert.deepEqual(best.score.summary,read(join(o.run,'summary.json')).summary,'Fresh run differs');
  }else if(o.action==='balance'){
    const maxRounds=Number(o['max-rounds']??20), maxEvaluations=Number(o['max-evaluations']??100);
    assert(maxEvaluations>=(overrides.length?2:1),'Budget cannot cover required baselines');
    if(overrides.length)best=evaluate(overrides.map(x=>({...x,locked:true})));
    const search=optimize({initial:best,tables,profile,evaluate,maxRounds,maxEvaluations:maxEvaluations-history.length});
    best=search.best;
    write(join(out,'stop.json'),{reason:search.reason,evaluations:history.length});
  }
  report(out,best.score,baseline.score,best.patch,history);
  write(join(out,"selection.json"),{id:best.dir.slice(-64)});
  if(verify&&best.score.summary.pass){
    const catalog=read(join(best.dir,'stage/catalog.json'));
    const openings=validateOpenings({launch,dll,out,baseline,best,tables,profile,map:map.id});
    const destination=join(out,map.id);
    mkdirSync(destination);
    for(const name of ['manifest',...read(join(best.source,'manifest.json')).tables]){
      assert(/^[a-zA-Z0-9_-]+$/.test(name));
      copyFileSync(join(best.source,name+'.json'),join(destination,name+'.json'));
    }
    write(join(out,'verified.json'),{format:1,map:map.id,nation,seed,difficulty,profile,hash,
      openings,simulation:simulationFingerprint(),tableHash:catalog[0].hash,score:best.score.summary});
  }
  if(o.action!=='inspect'&&!best.score.summary.pass)process.exitCode=2;
}
run(parse()).catch(err=>{console.error(err);process.exitCode=err.status?4:3;});
