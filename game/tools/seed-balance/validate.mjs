import assert from 'node:assert/strict';
import {join} from 'node:path';
import {read,write} from './patch.mjs';
import {scoreOpening} from './score.mjs';

// Use an independently packaged opening for each side. Never load personal slots.
export function validateOpenings({launch,dll,out,baseline,best,tables,profile,map}){
  const cases=map==='earth1836'?[['jpn','17','gentle'],['fra','31','hard'],['bra','7','sealed']]:[];
  const results=[];
  for(const [nation,seed,difficulty] of cases){
    const run=(candidate,tag,reference=[])=>{
      const result=join(out,tag+'-'+difficulty);
      launch('dotnet',[dll,join(candidate.dir,'stage'),result,map,nation,seed,difficulty,...reference,'--quick']);
      return join(result,'markets.json');
    };
    const original=run(baseline,'original');
    const proposed=run(best,'proposed',[original]);
    const before=scoreOpening(read(original),tables.states.rows,tables.goods.rows,[],profile);
    const after=scoreOpening(read(proposed),tables.states.rows,tables.goods.rows,before.cells,profile);
    results.push({nation,seed,difficulty,...after.summary});
    write(join(out,'openings.json'),results);
    assert(after.summary.pass,'Additional opening failed: '+difficulty);
  }
  return results;
}
