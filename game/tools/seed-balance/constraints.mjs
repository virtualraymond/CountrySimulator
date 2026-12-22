import assert from 'node:assert/strict';
import {key} from './search.mjs';
import {defaults} from './score.mjs';

export function validateProfile(profile,tables){
  for(const [k,v] of Object.entries(profile.targets??{})){
    assert(Object.hasOwn(defaults,k)&&Number.isFinite(v)&&v>0&&v<=1,'Invalid shortage target '+k);
  }
  for(const [good,category] of Object.entries(profile.categories??{})){
    assert(tables.goods.index.has(good)&&['luxury','essential'].includes(category),'Invalid category for '+good);
  }
  for(const name of ['maxWeeks','weeks','minLevelUse','maxResourceDrift']){
    const v=profile[name];
    assert(v===undefined||(Number.isFinite(v)&&v>=0),'Invalid '+name);
  }
  for(const name of ['maxResourceAdded','maxAdded']){
    const v=profile[name];
    assert(v===undefined||(Number.isSafeInteger(v)&&v>=0),'Invalid '+name);
  }
}

export function validatePatch(patch,overrides,tables,profile){
  const byKey=new Map();
  for(const edit of patch){
    const id=key(edit);
    assert(!byKey.has(id),'Duplicate edit '+id);
    byKey.set(id,edit);
    assert(tables.states.index.has(edit.state),'Unknown state '+id);
    if(edit.kind==='level'){
      const site=tables.startBuildings.rows[tables.startBuildings.index.get(edit.state+':'+edit.type)];
      const b=tables.buildings.rows[tables.buildings.index.get(edit.type)];
      assert(site||b?.start,'Invalid starting building '+id);
      assert(edit.qty<=(site?.levels??0)+(profile.maxAdded??10),'Excess levels '+id);
    }else if(edit.kind==='stock'){
      assert(edit.weekly>0&&Number.isFinite(edit.weekly)&&edit.qty<=(profile.maxWeeks??2)*edit.weekly+1e-9,
        'Excess inventory '+id);
    }
  }
  for(const edit of overrides)assert.deepEqual(byKey.get(key(edit)),{...edit,locked:true},'Override changed '+key(edit));
}

export function comparePopulations(tables,candidate){
  const rows=tables.states.rows;
  assert.equal(candidate.length,rows.length,'State count changed');
  for(const [i,s] of rows.entries()){
    assert.equal(candidate[i].id,s.id,'State order changed');
    assert.equal(candidate[i].nation,s.nation,'State owner changed');
    assert.equal(candidate[i].pop,s.pop,'Population changed in '+s.id);
  }
}
