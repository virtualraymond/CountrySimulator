import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {actKeys,dropDrawn,entryActsFor} from '../../ui/screens/why.js';
import {bestActHtml,ORDER_WEEKS} from '../../ui/kit/acts.js';
import {esc} from '../../ui/kit/html.js';
import {gunzipSync} from 'node:zlib';
import {pathToFileURL} from 'node:url';
import {decodeValue,encodeValue} from '../../saves/codec.js';
import {problems} from '../../worker/why-problems.js';
import {createHistory} from '../../worker/history.js';
import {listServices} from '../../core/state.js';
import '../../core/tick.js';
import '../../worker/explain/watch.js';

const root=process.argv[2], map=process.argv[3]??'aurelith', read=file=>readFileSync(join(root,map+file));

const tables=JSON.parse(read('.runtime.json'));
for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
const opts={cwd:import.meta.dirname,windowsHide:true,maxBuffer:128*1024*1024};
execFileSync('dotnet',['build','-c','Release'],{...opts,stdio:'inherit'});
function verifyFed(view,id) {
  const buttons=acts=>(acts??[]).map(a=>bestActHtml(tables,a)).join('');
  const drawn=new Set(actKeys(buttons(view.trail?.acts)));
  const html=dropDrawn(entryActsFor(id.startsWith('explain:')?'why:'+id:id,tables),drawn);
  assert.ok(Array.isArray(view.entryActs));
  assert.deepEqual(actKeys(buttons(view.entryActs)),actKeys(html));
  for(const action of view.entryActs) {
    assert.ok(html.includes(esc(action.label)));
    assert.ok(html.includes(esc(action.note)));
    const {kind,state,type,good,cmd}=action;
    assert.deepEqual(cmd,kind==='build'?{kind:'state_build',args:{type,state,size:1}}:
      {kind:'override',args:{kind,state,good,weeks:ORDER_WEEKS}});
  }
}
if(process.argv[4]==='--overlay') {
  const result=JSON.parse(execFileSync('dotnet',['bin/Release/net8.0/WhyTrailChecks.dll',root,map,'--overlay',resolve(process.argv[5])],opts));
  for(const route of ['fed:','explain:fed:']) verifyFed(result[route],route+result.state);
  assert.ok(result['fed:'].entryActs.length>=2);
  console.log(map,result.nation,result.state,'fed drawer and trail overlay controls matched');
  process.exit(0);
}
const {recordJournal,recordNotes,interfaceView}=await import(pathToFileURL(join(root,'Runtime/views/interface.mjs')));
const save=JSON.parse(gunzipSync(read('.opening.gz'))),w=decodeValue(save.state);
const nation=tables.nations.rows[0].id,s=w.states.nation.indexOf(0),state=tables.states.rows[s].id,good=tables.goods.rows[0].id;
const b=w.buildings.find(x=>x.state===s && !x.plot)??w.buildings.find(x=>!x.plot);
if(process.argv[4]==='shock'){
  for(const x of w.buildings)if(x.state===s && !x.plot)x.acct.profit=-8;
  for(let g=0;g<Math.min(10,w.dims.nGoods);g++){
    const i=s*w.dims.nGoods+g;
    w.markets.band[i]=1; w.markets.demand[i]=42+g;w.markets.fill[i]=.4;
  }
  const np=w.households.heads.length/w.dims.nStates;
  for(let p=0;p<np;p++)w.households.foodFill[s*np+p]=.2;
  save.state=encodeValue(w);
}
const alerts=['panic','tax-crisis','strike','regime-danger','works-advice','famine','forced-budget','cholera','plots-full',
  'servants-dismissed','debt-nearing','gold-drain','price','absent'].map((kind,index)=>({kind,index,nation,state,week:0,
  ...(kind==='cholera'?{source:3,from:1,pressure:.4,slum_share:.5}:kind==='price'?{good}:{})}));
alerts[1].mine=true;
alerts[1].info={bar:true,text:'Treasury needs attention'};
const reasons=[
  {kind:'bond',act:'issue',actor:{type:'nation',id:nation},amount:24,because:[{factor:'debt',value:123.9},{factor:'ratio',value:-.02}]},
  {kind:'price',act:'rise',actor:{type:'state',id:state},target:{type:'good',id:good},amount:2},
  {kind:'finance',act:'loss',actor:{type:'building',id:b.id},amount:5},
  {kind:'central',act:'rate',actor:{type:'nation',id:nation},amount:.04},
  {kind:'pop',act:'hunger',actor:{type:'state',id:state},amount:2},
  {kind:'bank',act:'panic',actor:{type:'bank',id:0},amount:5,because:[{factor:'debt',value:3},{factor:'loss',value:2}]}
].map(r=>({...r,week:0}));
const hist=createHistory({dims:w.dims,nServices:listServices(tables).length});
hist.push({week:0,reasons,arrays:{},alerts});
const env={sim:{world:w,tables,inbox:[]},me:0,hist};
const refs=[...alerts.map(a=>'alert:'+a.index),...reasons.map((_,i)=>'reason:0:'+i),
  ...['conf:'+nation,'unrest:'+nation,'fed:'+state,'bprofit:'+b.id,'buse:'+b.id,'price:'+state+':'+good,'missing'].map(x=>'explain:'+x),'reason:999:8','alert:888','problems','why','ui/log|','ui/log|bank','ui/gazette|',
  ...['fed:'+state,'balance:'+nation,'debt:'+nation,'gdp:'+nation,'conf:'+nation,'output:'+state,'jobless:'+state,'unrest:'+state,...(tables.techs?['rp:'+nation]:[]),'standing:'+nation]
    .map(id=>'ui/drawer|'+id)];

const actual=JSON.parse(execFileSync('dotnet',['bin/Release/net8.0/WhyTrailChecks.dll',root,map],{...opts,input:JSON.stringify({save,reasons,alerts,refs})}));
recordJournal(env.sim,reasons);
recordNotes(env.sim,structuredClone(alerts));
for(const [i,id] of refs.entries()) {
  const expected=id==='problems'?problems(env):
    interfaceView(env.sim,0,id.startsWith('ui/')?id.slice(3):id==='why'?'why|':'drawer|'+id);
  if(id==='explain:fed:'+state || id==='ui/drawer|fed:'+state) {
    verifyFed(actual[i],id.replace('ui/drawer|',''));
    delete actual[i].entryActs;
  }
  // Apply the same JSON encoding to both payloads (notably IEEE negative zero).
  try{assert.deepStrictEqual(JSON.parse(JSON.stringify(actual[i])),JSON.parse(JSON.stringify(expected)));}
  catch(error){ console.error(id,error.message.slice(0,2300));process.exitCode=1; }
}
console.log(map,refs.length,'Why checks');
