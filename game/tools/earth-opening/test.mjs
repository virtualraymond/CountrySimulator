import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {generate,split,mapping} from './generate.mjs';

const header='source,state,weight,reason\n';
const fixture='X,A,1,first\nX,B,1,second';
const parse=body=>mapping(header+body,new Set(['A','B']));
const pair=parse(fixture).get('X');
assert.deepEqual(split(3,pair).map(x=>x.amount),[2,1]);
assert.deepEqual(split(1,pair.reverse()).map(x=>x.state),['A','B']);
assert.throws(()=>parse(fixture+'\nX,A,1,again'),/duplicate/);
assert.throws(()=>parse('X,C,1,unknown'));
assert.throws(()=>parse('X,A,0,zero'));
assert.throws(()=>split(-1,pair));
const root=mkdtempSync(join(tmpdir(),'earth-opening-'));
const csv=join(import.meta.dirname,'mapping.csv');
const make=(name,file)=>generate(csv,join(root,name),file);
const initial=await make('baseline');
const changed=await make('override',join(import.meta.dirname,'example.json'));
await make('repeat');
assert.equal(initial.states,769);
assert.equal(initial.nations,130);
assert.equal(initial.people,initial.assigned);
assert.equal(changed.candidateLevels,initial.candidateLevels+1);
const bytes=(name,file)=>readFileSync(join(root,name,file+'.json'));
for(const key of ['manifest','summary','trace','legs','states','nations','startBuildings']){
  assert(bytes('baseline',key).equals(bytes('repeat',key)),key);
}
const rows=name=>JSON.parse(bytes(name,'startBuildings')).rows;
const expected=rows('baseline');
const site=expected.find(s=>s.id==='usa:fishery');
site.levels++;
site.foundingLevels++;
site.cash+=40;
assert.deepEqual(rows('override'),expected);
for(const key of ['states','nations','legs'])assert(bytes('baseline',key).equals(bytes('override',key)));
console.log('Verified baseline, +1 override and byte-identical restoration',root);
