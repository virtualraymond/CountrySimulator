import {spawnSync} from 'node:child_process';
import {existsSync,readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {args,cli,game,map,git,read,changed,graph,dependents,print} from './ledger/common.mjs';
import {termsFor,matches} from './context.mjs';
import {loadTables} from '../data/load.js';
import {checkTables} from '../tables/check.js';

export function selectTests(o,db,edits) {
  const all=[...db.contents.keys()].filter(x=>/^tests\/.*\.test\.[cm]?js$/.test(x));
  const related=new Set(dependents(db.reverse,edits));
  const screens=o.screen?[...db.contents.keys()].filter(f=>f.startsWith('ui/') && f.toLowerCase().includes(o.screen.toLowerCase())):[];
  if(o.changed && edits.some(x=>/^data\/.*\.json$/.test(x))) return all;
  if(o.full) return all;
  const terms=o.topic?termsFor(o.topic):[];
  return all.filter(f=>{
    if (o.screen) return /^tests\/ui-(layout|dead-ends)/.test(f) ||
      (matches(f,[o.screen.toLowerCase()]) && /\/ui\//.test(db.contents.get(f))) ||
      db.forward.get(f)?.some(x=>screens.includes(x));
    if (o.changed && f==='tests/unity.test.js' && edits.some(x=>x.startsWith('Unity/'))) return true;
    return o.words.includes(f) || (o.changed && related.has(f)) ||
      (terms.length && matches(f+' '+db.contents.get(f),terms));
  });
}
export function compareTests(now,before) {
  const key=r=>r.file+'\0'+r.name;
  function index(rows) {
    const out=new Map();
    for(const r of rows) out.set(key(r),out.has(key(r))?null:r);
    return out;
  }
  const a=index(now), b=index(before);
  const diff=[];
  for (const k of new Set([...a.keys(),...b.keys()])) {
    const x=a.get(k), y=b.get(k);
    if (x===null||y===null) {diff.push({id:k,state:'ambiguous duplicate'}); continue;}
    if (x?.state!=='failed' && y?.state!=='failed') continue;
    let state='unclassified';
    if(x?.state==='failed' && y?.state==='failed') state=x.error===y.error?'reproduced':'changed failure';
    if(x?.state==='failed' && y?.state==='passed') state='new';
    if(x?.state==='passed' && y?.state==='failed') state='fixed';
    diff.push({...x??y,state});
  }
  return diff;
}
// Only an observed pass can resolve a recorded failure.
export function classify(rows,known) {
  const key=r=>JSON.stringify([r.file,r.name]);
  const failures=new Map(known.map(r=>[key(r),r.digest]));
  const baseline=rows.map(r=>{
    const digest=failures.get(key(r));
    return {...r,state:digest?'failed':'passed',error:digest};
  });
  const hashed=rows.map(r=>({...r,error:r.error&&createHash('sha256').update(r.error).digest('hex')}));
  const evidence=new Map(rows.map(r=>[key(r),r.error]));
  return compareTests(hashed,baseline).map(r=>({...r,error:evidence.get(key(r))}));
}
function run(argv) {
  const child=spawnSync(process.execPath,argv,{cwd:game,encoding:'utf8',maxBuffer:128*1024*1024,
    env:{...process.env,LON_MAP_DIR:map},windowsHide:true});
  if(child.error) throw child.error;
  if(child.signal || child.status==null) throw Error('Interrupted test process '+child.signal);
  return child;
}
async function data(o) {
  const {tables,hash}=await loadTables([new URL('../data/tables/',import.meta.url),new URL('../data/aurelith/',import.meta.url)]);
  const {errors,warnings}=checkTables(tables);
  const gen=o.generated?run(['tools/methods-gen.js','--check']):null;
  const tech=o.generated?run(['tools/techs-grants.js','--check']):null;
  const outcome=x=>!x?'not requested':x.status?'failed':'matched';
  const report={hash,errors,warnings,methods:outcome(gen),techs:outcome(tech),
    details:[gen,tech].filter(x=>x?.status).map(x=>(x.stderr+x.stdout).slice(-1600)).join('\n')};
  print(o,report,['Tables '+errors.length+' errors, '+warnings.length+' warnings. Methods '+report.methods+', tech grants '+report.techs,
    ...errors.slice(0,o.limit),...warnings.slice(0,o.limit),report.details]);
  if(errors.length||gen?.status||tech?.status) process.exitCode=1;
}
const fingerprint=()=>new Map(changed().map(f=>[f,existsSync(join(game,f))?
  createHash('sha256').update(readBytes(f)).digest('hex'):'deleted']));
const readBytes=f=>readFileSync(join(game,f));
cli(import.meta.url,async()=>{
  const o=args('verify');
  if(o.help) return console.log('verify.mjs --native PROJECT | --changed | --full | --topic NAME | --screen NAME | tests/FILE.test.js | --data [--generated] | --results FILE [--baseline FILE] [--json]');
  if(o.native!==undefined) {
    if(o.words.length || Object.keys(o).some(k=>!['words','limit','native'].includes(k)))
      throw Error('Run --native PROJECT separately');
    const projects=readdirSync(join(game,'Unity')).filter(p=>p.endsWith('Checks') &&
      existsSync(join(game,'Unity',p,p+'.csproj')));
    const project=projects.find(p=>p.toLowerCase()===o.native.toLowerCase());
    if(!project) throw Error('Choose a native project in this checkout: '+projects.join(', '));
    const dir=join(game,'Unity',project);
    const script=join(dir,'check.mjs');
    const result=existsSync(script)
      ? spawnSync(process.execPath,[script],{cwd:game,stdio:'inherit'})
      : spawnSync('dotnet',['run','--project',dir,'-c','Release'],{cwd:game,stdio:'inherit'});
    if(result.error) throw result.error;
    process.exitCode=result.status??1;
    return;
  }
  if(o.data||o.generated) {
    if(o.full||o.screen||o.topic||o.changed||o.words.length||o.baseline||o.results) throw Error('Choose data checks or test execution separately');
    return data(o);
  }
  if(o.failures&&!o.results) throw Error('Use --failures with --results FILE');
  if(!o.results && [o.full,o.changed,o.topic,o.screen,o.words.length].filter(Boolean).length!==1)
    throw Error('Choose one of --full, --changed, --topic NAME, --screen NAME or explicit test paths.');
  let result;
  if(o.results) result=JSON.parse(read(o.results).replace(/^\uFEFF/,''));
  else {
    const db=graph(), edits=changed();
    if(o.screen && ![...db.contents.keys()].some(f=>f.startsWith('ui/')&&f.toLowerCase().includes(o.screen.toLowerCase())))
      throw Error('No matching UI module for '+o.screen);
    const targets=selectTests(o,db,edits);
    if(o.screen&&!targets.some(f=>!/^tests\/ui-(layout|dead-ends)/.test(f)))
      throw Object.assign(Error('No screen-specific test found for '+o.screen),{unavailable:true});
    if(!targets.length) throw Object.assign(Error('No matching tests. Check coverage or specify --full.'),{unavailable:true});
    if (o.words.some(f=>!targets.includes(f))) throw Error('Unknown test path');
    const before=fingerprint();
    const runTests=run(['--test','--test-reporter=./tools/ledger/reporter.mjs',...(o.full?[]:targets)]);
    const after=fingerprint();
    const mutations=[...new Set([...before.keys(),...after.keys()])].filter(k=>before.get(k)!==after.get(k));
    let rows;
    try {rows=JSON.parse(runTests.stdout);} catch {throw Error('Test runner did not produce results. '+(runTests.stderr+runTests.stdout).slice(-1000));}
    if(!rows.length || (runTests.status && !rows.some(x=>x.state==='failed'))) throw Error('Incomplete test run. '+runTests.stderr.slice(-700));
    result={version:1,revision:git('rev-parse','HEAD'),runtime:process.version,edits,targets,rows,mutations};
  }
  const baseline=o.baseline?JSON.parse(read(o.baseline).replace(/^\uFEFF/,'')):null;
  for(const r of [result,baseline].filter(Boolean)) if(r.version!==1||!Array.isArray(r.rows)||!r.rows.length||r.runtime!==result.runtime)
    throw Error('Incompatible or empty test results');
  const known=JSON.parse(readFileSync(new URL('./ledger/known-failures.json',import.meta.url),'utf8'));
  const reference=baseline??known;
  const automatic=!baseline&&known.runtime===result.runtime;
  const diff=automatic?classify(result.rows,known.failures):compareTests(result.rows,baseline?.rows??[]);
  const counts={}, classifications={};
  const label=s=>({reproduced:'known',fixed:'resolved'})[s]??s;
  for(const d of diff) classifications[label(d.state)]=(classifications[label(d.state)]??0)+1;
  diff.sort((a,b)=>Number(a.state==='reproduced')-Number(b.state==='reproduced'));
  for(const x of result.rows) counts[x.state]=(counts[x.state]??0)+1;
  const lines=diff.slice(0,o.limit).map(x=>[label(x.state),x.file,o.details?x.name??x.id:(x.name??x.id).slice(0,85),o.details?x.error?.slice(0,1600):x.error?.replace(/\s+/g,' ').slice(0,120)].join(' '));
  print(o,{...result,counts,diff,classifications,reference:reference.revision},[JSON.stringify(counts),
    baseline||automatic?JSON.stringify(classifications)+" vs "+reference.revision:"Runtime differs from known failures. Supply --baseline.",...lines,diff.length>o.limit?'+ '+(diff.length-o.limit)+' more':'',
    result.mutations.length?'Paths changed during tests: '+result.mutations.join(', '):'',
    o.screen?'Code checks only. Inspect one layout screenshot after UI changes.':'']);
  if(counts.failed||result.mutations.length||diff.some(d=>d.state==='ambiguous duplicate')) process.exitCode=1;
});
