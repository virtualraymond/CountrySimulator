// Keep this registry alongside the contracts and their tests. No imports of executable CLI entry points.
import {existsSync,readdirSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {args,cli,print,game,workspace,map,read,doc,graph,changed,ref,dependents} from './ledger/common.mjs';
import {commands,optionsFor} from './ledger/common.mjs';
import {optionsFor as diagnosticOptions} from './diagnostics/io.mjs';
import {checkMap} from './map-check.mjs';

export const guides = [
  ['economy-audit','economy-audit.mjs'],['money-audit','money-audit.mjs'],['supply-chain','supply-chain.mjs'],['context','context.mjs'],['coordination','coordinate.mjs'],['test','verify.mjs'],
  ['data-check','verify.mjs'],['trade','verify.mjs'],['ui-check','verify.mjs'],['profile','profile-tick.mjs'],
  ['close-out','coverage.mjs'],['scenario','scenario.js'],['start-balance','seed-balance/cli.mjs'],
  ['victoria','v3-reference.mjs'],['audit','observe.mjs'],['economics','explain.mjs'],
  ['convergence','convergence.mjs'],['review','compare.mjs'],['reform','invariants.mjs']
];
export const impact = [
  [/^Unity\/(MethodProfiler\/|Assets\/Simulation\/LedgerProfiling\.cs$)/, 'Check staged method selection, workload counters, runtime scopes and matched reports with the MethodProfiler fixtures. For full player capture follow Unity/MethodProfiler/README.md and check player_stage.py, player_launch.ps1, player_capture.py and player_report.py with test_player_*.py for session guards, input, rendering and frame coverage'],
  [/^Unity\/Parity\/earth[-_]/, 'Check benchmark inputs, timer coverage, load exclusions and 4-4-5 month ends with the offline tests'],
  [/^Unity\//, 'Run native smoke checks, inspect affected Unity projects and check player behavior in the editor for interface changes'],
  [/^tools\/earth-street\.py$/, 'Rebuild data/earth1836/indy.glb, run tests/earth-atlas.test.js and inspect the Indiana Street and Town views'],
  [/^tools\/(earth-atlas|earth1836)\.py$/, 'Regenerate data/earth1836 and run tests/earth.test.js'],
  [/^core\/(market|trade|production|households|finance|fiscal|labour|pop|stages|money|scale|state|tick)/,
    'Check buyer groups, units and timing in observe, explain, who-buys, opening checks and scenario assertions'],
  [/^core\/finance\//,'Review project identity, selection reasons, forecast horizons and money totals'],
  [/^(data|tables|maps)\//,'Check table schemas, generators, opening inputs, scenario keys and UI field readers'],
  [/^(ui|worker)\//,'Review screen tests, worker contract, order explanations and logs'],
  [/^tools\//,'Review affected CLI examples, mirrored skills, code map and tests'],
  [/^tools\/(diagnostics|observe|compare|explain|invariants|forecast-audit|convergence|stress)/,
    'Review dataset version, dimensions, comparability checks and report readers'],
  [/^tools\/(ledger|context|coordinate|verify|coverage|tool-benchmark)/,'Review toolkit registry, benchmarks and failure reporting']
];
export function affected(db,edits) {
  const downstream=dependents(db.reverse,edits);
  return {review:impact.filter(([re])=>edits.some(x=>re.test(x))).map(([,s])=>s),
    tools:downstream.filter(f=>f.startsWith('tools/')), tests:downstream.filter(f=>f.startsWith('tests/'))};
}
const normal=s=>s.replaceAll('\r','').trim();
export function skillIssues(id,a,b) {
  const issues=[];
  if (!a || !b) return ['Missing mirrored skill '+id];
  for(const s of [a,b]) if (!normal(s).startsWith('---\nname: '+id+'\n') || !/^description: .+/m.test(s))
    issues.push('Invalid skill metadata '+id);
  // Stop hooks are client-specific. Both must still carry the common maintenance check.
  if(id==='ledger-close-out') {
    for (const s of [a,b]) if (!s.includes('node tools/coverage.mjs')) issues.push('Missing upkeep step '+id);
  } else if(normal(a)!==normal(b)) issues.push('Skills differ '+id);
  return [...new Set(issues)];
}
const diagnostics=['inspect','observe','compare','explain','stress','convergence','forecast-audit','invariants','v3-reference'];
export function exampleIssues(id,text) {
  const issues=[];
  for(const [,name,rest] of text.matchAll(/node tools\/([\w-]+)\.mjs\b([^\x60\n]*)/g)) {
    const options=Object.hasOwn(commands,name)?optionsFor(name):diagnostics.includes(name)?diagnosticOptions(name):null;
    if (!options) continue;
    for(const [,key] of rest.matchAll(/(?:^|\s)--([\w-]+)/g))
      if(!Object.hasOwn(options,key)) issues.push(id+' uses unsupported '+name+' --'+key);
  }
  return issues;
}
export function assetIssues(id,dirs) {
  const files=new Set(dirs.flatMap(dir=>existsSync(dir)?readdirSync(dir,{recursive:true,withFileTypes:true})
    .filter(e=>e.isFile()&&e.name!=='SKILL.md').map(e=>join(e.parentPath,e.name).slice(dir.length+1)):[]));
  const errors=[];
  for (const file of files) {
    const [a,b]=dirs.map(dir=>join(dir,file));
    if (!existsSync(a)||!existsSync(b)) errors.push('Missing paired asset '+id+'/'+file);
    else if (!readFileSync(a).equals(readFileSync(b))) errors.push('Assets differ '+id+'/'+file);
  }
  return errors;
}
export function upkeep(db=graph()) {
  const errors=[], unavailable=[], checks=[];
  const pages=read(join(map,'code-tools-tests.md'));
  for (const name of [...Object.keys(commands),...diagnostics]) {
    const f='tools/'+name+'.mjs';
    if (!db.contents.has(f)||!pages.includes(name+'.mjs')) errors.push('Check command and map '+f);
  }
  const skillRoots=['.agents/skills','.claude/skills'].map(p=>join(workspace,p));
  const installed=new Set(skillRoots.flatMap(dir=>readdirSync(dir).filter(f=>f.startsWith('ledger-')&&f!=='ledger-publish')));
  const known=new Map(guides.map(([id,file])=>['ledger-'+id,file]));
  for(const [id,file] of known) {
    installed.add(id);
    const path='tools/'+file;
    if (!db.contents.has(path)) {
      if (id==='ledger-start-balance') { unavailable.push(path); continue; }
      errors.push('Missing command '+path); continue;
    }
    if(!pages.includes(file)) errors.push('Tool absent from code map '+file);
  }
  for(const id of installed) {
    const pair=skillRoots.map(root=>{const f=join(root,id,'SKILL.md');return existsSync(f)?read(f):'';});
    if (!known.has(id)) errors.push('Register skill in coverage.mjs '+id);
    errors.push(...skillIssues(id,...pair),...assetIssues(id,skillRoots.map(root=>join(root,id))));
    for (const text of new Set(pair)) errors.push(...exampleIssues(id,text));
    const commands=[...pair.join('\n').matchAll(/\b(tools\/[\w/-]+\.(?:m?js|py))\b/g)].map(m=>m[1]);
    for(const f of new Set(commands)) if(!existsSync(join(game,f))&&!unavailable.includes(f)) errors.push(id+' references missing '+f);
    checks.push(id);
  }
  const publish=join(skillRoots[1],'ledger-publish','SKILL.md');
  if(!existsSync(publish)||!read(publish).includes('tools/publish-list.mjs')||!db.contents.has('tools/publish-list.mjs'))
    errors.push('Check Claude publishing skill and planner');
  for(const [f,edges] of db.forward) if(f.startsWith('tools/'))
    for(const x of edges) if(!existsSync(join(game,x))) errors.push(f+' imports missing '+x);
  for(const file of ['AGENTS.md','CLAUDE.md']) if(!doc(file).includes('tools/coverage.mjs')) errors.push('Missing toolkit upkeep rule in '+file);
  for (const file of ['AGENTS.md','CLAUDE.md']) errors.push(...exampleIssues(file,doc(file)));
  errors.push(...exampleIssues('tool map',pages));
  const {gone,unlisted}=checkMap(map);
  errors.push(...gone.map(f=>'Missing mapped path '+f),...unlisted.map(f=>'Unlisted '+f));
  return {checks,errors:[...new Set(errors)],unavailable};
}
cli(import.meta.url,()=>{
  const o=args('coverage');
  if(o.help) return console.log('coverage.mjs [--changed] [--base REF] [--limit N] [--json]');
  const db=graph(), edits=changed(o.base?ref(o.base):undefined), result=upkeep(db);
  const impact=affected(db,edits);
  const list=(k,a)=>k+' '+a.length+' '+a.slice(0,o.limit).join(', ');
  print(o,{...result,edits,...impact},[result.checks.length+' skill pairs checked, '+result.errors.length+' errors',
    ...result.errors,...result.unavailable.map(f=>'Other checkout only: '+f),...impact.review,
    list('Affected tools',impact.tools),list('Related tests',impact.tests)]);
  if(result.errors.length)process.exitCode=1;
});
