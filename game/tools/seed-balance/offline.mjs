// Recreate the report from immutable measurement files without starting the game.
import {resolve,join} from 'node:path';
import {existsSync,mkdirSync,readFileSync,copyFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {read} from './patch.mjs';
import {scoreOpening} from './score.mjs';
import {writeReport} from './report.mjs';
import {validatePatch,comparePopulations} from './constraints.mjs';
const run=resolve(process.argv[2]),out=resolve(process.argv[3]);
const {profile,overrides}=read(join(run,'run.json'));
const history=readFileSync(join(run,'iterations.jsonl'),'utf8').trim().split(/\r?\n/).map(s=>JSON.parse(s));
const summary=read(join(run,'summary.json')),patch=read(join(run,'best.patch.json'));
const first=history[0],last=existsSync(join(run,"selection.json"))?read(join(run,"selection.json")):history.findLast(x=>x.failures===summary.summary.failures&&x.blocked===summary.summary.blocked&&x.excess===summary.summary.excess);
function load(record){
  assert(/^[0-9a-f]{64}$/.test(record.id));
  const stage=join(run,record.id,'stage');
  const map=read(join(stage,'catalog.json'))[0].id;
  const tables=read(join(stage,map+'.runtime.json'));
  for(const table of Object.values(tables))table.index=new Map(table.rows.map((r,i)=>[r.id,i]));
  return {tables,rows:read(join(run,record.id,'result/markets.json'))};
}
const a=load(first),b=load(last);
comparePopulations(a.tables,b.tables.states.rows);
validatePatch(patch,overrides,a.tables,profile);
const before=scoreOpening(a.rows,a.tables.states.rows,a.tables.goods.rows,[],profile);
const after=last.id===first.id?before:scoreOpening(b.rows,b.tables.states.rows,b.tables.goods.rows,before.cells,profile);
assert.deepEqual(before.summary,summary.original);
assert.deepEqual(after.summary,summary.summary);
assert.deepEqual(after.blocked,summary.blocked);
mkdirSync(out);
for(const file of ['iterations.jsonl','summary.json','best.patch.json'])copyFileSync(join(run,file),join(out,file));
writeReport(out,before,after,patch,history);
console.log('Verified',after.summary.checks,'checks across',a.tables.states.rows.length,'states');
