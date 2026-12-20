import {execFileSync} from 'node:child_process';
import {deepStrictEqual,ok} from 'node:assert';
import {resolve,join} from 'node:path';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {loadTables} from '../../data/load.js';
import {spoilHeld,settle} from '../../core/trade/traders.js';

const dir=resolve(process.argv[2] ?? join(import.meta.dirname,'../Assets/StreamingAssets/Ledger'));
const {tables}=await loadTables(['tables','aurelith'].map(s=>pathToFileURL(resolve(import.meta.dirname,'../../data',s))));
const code=readFileSync(new URL('../Tools/views/trader-settlement.mjs',import.meta.url),'utf8')
  .replaceAll("'../saves/","'"+new URL('../../saves/',import.meta.url).href);
const {traderSpoilInputs,applyTraderSpoil,traderSettlementInputs,applyTraderSettlement}=
  await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));

const fixtures=[],nGoods=tables.goods.rows.length,nStates=3,area=nGoods*nStates;
const field=(n,f)=>Float64Array.from({length:n},(_,i)=>f(i));
function fixture(label,world,scratch,spoil) {
  const actual={world,scratch},expected=structuredClone(actual);
  const packet=(spoil?traderSpoilInputs:traderSettlementInputs)(actual);
  (spoil?spoilHeld:settle)({...expected,tables});
  fixtures.push({label,packet,actual,expected,spoil});
}

const lots=field(area*3,i=>i%11===0?0:1.37+i%23);
const queues=[];
for(let good=0;good<nGoods;good++) {
  for(const src of [-1,0,1,2]) for(const unpaid of [undefined,0,37.123]) {
    const r={good,src,waiting:src===2?0:0.714};
    if(unpaid!==undefined) r.unpaid=unpaid;
    queues.push(r);
  }
}
for(const [label,scratch] of [
  ['full scan',undefined],['empty index',{stockedTraders:[]}],['no index',{}],
  ['sparse',{stockedTraders:Array.from(lots.keys()).filter(i=>i%7===0)}],
  ['repeated lots',{stockedTraders:[...lots.keys(),...lots.keys()].reverse()}]
]) {
  fixture(label,{dims:{nStates,nGoods},stocks:{qty:field(area,i=>500+i/7)},
    flows:{spoiled:field(area,i=>i*.701),used:field(area,i=>i*.2)},
    trade:{held:lots.slice(),routes:structuredClone(queues)}},scratch,true);
}
for(const week of [0,3]) for(const publish of [true,false]) for(const present of [true,false]) {
  const trade=publish?{moneyIn:field(3,i=>i+.51),moneyOut:field(3,i=>i*5),
    weekIn:field(3,i=>i+10),weekOut:field(3,i=>i-1)}:{};
  fixture([week,publish,present].join('/'),{week,dims:{nStates,nGoods},trade,
    flows:{made:field(area,i=>.12+i/7)},continent:present?{overseas:{existing:true}}:{}},undefined,false);
}
const opts={cwd:import.meta.dirname,encoding:'utf8'};
execFileSync('dotnet',['build','-c','Release','--nologo'],{...opts,stdio:'inherit'});
const input=fixtures.map(f=>JSON.stringify(f.packet)).join('\n')+'\n';
const lines=execFileSync('dotnet',['bin/Release/net8.0/TraderChecks.dll',dir],{...opts,input,maxBuffer:32*1024*1024}).trim().split(/\r?\n/);
for(const [i,{label,actual,expected,spoil}] of fixtures.entries()) {
  (spoil?applyTraderSpoil:applyTraderSettlement)(actual,JSON.parse(lines[i]));
  deepStrictEqual(actual,expected,label);
}
ok(fixtures[0].actual.world.trade.held.some((v,i)=>v<lots[i]));
ok(fixtures.some(f=>f.actual.world.continent?.overseas?.purse?.some(v=>v>0)));
console.log(fixtures.length,'isolated trader spoilage and settlement cases matched');
