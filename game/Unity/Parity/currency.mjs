import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { deepStrictEqual, ok } from 'node:assert';
import { join,resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { decodeValue } from '../../saves/codec.js';

const root=resolve(process.argv[2]), read=name=>readFileSync(join(root,name));
const {currencyInputs,applyCurrency}=await import(pathToFileURL(join(root,'Runtime/views/currency.mjs')));
const path=new URL('../../core/finance/currency.js',import.meta.url);
const src=readFileSync(path,'utf8').replace(/from '([.][^']+)'/g,(_,name)=>"from '"+new URL(name,path).href+"'");
const begin=src.indexOf('  bu.minedWeek = 0;'), end=src.indexOf('  bu.silverStock +=',begin);
ok(begin>0&&end>begin);
const {weekly}=await import('data:text/javascript;base64,'+Buffer.from(src.slice(0,begin)+src.slice(end)).toString('base64'));
const fixtures=[];
for(const {id} of JSON.parse(read('catalog.json'))) {
  const {state}=JSON.parse(gunzipSync(read(id+'.opening.gz')));
  const tables=JSON.parse(read(id+'.runtime.json'));
  const {banks,nations,credit,flows,continent,dims}=state;
  for(const v of [0,1,2,3]) {
    const w=decodeValue({banks,nations,credit,flows,continent,dims});
    const b=w.banks,bu=w.continent.bullion,n=w.nations;
    w.week=v*13;
    if(v) {
      bu.silverPrice=.09;
      w.credit={loans:[{kind:'interbank',cur:0,bank:1,bId:1,principal:81.25,arrears:3}],
        bonds:[{issuer:0,holder:1,holderType:'foreign',face:171}]};
      for(let i=0;i<w.dims.nNations;i++) {
        n.standard[i]=i%4;
        n.par[i]=1+i*.01; n.metalPar[i]=1+i*.03;
        bu.parNoted[i]=.3;
        b.gold[i]=v===2?0:50; b.silver[i]=v===2?0:25;
        b.hoard[i]=v===2?100:2; b.hoardGold[i]=v===2?0:51; b.hoardSilver[i]=1;
        bu.owed[i]=i%2?1e-8:1;
        bu.drainRing[13*i]=1000;
      }
      if(v===3) delete w.continent.overseas;
    }
    function context(world) {
      const events=[];
      return {world,tables,date:{year:1836+v*22},events,reason:r=>events.push(r),alert:a=>events.push(a)};
    }
    const ref=context(w), actual=context(structuredClone(w));
    weekly(ref);
    fixtures.push({ref,actual,id,packet:currencyInputs(actual)});
  }
}
const opts={cwd:import.meta.dirname,encoding:'utf8',windowsHide:true,maxBuffer:32*1024*1024};
execFileSync('dotnet',['build','-c','Release'],opts);
const results=execFileSync('dotnet',['bin/Release/net8.0/Parity.dll','currency'],
  {...opts,input:fixtures.map(t=>JSON.stringify(t.packet)).join('\n')+'\n'}).trim().split(/\r?\n/);
fixtures.forEach(({actual,ref,id},i)=>{
  applyCurrency(actual,JSON.parse(results[i]));
  deepStrictEqual(actual.events,ref.events,id+' currency records '+i);
  deepStrictEqual(actual.world,ref.world,id+' currency balances '+i);
});
console.log(fixtures.length,'currency cases matched including hoards, revaluation, foreign bonds, shortfalls and reserve alerts');
