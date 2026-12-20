import {createSim} from '../../core/tick.js';
import {makeEnvelope} from '../../saves/envelope.js';
import {loadTables} from '../../data/load.js';
import {GAME_VERSION} from '../../worker/host.js';
import {listServices} from '../../core/state.js';
import {createHistory} from '../../worker/history.js';
import {line,info} from '../../worker/explain/lines.js';
import {entryLines} from '../../ui/kit/tooltip.js';
import {linkLabel} from '../../ui/screens/drawer.js';
import {band,fmtOf} from '../../ui/kit/fmt.js';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';

const sources=['tables','map'].map(s=>new URL('../../tests/fixtures/'+s+'/',import.meta.url));
const {tables,hash}=await loadTables(sources);
const sim=createSim({tables,tablesHash:hash,seed:'7'});
const nation=tables.nations.rows[0].id;
const save=makeEnvelope(sim,{nation,gameVersion:GAME_VERSION});
const data=Object.fromEntries(['goods','states','nations'].map(k=>[k,{rows:tables[k].rows,index:Object.fromEntries(tables[k].index)}]));
const hist=createHistory({dims:sim.world.dims,nServices:listServices(tables).length});
const price=sim.world.markets.price.slice();
for(let week=0;week<60;week++){
  price[0]=week/7;
  const {nations,services}=sim.world;
  hist.push({week,arrays:{price,sPrice:services.price,treasury:nations.treasury},reasons:[]});
}
const entries=[];
const values=[0,0.0006,0.005,-0.004,0.015,0.125,0.345,0.999,1.005,1.125,2.675,5,7.995,9.999,10,12.5,20.1,99.99,1000,10000,1e6,-292517.625];
for(const unit of ['money','pct','heads','weeks','score','qty','ratio','permille']){
  for(const value of values) for(const sum of [false,true]) {
    const lines=[line('credit','Paid in','coin',value+.014,{link:'test'}),
      line('debit','Paid out','coin',-.014),line('rounding','Residual','info',0),
      info('ratio','Share','info',.065,{unit:'pct'})];
    entries.push({unit,value,sum,lines,extraInfo:1});
  }
}
entries.push({unit:'word',value:'yes',sum:false,lines:[info('decision','Decision','check','yes',{word:true}),info('cost','Cost','coin',123.5,{unit:'money'})]},
  {unit:'qty',value:null,lines:[info('absent','No data','info',null)],sum:false});
for(const field of ['price','sPrice','treasury','bProfit','absent']){
  for(const value of [.5,.75,.9,1,1.15,1.3])
    entries.push({unit:'money',value,lines:[],sum:false,bandBar:{at:value,base:1,lo:.8,hi:1.2},spark:{field,index:0}});
}
const state=tables.states.rows[0].id,good=tables.goods.rows[0].id;
entries[0].links=['cashband:'+nation,'debt:'+nation,'route:'+nation+':'+state+'>old_realms:'+good];
entries[1].links=['missing:id','debt'];
function reference(entry){
  const out={display:entryLines(entry),linkTitles:Object.fromEntries((entry.links??[]).map(id=>[id,linkLabel(id,tables)]))};
  if(entry.spark){
    try {out.series=hist.series({...entry.spark,weeks:26});}
    catch(error){out.series={error:error.message};}
    const b=entry.bandBar,fmt=fmtOf(entry.unit),r=entry.value/b.base,desc=band(r),pc=Math.abs((r-1)*100);
    out.band=fmt(b.lo)+' … '+fmt(b.hi)+'  '+(b.at<b.lo?'▼ below the band':b.at>b.hi?'▲ above the band':'· inside the band');
    const change=pc<.5?'at normal':pc.toFixed(pc<10?1:0)+'% '+(r>1?'above':'below')+' normal';
    out.headline=[desc.arrow,desc.word,'·',change,'('+fmt(b.base)+')'].join(' ');
  }
  return JSON.parse(JSON.stringify(out));
}
const cwd=import.meta.dirname;
execFileSync('dotnet',['build','-c','Release'],{cwd,stdio:'inherit',windowsHide:true});
const out=execFileSync('dotnet',['bin/Release/net8.0/NativeExplanationChecks.dll'],{
  cwd,input:JSON.stringify({entries,save,data})+'\n',encoding:'utf8',windowsHide:true
});
const actual=JSON.parse(out);
assert.equal(actual.length,entries.length);
for(const [i,e] of entries.entries())assert.deepEqual(actual[i],reference(e));
console.log('Matched',entries.length,'native drawer results across nine formats, rounding rows, price bands and 60 samples.');
