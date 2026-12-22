import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {decodeValue,encodeValue} from '../../saves/codec.js';
import {explain} from '../../worker/explain/index.js';
import {PREVIEWS} from '../../worker/explain/trade.js';

const dir=resolve(process.argv[2]);
const read=name=>readFileSync(resolve(dir,name));
const root=process.env.LEDGER_TRADE_CHECK_PROJECT??import.meta.dirname;
execFileSync('dotnet',['build',root,'-c','Release'],{stdio:'inherit'});
function match(actual,expected,path) {
  if(typeof expected==='number'&&typeof actual==='number'&&Math.abs(actual-expected)<=1e-10)return;
  if(expected&&actual&&typeof expected==='object'&&typeof actual==='object'){
    assert.deepEqual(Object.keys(actual).sort(),Object.keys(expected).sort(),path);
    for(const k in expected)match(actual[k],expected[k],path+'.'+k);
  }else assert.equal(actual,expected,path);
}
for(const map of process.argv.slice(3).length?process.argv.slice(3):['aurelith','earth1836']){
  const tables=JSON.parse(read(map+'.runtime.json'));
  for(const t of Object.values(tables))t.index=new Map(t.rows.map((r,i)=>[r.id,i]));
  const save=JSON.parse(gunzipSync(read(map+'.opening.gz')));
  const w=decodeValue(save.state),env={sim:{world:w,tables}};
  const ids=['route:missing','fx:0:1'];
  if(w.verdict&&w.progress){
    w.verdict.total[0]=31.41; w.verdict.total[1]=44;
    w.verdict.weight[0]=23.55; w.verdict.pros[0]=47;
    w.verdict.knowledge[0]=65; w.verdict.welfare[1]=44;
    w.verdict.standing[0]=49; w.verdict.goal[0]=.9;
    w.progress.marks[0]=6;
  }
  if(w.research){
    w.research.src[4]=-15; w.research.rate[0]=40;
    w.research.exp[0]=.55;
  }
  const previews=[],shipments=[];
  if(w.trade){
    const dst=w.states.nation.indexOf(0),src=w.states.nation.indexOf(1);
    w.trade.routes=[];
    for(const [i,margin] of [-1,1,0].entries()){
      // The native list keys a shipment by merchant, ends and good.
      w.trade.routes.push({key:`0:${src}:${dst}:0`,src,dst,good:0,nation:0,margin,flow:1e7+i,target:100,srcPrice:1,
        blocked:i===2?'embargo':null,landed:1000,tariff:.03,border:50});
      shipments.push({src,dst,bought:i===2?0:1e7+i});
    }
    previews.push({nation:0,good:0,kind:'embargo'},{nation:0,good:0,kind:'protect'});
    for(let i=0;i<w.dims.nGoods;i++)ids.push('tariff:0:'+i);
  }
  for(let n=0;n<Math.min(10,w.dims.nNations);n++){
    if(w.diplo&&w.politics)for(const k of ['treaty','pact','alliance','guarantee'])ids.push('answer:'+n+':'+((n+1)%w.dims.nNations)+':'+k);
    if(w.verdict&&w.progress){
      ids.push('gap:'+n,'standing:'+n);
      for(const k of ['total','weight','pros','welfare','knowledge','stability','destiny'])ids.push('verdict:'+n+':'+k);
    }
    if(w.research){
      ids.push('rp:'+n);
      if(n===0)for(let i=0;i<tables.techs.rows.length;i++)ids.push('techcost:0:'+i);
    }
  }
  save.state=encodeValue(w);
  const actual=execFileSync('dotnet',[resolve(root,'bin/Release/net8.0/TradeProgressChecks.dll'),dir,map],
    {input:JSON.stringify({save,ids,previews,shipments})+'\n',encoding:'utf8',maxBuffer:100*1024*1024}).trim().split(/\r?\n/).map(x=>JSON.parse(x));
  const expected=[...ids.map(id=>explain(env,id)),...previews.map(p=>PREVIEWS.tariffException(env,p))];
  assert.equal(actual.length,expected.length);
  expected.forEach((e,i)=>match(actual[i],JSON.parse(JSON.stringify(e)),ids[i]??'preview'));
  console.log(map,actual.length,'explanations and previews matched');
}
