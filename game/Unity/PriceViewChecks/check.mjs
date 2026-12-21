import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {join,resolve} from 'node:path';
import {decodeValue} from '../../saves/codec.js';
import {explain} from '../../worker/explain/index.js';

const root=resolve(process.argv[2]), map=process.argv[3]??'aurelith';
const tables=JSON.parse(readFileSync(join(root,map+'.runtime.json')));
for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
const world=decodeValue(JSON.parse(gunzipSync(readFileSync(join(root,map+'.opening.gz')))).state);
const expected=[],cases=[];
function add(changes,ids) {
  for(const [key,value] of Object.entries(changes)) {
    const path=key.split('.'),name=path.pop();
    path.reduce((a,b)=>a[b],world)[name]=value;
  }
  cases.push({changes,ids});
  for(const id of ids) expected.push(explain({sim:{world,tables},me:0},id));
}
const all=[];
for(const {id} of tables.goods.rows){
  for(const kind of ['price','glut','ration']) all.push(kind+':0:'+id);
  for(const side of ['buy','sell']) all.push('marketorders:'+side+':'+id);
}
for(const {id} of (tables.services?.rows??tables.goods.rows.filter(g=>['service','freight'].includes(g.kind)))) all.push('sprice:0:'+id,'marketorders:sell:'+id);
const side=world.continent?.overseas?.side??[];
for(let i=0;i<side.length;i++)if(side[i]) {
  const g=i%world.dims.nGoods,r=Math.floor(i/world.dims.nGoods);
  all.push('oprice:'+tables.overseas_regions.rows[r].id+':'+tables.goods.rows[g].id);
}
for(const {id} of tables.nations.rows){
  try{explain({sim:{world,tables},me:0},'plevel:'+id);all.push('plevel:'+id);}catch(e){if(!/nothing wanted|no capital market/.test(e.message))throw e;}
}
add({},all);
add({week:1,'trade.routes':[]},tables.goods.rows.map(g=>'price:0:'+g.id));
const src=0,dst=world.states.nation.findIndex(n=>n!==world.states.nation[0]&&n>=0);
const route={src,dst,good:0,flow:5,srcPrice:4,key:'A',modes:[0,1],border:4.5,tariff:.1,subsidy:.05,impSub:.02,expTariff:.01,freightUnit:.5};
add({'trade.routes':[route,{...route,key:'B',src:dst,dst:src,flow:3}]},['price:0:0','price:'+dst+':0']);
execFileSync('dotnet',['build',import.meta.dirname,'-c','Release'],{stdio:'inherit'});
const dll=join(import.meta.dirname,'bin/Release/net8.0/PriceViewChecks.dll');
const input=JSON.stringify(cases);
const result=JSON.parse(execFileSync('dotnet',[dll,root,map],{input,maxBuffer:32*1024*1024}));
assert.equal(result.length,expected.length);
for(const [i,row] of result.entries())assert.deepStrictEqual(row,JSON.parse(JSON.stringify(expected[i])));
console.log(map,result.length,'native price explanations matched');
