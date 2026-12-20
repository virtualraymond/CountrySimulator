import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {fmtOf} from '../../ui/kit/fmt.js';
import {decodeValue,encodeValue} from '../../saves/codec.js';
import {whyTrail} from '../../worker/why.js';
import {problems} from '../../worker/why-problems.js';
import {createHistory} from '../../worker/history.js';
import {reasonNamer, reasonText} from '../../ui/kit/reasons.js';
import {FACTOR_WORDS,rivalWhy} from '../../ui/screens/gazette.js';
import {listServices} from '../../core/state.js';
import '../../core/tick.js';
import '../../worker/explain/watch.js';

const root=process.argv[2], map=process.argv[3]??'test5', read=file=>readFileSync(join(root,map+file));
const tables=JSON.parse(read('.runtime.json'));
for(const t of Object.values(tables)) t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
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
const env={sim:{world:w,tables,inbox:[]},me:0,hist}, name=reasonNamer(tables);
const refs=[...alerts.map(a=>'alert:'+a.index),...reasons.map((_,i)=>'reason:0:'+i),
  ...['conf:'+nation,'unrest:'+nation,'fed:'+state,'bprofit:'+b.id,'buse:'+b.id,'price:'+state+':'+good,'missing'].map(x=>'explain:'+x),'reason:999:8','alert:888','problems','why'];
const opts={cwd:import.meta.dirname,windowsHide:true,maxBuffer:128*1024*1024};
execFileSync('dotnet',['build','-c','Release'],{...opts,stdio:'inherit'});
const actual=JSON.parse(execFileSync('dotnet',['bin/Release/net8.0/WhyTrailChecks.dll',root,map],{...opts,input:JSON.stringify({save,reasons,alerts,refs})}));
for(const [i,id] of refs.entries()) {
  let expected;
  if(id==='problems')expected=problems(env);
  else if(id==='why'){
    expected=problems(env);
    for(const group of expected.groups)for(const row of group.rows)row.formattedSize=fmtOf(row.unit)(row.size);
    const note=whyTrail(env,'alert:1');
    note.links[0].label=alerts[1].info.text;
    expected.attention={'1':note};
  }
  else if(id==='alert:888'||id==='reason:999:8') expected={expired:true};
  else {
    const trail=whyTrail(env,id);
    for(const link of trail.links)if(link.alert){
      link.label=alerts[link.alert.index]?.info?.text??link.label;
    }else if(link.rec){
      link.value=null;
      link.label=reasonText(link.rec,{name}).text;
      link.why=rivalWhy(link.rec.because);
    }
    for(const b of trail.because??[]){
      b.label=FACTOR_WORDS[b.factor]??b.factor.replaceAll('_',' ');
      const v=b.value;
      b.text=(!Number.isFinite(v)?'':Math.abs(v)>=100?String(Math.round(v)):Math.abs(v)>=1?v.toFixed(1):v===0?'0':v.toFixed(3)).replace('-','−');
    }
    expected={trail};
  }
  try{assert.deepStrictEqual(actual[i],JSON.parse(JSON.stringify(expected)));}
  catch(error){ console.error(id,error.message.slice(0,2300));process.exitCode=1; }
}
console.log(map,refs.length,'Why checks');
